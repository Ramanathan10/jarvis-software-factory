import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the closed-story notice browser test did not run.';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const CLOSED_PROMPT = 'Action for you: Jarvis failed on CLOSED-1 after it closed: Jarvis stopped with an error: boom. See turn.log. The story stays closed and Jarvis will not run for it again. Check the log, then choose Seen.';
const CLOSED_OPTIONS = ['Seen - nothing more to do', 'Seen - I will follow up myself'];
const OPEN_PROMPT = 'Action for you: Jarvis could not run for OPEN-1: Jarvis stopped with an error: boom. See turn.log. Then choose Done.';
const OPEN_OPTIONS = ['Done - Jarvis can run again', 'Hold - not now'];
const MIXED_QUESTIONS = [
  { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'] },
  { question: 'action-hand-check', prompt: 'Action for you: run the hand check.', options: ['Done - checked', 'Skip it', 'Hold - not now'] },
];

let root;
let browser;
let socket;
let center;
let nextId = 0;
const waiting = new Map();

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  waiting.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});

const evaluate = async expression => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

async function until(expression, what) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await evaluate(expression).catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + what);
}

function seed(store, story, { close, notice }) {
  store.record({ story, key: randomUUID(), type: 'create', title: 'Story ' + story, detail: 'Brief.', branch: 'story/' + story.toLowerCase(), worktree: join(root, story), harness: 'Seed Harness', repo: 'example/web-app' });
  const record = (type, extra = {}) => store.record({ story, key: randomUUID(), revision: store.handover(story).story.revision, type, ...extra });
  if (!close) return;
  record('assign-worker', { session: 'scout-1' });
  record('release-worker', { assignment: store.handover(story).story.worker.id, detail: 'Scout finished.' });
  record('handoff', { detail: 'Context pack ready.' });
  record('plan', { comparison: false, detail: 'Export selected rows.' });
  record('approve');
  for (const [detail, command] of [['Red verified.', 'node --test'], ['Green.', 'node --test'], ['Gates pass.', 'node --test'], ['Gates pass.', 'node --test'], ['Mutation pass.', 'npx stryker run']]) record('handoff', { detail, command });
  record('handoff', { detail: 'Review clean.' });
  record('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  record('retro-start', { detail: 'Retro before the merge.' });
  record('handoff', { detail: 'Lessons recorded.' });
  record('merged', { detail: 'Merged.' });
  assert.equal(store.handover(story).story.phase, 'closed');
}

function addNotice(dbPath, story, question) {
  const raw = new DatabaseSync(dbPath);
  try {
    const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get(story).state);
    state.questions.push(question);
    raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), story);
  } finally {
    raw.close();
  }
}

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'closed-notice-browser-'));
  process.env.AI_SDLC_HOME = join(root, 'home');
  const dbPath = join(root, 'console.sqlite');
  const { openScoutStore: openStore } = await import('../e2e/scout-story.mjs');
  const store = openStore(dbPath);
  seed(store, 'OPEN-1', { close: false });
  seed(store, 'MIXED-1', { close: false });
  seed(store, 'CLOSED-1', { close: true });
  seed(store, 'CLOSED-2', { close: true });
  const open = store.handover('OPEN-1').story;
  store.record({ story: 'OPEN-1', key: randomUUID(), revision: open.revision, type: 'question', question: 'action-jarvis-3', by: 'jarvis', prompt: OPEN_PROMPT, options: OPEN_OPTIONS, recommended: 0 });
  for (const { question, prompt, options } of MIXED_QUESTIONS) store.record({ story: 'MIXED-1', key: randomUUID(), revision: store.handover('MIXED-1').story.revision, type: 'question', question, by: 'jarvis', prompt, options, recommended: 0 });
  assert.deepEqual(store.handover('MIXED-1').story.questions.filter(each => each.answer === undefined).map(each => each.id), ['scope', 'action-hand-check']);
  store.close();
  addNotice(dbPath, 'CLOSED-1', { id: 'action-jarvis-5', prompt: CLOSED_PROMPT, options: CLOSED_OPTIONS, recommended: 0, askedAt: new Date().toISOString() });

  const { start } = await import('./serve.mjs');
  center = await start({ port: await freePort(), dbPath, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });

  browser = await launchBrowser(browserPath, root, { size: '1440,900' });
  const debugPort = browser.debugPort;
  let pages;
  for (let i = 0; i < 50 && !pages?.some(each => each.type === 'page'); i++) {
    pages = await fetch('http://127.0.0.1:' + debugPort + '/json/list').then(response => response.json(), () => null);
    if (!pages?.some(each => each.type === 'page')) await sleep(100);
  }
  socket = new WebSocket(pages.find(each => each.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const pending = message.id && waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
    else pending.resolve(message.result);
  });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 2400, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__notified = [];
    globalThis.Notification = class { static get permission() { return 'granted'; } constructor(title) { window.__notified.push(title); } close() {} };
  ` });
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  await center?.close();
  await removeRoot(root, leftovers);
});

const shown = async () => {
  await send('Page.navigate', { url: center.url });
  await until(`document.querySelector('#decisions') && document.getElementById('stat-active')?.textContent !== '' && document.getElementById('stat-waiting')?.textContent !== '0'`, 'the dashboard to load a waiting story');
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
  await until(`document.querySelector('#decisions .decision[data-story="OPEN-1"] .question')`, 'the open story card');
  return evaluate(`(() => {
    const card = id => document.querySelector('#decisions .decision[data-story="' + id + '"]');
    const read = id => {
      const node = card(id);
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      const question = node.querySelector('.question');
      const buttons = [...node.querySelectorAll('.question .choices button')];
      return { width: Math.round(rect.width), left: Math.round(rect.left), prompt: node.querySelector('.q-prompt')?.textContent ?? null,
        options: buttons.map(button => button.firstChild.textContent), visible: buttons.every(button => button.getBoundingClientRect().width > 0 && button.getBoundingClientRect().height > 0),
        classes: node.className, send: Boolean(node.querySelector('.send button.primary')), textarea: Boolean(question?.querySelector('textarea')),
        overflow: node.scrollWidth > node.clientWidth + 1, row: sendRow(node) };
    };
    const box = rect => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height });
    const sendRow = node => {
      const row = node.querySelector('.send');
      const buttons = row ? [...row.querySelectorAll('button')] : [];
      const cardRect = node.getBoundingClientRect();
      return { labels: buttons.map(button => button.firstChild.textContent.trim()), boxes: buttons.map(button => box(button.getBoundingClientRect())), card: box(cardRect) };
    };
    const approver = document.querySelector('#crew [data-role="approver"]');
    return {
      closed: read('CLOSED-1'), open: read('OPEN-1'), mixed: read('MIXED-1'), none: read('CLOSED-2'),
      waiting: document.getElementById('stat-waiting').textContent, title: document.title, notified: window.__notified,
      approverClass: approver?.className ?? null, approverStories: approver?.querySelector('em')?.textContent ?? null,
      crew: document.getElementById('crew').textContent,
    };
  })()`);
};

test('a closed story with a Jarvis failure notice shows its decision card in Decisions, with the same layout and answer controls as an open story\'s notice', { skip }, async () => {
  const page = await shown();
  assert.ok(page.closed, 'no decision card for CLOSED-1');
  assert.equal(page.closed.prompt, CLOSED_PROMPT);
  assert.deepEqual(page.closed.options, CLOSED_OPTIONS);
  assert.ok(page.open, 'no decision card for OPEN-1');
  assert.equal(page.closed.width, page.open.width, 'the closed card is not as wide as the open card');
  assert.equal(page.closed.classes, page.open.classes);
  assert.ok(page.closed.visible, 'the Seen choices are not both visible');
  assert.ok(page.closed.send && page.closed.textarea, 'the closed card lacks the send button or the free-text box');
  assert.equal(page.closed.overflow, false, 'the closed card overflows');
  assert.equal(page.none, null, 'a closed story with no open question has a decision card');
});

test('the Waiting on you count, the tab title and the browser notification include a closed story with an open notice, and nothing for one without', { skip }, async () => {
  const page = await shown();
  assert.equal(page.waiting, '3', 'OPEN-1, MIXED-1 and CLOSED-1 are waiting on the owner');
  assert.equal(page.title, '(3) AI SDLC Command Center');
  assert.ok(page.notified.includes('MIXED-1 is waiting on you'), 'no notification for MIXED-1: ' + JSON.stringify(page.notified));
  assert.ok(page.notified.includes('CLOSED-1 is waiting on you'), 'no notification for CLOSED-1: ' + JSON.stringify(page.notified));
  assert.ok(page.notified.includes('OPEN-1 is waiting on you'), 'no notification for OPEN-1: ' + JSON.stringify(page.notified));
  assert.ok(!page.notified.some(title => title.startsWith('CLOSED-2')), 'a closed story with no open question notified');
});

const inside = (box, card) => box.left >= card.left - 0.5 && box.right <= card.right + 0.5 && box.top >= card.top - 0.5 && box.bottom <= card.bottom + 0.5;
const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

test('ACTQ-1 criterion 8: a card with an ordinary question shows Send answers and Use recommended for the rest side by side inside the card', { skip }, async () => {
  const page = await shown();
  assert.ok(page.mixed, 'no decision card for MIXED-1');
  assert.deepEqual(page.mixed.row.labels, ['Send answers', 'Use recommended for the rest']);
  const [sendBox, restBox] = page.mixed.row.boxes;
  for (const [name, box] of [['Send answers', sendBox], ['Use recommended for the rest', restBox]]) {
    assert.ok(box.width > 0 && box.height > 0, name + ' has no size');
    assert.ok(inside(box, page.mixed.row.card), name + ' lies outside the card');
  }
  assert.ok(!overlap(sendBox, restBox), 'the two buttons overlap');
  assert.equal(page.mixed.overflow, false, 'the mixed card overflows');
});

test('ACTQ-1 criterion 8: a card holding only action- questions, open story or closed story, shows Send answers alone inside the card', { skip }, async () => {
  const page = await shown();
  for (const [name, card] of [['OPEN-1', page.open], ['CLOSED-1', page.closed]]) {
    assert.ok(card, 'no decision card for ' + name);
    assert.deepEqual(card.row.labels, ['Send answers'], name + ' send row');
    const [sendBox] = card.row.boxes;
    assert.ok(sendBox.width > 0 && sendBox.height > 0, name + ' Send answers has no size');
    assert.ok(inside(sendBox, card.row.card), name + ' Send answers lies outside the card');
    assert.equal(card.overflow, false, name + ' card overflows');
  }
});

test('the crew panel approver row counts a closed story with an open notice and no other closed story', { skip }, async () => {
  const page = await shown();
  assert.match(page.approverClass, /\bneeds\b/);
  assert.match(page.approverStories, /CLOSED-1/);
  assert.match(page.approverStories, /OPEN-1/);
  assert.doesNotMatch(page.approverStories, /CLOSED-2/);
  assert.doesNotMatch(page.crew, /CLOSED-2/, 'a closed story with no open question is in the crew panel');
});
