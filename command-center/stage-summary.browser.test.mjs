import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the stage summary layout test did not run.';
const long = letter => letter.repeat(140) + ' ' + letter.repeat(150);
const PR = 'https://github.com/example/web-app/pull/7';

let root;
let browser;
let socket;
let openStore;
let start;
let nextId = 0;
const waiting = new Map();
const pageErrors = [];
const centers = [];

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
    if (await evaluate(expression).catch(() => null)) return;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + what);
}

function seed(dbPath, alerts, ending) {
  const store = openStore(dbPath);
  const record = (type, input = {}) => {
    const [story] = store.snapshot();
    store.record({ story: 'WEB-1', type, revision: story?.revision, key: randomUUID(), ...input });
  };
  try {
    record('create', { title: 'Story with summaries', detail: 'Brief.', branch: 'story/web-1', worktree: join(root, 'web-1'), harness: 'Seed Harness', repo: 'example/web-app' });
    record('plan', { comparison: false, detail: 'Plan.' });
    record('approve');
    record('handoff', { detail: 'Tests.', summary: { new: 16, updated: 3, types: { unit: 7, integration: 8, e2e: 3, docs: 1 }, covers: long('c'), notCovered: long('n') } });
    record('handoff', { detail: 'Red.', command: 'npm test', summary: { asExpected: true, reason: long('r') }, notes: [long('a'), long('b'), long('d')] });
    record('handoff', { detail: 'Green.', command: 'npm test', summary: { changed: ['The menu offers an export.'] } });
    record('handoff', { detail: 'Gates.', command: 'npm test', counts: { passed: 415, failed: 0 },
      summary: { checks: [{ name: long('k').slice(0, 300), result: 'failed', note: long('f') }, { name: 'Lint', result: 'passed' }] } });
    record('handoff', { detail: 'Mutation.', command: 'stryker', counts: { killed: 58, total: 60 }, summary: {} });
    record('handoff', { detail: 'Reviewed.', summary: { verdict: 'CLEAN' } });
    record('pr-opened', { url: PR, summary: { draft: true } });
    if (ending === 'retro') {
      record('retro-start', { detail: 'Retro before the merge.' });
      record('handoff', { detail: 'Retro.', summary: { lessons: ['Name the test for each rule.'], followups: [] } });
      return;
    }
    if (ending === 'stopped') {
      record('assign-worker', { session: 'ci-1' });
      const assignment = store.handover('WEB-1').story.worker.id;
      record('turn-started', { assignment, pid: 1, log: join(root, 'turn.log') });
      record('turn-ended', { assignment, outcome: 'failed', code: 1, detail: 'Worker turn failed (exit code 1).\n' + 'e'.repeat(300) });
      return;
    }
    record('pr-observed', { url: PR, observation: { head: 'a'.repeat(40), status: 'running', failedCount: 0, failures: [],
      checks: Array.from({ length: 30 }, (_, n) => ({ name: 'q'.repeat(97) + (n + 10), result: 'running' })) } });
    if (alerts) {
      record('question', { question: 'which', prompt: 'Which one should ship?', options: ['The first', 'The second'], recommended: 0 });
      record('blocked', { detail: 'The runner is offline. ' + long('z') });
    }
  } finally {
    store.close();
  }
}

async function page(alerts, ending) {
  const folder = mkdtempSync(join(root, 'daemon-'));
  const dbPath = join(folder, 'console.sqlite');
  seed(dbPath, alerts, ending);
  const center = await start({ port: 0, dbPath, checkout: folder, codeCheckMs: 0, models: () => ({}), adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });
  centers.push(center);
  return center.url;
}

async function measure(url, stage, width) {
  await send('Page.navigate', { url: 'about:blank' });
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await until(`document.querySelector('#live-label')?.textContent === 'LIVE' && [...document.querySelectorAll('article')].some(a => a.textContent.includes('WEB-1'))`, 'the story card');
  await evaluate(`(() => { const card = [...document.querySelectorAll('article')].find(a => a.textContent.includes('WEB-1')); card.click(); if (!document.getElementById('detail').open) [...card.querySelectorAll('button')].find(b => b.textContent === 'Details')?.click(); })()`);
  const pick = `[...document.querySelectorAll('#detail-body .stage-rail > *')].find(x => x.querySelector('.stage-name')?.textContent === ${JSON.stringify(stage)})`;
  await until(pick, 'the ' + stage + ' stage');
  await sleep(500);
  await evaluate(`${pick}.click()`);
  await sleep(800);
  return evaluate(`document.fonts.ready.then(() => {
    const pane = document.querySelector('#detail-body .stage-pane');
    const box = pane.getBoundingClientRect();
    const titles = [...pane.querySelectorAll('h3, h4')].filter(node => !node.closest('.stage-log')).map(node => node.textContent);
    const blocks = [...pane.children].map(node => ({ name: node.tagName + '.' + node.className, ...node.getBoundingClientRect().toJSON() })).filter(rect => rect.height > 0);
    const overlaps = blocks.slice(1).filter((rect, index) => rect.top < blocks[index].bottom - 1).map(rect => rect.name);
    const outside = [...pane.querySelectorAll('*')].filter(node => { const rect = node.getBoundingClientRect(); return rect.width && (rect.right > box.right + 1 || rect.left < box.left - 1); }).map(node => node.tagName + '.' + node.className);
    const wide = [document.scrollingElement, document.getElementById('detail-body'), pane].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.tagName + '.' + node.className);
    const indented = [...pane.querySelectorAll('.stage-summary .summary-rows > li, .stage-notes .summary-rows > li')].filter(node => !node.closest('.stage-log') && node.getBoundingClientRect().left > node.closest('section').getBoundingClientRect().left + 1).map(node => node.textContent.slice(0, 40));
    const size = node => parseFloat(getComputedStyle(node).fontSize);
    const main = pane.querySelector('.stage-summary > h3');
    const oversized = main ? [...pane.querySelectorAll('.stage-summary h4')].filter(node => size(node) > size(main)).map(node => node.textContent) : [];
    const subheadings = pane.querySelectorAll('.stage-summary h4').length;
    const stopped = pane.querySelector('.stage-stopped')?.textContent ?? '';
    return { titles, overlaps, outside: [...new Set(outside)], wide, indented, oversized, subheadings, stopped };
  })`);
}

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'stage-summary-browser-'));
  process.env.AI_SDLC_HOME = join(root, 'home');
  ({ openStore } = await import('../mission-console/store.mjs'));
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
    if (message.method === 'Runtime.exceptionThrown') pageErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    const pending = message.id && waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
    else pending.resolve(message.result);
  });
  await send('Page.enable');
  await send('Runtime.enable');
});

afterEach(() => {
  assert.deepEqual(pageErrors.splice(0), [], 'the page threw');
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  await Promise.all(centers.map(center => center.close()));
  await removeRoot(root, leftovers);
});

for (const alerts of [false, true]) {
  let url;
  for (const width of [1440, 600]) {
    for (const [stage, notes] of [['Writing tests', true], ['Gates', false], ['Pull request', false]]) {
      test('the ' + stage + ' summary fits the window at ' + width + ' wide' + (alerts ? ' beside an alert and a decision' : ''), { skip }, async () => {
        url ??= await page(alerts);
        const now = await measure(url, stage, width);
        assert.ok(now.titles.includes('Summary'), 'Summary heading in ' + now.titles.join(', '));
        assert.equal(now.titles.includes('Notes'), notes);
        assert.deepEqual({ overlaps: now.overlaps, outside: now.outside, wide: now.wide }, { overlaps: [], outside: [], wide: [] });
      });
    }
  }
}

test('summary rows and notes line up under their headings', { skip }, async () => {
  const now = await measure(await page(false), 'Writing tests', 1440);
  assert.deepEqual(now.indented, []);
});

test('the Retro subheadings are no larger than the Summary heading', { skip }, async () => {
  const now = await measure(await page(false, 'retro'), 'Retro', 1440);
  assert.ok(now.subheadings > 0, 'Retro has subheadings');
  assert.deepEqual(now.oversized, []);
});

test('a long unbroken failure line in the stopped notice fits a narrow window', { skip }, async () => {
  const now = await measure(await page(false, 'stopped'), 'Pull request', 600);
  assert.match(now.stopped, /^This stage stopped\./);
  assert.deepEqual({ outside: now.outside, wide: now.wide }, { outside: [], wide: [] });
});
