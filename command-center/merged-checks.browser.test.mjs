import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { check, closeMerged, merged, runLink, toPublished, writer } from '../e2e/merged-checks.mjs';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the merged checks browser test did not run.';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const ID = 'CHECKS-1';
const HEADING = 'Merged before its checks finished';
const WINDOWS = 'Tests / windows-latest with a long matrix entry name';
const UBUNTU = 'Tests / ubuntu-latest';
const card = '#decisions .decision[data-story="' + ID + '"]';

let root;
let browser;
let socket;
let alone;
let beside;
let openStore;
let watchOnce;
let start;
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

function create(store, id) {
  store.record({ story: id, key: randomUUID(), type: 'create', title: 'Story ' + id, detail: 'Brief.', branch: 'story/' + id.toLowerCase(), worktree: join(root, id), harness: 'Seed Harness', repo: 'example/web-app' });
  const record = writer(store, id);
  record('assign-worker', { session: 'scout-1' });
  record('release-worker', { assignment: store.handover(id).story.worker.id, detail: 'Scout finished.' });
  record('handoff', { detail: 'Context pack ready.' });
  return record;
}

const read = (store, windows, ubuntu) => watchOnce(store, {
  readPr: async () => {
    const now = new Date().toISOString();
    const known = store.handover(ID).story.mergedChecks?.mergedAt;
    return merged([check(WINDOWS, windows, windows === 'running' ? undefined : now), check(UBUNTU, ubuntu, ubuntu === 'running' ? undefined : now)], known);
  },
  warn: () => {},
});

async function seed(dbPath, { others }) {
  const store = openStore(dbPath);
  try {
    const record = create(store, ID);
    toPublished(record);
    record('retro-start', { detail: 'Retro before the merge.' });
    await read(store, 'running', 'running');
    record('merged', { detail: 'Merged.' });
    record('handoff', { detail: 'Lessons recorded.' });
    await read(store, 'failed', 'running');
    assert.equal(store.handover(ID).story.phase, 'closed');
    if (!others) return;
    create(store, 'ASK-1')('question', { question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
    create(store, 'PLAN-1')('plan', { comparison: false, detail: 'Export selected rows.' });
  } finally {
    store.close();
  }
}

const daemon = async (name, options) => {
  const dbPath = join(root, name + '.sqlite');
  await seed(dbPath, options);
  const center = await start({ port: await freePort(), dbPath, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });
  return { center, dbPath };
};

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'merged-checks-browser-'));
  process.env.AI_SDLC_HOME = join(root, 'home');
  ({ openScoutStore: openStore } = await import('../e2e/scout-story.mjs'));
  ({ watchOnce } = await import('../mission-console/watcher.mjs'));
  ({ start } = await import('./serve.mjs'));
  browser = await launchBrowser(browserPath, root, { size: '1440,900' });
  let pages;
  for (let i = 0; i < 50 && !pages?.some(each => each.type === 'page'); i++) {
    pages = await fetch('http://127.0.0.1:' + browser.debugPort + '/json/list').then(response => response.json(), () => null);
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
  await alone?.center.close();
  await beside?.center.close();
  if (root) await removeRoot(root, leftovers);
});

const load = async url => {
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url });
  await until(`document.querySelector('#decisions') && document.getElementById('stat-active')?.textContent !== ''`, 'the dashboard');
};

const inbox = async url => {
  await load(url);
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
  await until(`document.querySelector(${JSON.stringify(card)})`, 'the card for the failed check');
};

const measure = () => evaluate(`(() => {
  const box = node => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  return [...document.querySelectorAll('#decisions .decision')].map(node => ({
    story: node.dataset.story, box: box(node), overflow: node.scrollWidth > node.clientWidth + 1, text: node.textContent,
    controls: [...node.querySelectorAll('a[href], button')].map(control => ({ text: control.textContent.trim(), href: control.getAttribute('href'), box: box(control) })),
  }));
})()`);

const inside = (inner, outer) => inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

function assertCard(found) {
  assert.ok(found.text.includes(WINDOWS), found.text);
  assert.equal(found.text.includes(UBUNTU), false, 'a running check is on the card');
  assert.equal(found.overflow, false, 'the card overflows');
  assert.ok(found.box.width > 0 && found.box.left >= 0 && found.box.right <= 1440, JSON.stringify(found.box));
  const link = found.controls.find(control => control.href === runLink(WINDOWS));
  const seen = found.controls.find(control => /^Seen/.test(control.text));
  assert.ok(link && seen, JSON.stringify(found.controls));
  for (const control of [link, seen]) assert.ok(control.box.width > 0 && control.box.height > 0 && inside(control.box, found.box), control.text + ' is not visible inside the card');
  assert.ok(!overlap(link.box, seen.box), 'the link and Seen overlap');
}

test('a failed check on a closed story is an Inbox card that counts as waiting on you and notifies', { skip }, async () => {
  alone ??= await daemon('alone', { others: false });
  await inbox(alone.center.url);
  const cards = await measure();
  assert.equal(cards.length, 1);
  assertCard(cards[0]);
  const page = await evaluate(`({ count: document.getElementById('stat-waiting').textContent, title: document.title, notified: window.__notified })`);
  assert.equal(page.count, '1');
  assert.equal(page.title, '(1) AI SDLC Command Center');
  assert.deepEqual(page.notified, [ID + ' is waiting on you']);
});

test('the card keeps its layout beside a question card and a plan card', { skip }, async () => {
  beside ??= await daemon('beside', { others: true });
  await inbox(beside.center.url);
  const cards = await measure();
  assert.deepEqual(cards.map(each => each.story).sort(), ['ASK-1', ID, 'PLAN-1']);
  const mine = cards.find(each => each.story === ID);
  assertCard(mine);
  for (const other of cards.filter(each => each !== mine)) {
    assert.equal(Math.round(mine.box.width), Math.round(other.box.width), 'not as wide as the card of ' + other.story);
    assert.ok(!overlap(mine.box, other.box), 'overlaps ' + other.story);
    assert.equal(other.overflow, false, other.story + ' overflows');
  }
});

test('the story window of a closed story says it merged before its checks finished and shows each result', { skip }, async () => {
  alone ??= await daemon('alone', { others: false });
  await load(alone.center.url);
  await until(`(() => {
    if (document.querySelector('#detail[open]')) return true;
    const row = [...document.querySelectorAll('article.archive-row')].find(each => each.textContent.includes('${ID}'));
    if (row) row.click();
    else document.querySelector('.views button[data-view="archive"]')?.click();
    return false;
  })()`, 'the story window');
  await until(`document.getElementById('detail-body').textContent.includes(${JSON.stringify(HEADING)})`, 'the merged checks section');
  const shown = await evaluate(`(() => {
    const body = document.getElementById('detail-body');
    const row = name => {
      const link = [...body.querySelectorAll('a')].find(each => each.getAttribute('href') === ${JSON.stringify(runLink(''))} + encodeURIComponent(name));
      return link ? { text: link.parentElement.textContent, width: link.getBoundingClientRect().width } : null;
    };
    return { text: body.textContent, windows: row(${JSON.stringify(WINDOWS)}), ubuntu: row(${JSON.stringify(UBUNTU)}), overflow: body.scrollWidth > body.clientWidth + 1 };
  })()`);
  for (const [name, found, state] of [[WINDOWS, shown.windows, 'failed'], [UBUNTU, shown.ubuntu, 'running']]) {
    assert.ok(found && found.width > 0, 'no visible link for ' + name);
    assert.ok(found.text.includes(name) && found.text.includes(state), found.text);
  }
  assert.equal(shown.overflow, false, 'the story window overflows');
});

test('Seen removes the card, and a later failure raises it and notifies again on the open page', { skip }, async () => {
  const live = await daemon('live', { others: false });
  try {
    await inbox(live.center.url);
    await evaluate(`[...document.querySelectorAll(${JSON.stringify(card + ' button')})].find(button => /^Seen/.test(button.textContent.trim())).click()`);
    await until(`!document.querySelector(${JSON.stringify(card)}) && document.getElementById('stat-waiting').textContent === '0'`, 'the card to go');
    const store = openStore(live.dbPath);
    try {
      assert.equal(store.handover(ID).story.phase, 'closed');
      await read(store, 'failed', 'failed');
    } finally {
      store.close();
    }
    await until(`window.__notified.length === 2 && document.getElementById('stat-waiting').textContent === '1'`, 'a second notification and the count');
    await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
    await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
    await until(`document.querySelector(${JSON.stringify(card)})?.textContent.includes(${JSON.stringify(UBUNTU)})`, 'the card for the later failure');
  } finally {
    await live.center.close();
  }
});
