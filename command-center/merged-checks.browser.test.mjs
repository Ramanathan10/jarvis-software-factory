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

async function seedRunning(dbPath, { name = WINDOWS } = {}) {
  const store = openStore(dbPath);
  try {
    const record = create(store, ID);
    toPublished(record);
    record('retro-start', { detail: 'Retro before the merge.' });
    await settle(store, { [name]: 'running', [UBUNTU]: 'running' });
    record('merged', { detail: 'Merged.' });
    record('handoff', { detail: 'Lessons recorded.' });
  } finally {
    store.close();
  }
}

const settle = (store, states) => watchOnce(store, {
  readPr: async () => merged(Object.entries(states).map(([name, state]) => check(name, state, state === 'running' ? undefined : new Date().toISOString())),
    store.handover(ID).story.mergedChecks?.mergedAt),
  warn: () => {},
});

async function change(dbPath, states) {
  const store = openStore(dbPath);
  try {
    await settle(store, states);
    assert.deepEqual(store.handover(ID).story.mergedChecks.checks.map(each => each.state), Object.values(states));
  } finally {
    store.close();
  }
}

const centers = [];

const serve = async dbPath => {
  const center = await start({ port: await freePort(), dbPath, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });
  centers.push(center);
  return center;
};

async function openWindow(id) {
  await until(`(() => {
    if (document.querySelector('#detail[open]')) return true;
    const row = [...document.querySelectorAll('article.archive-row')].find(each => each.textContent.includes('${id}'));
    if (row) row.click();
    else document.querySelector('.views button[data-view="archive"]')?.click();
    return false;
  })()`, 'the story window of ' + id);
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
    window.__bodies = [];
    globalThis.Notification = class { static get permission() { return 'granted'; } constructor(title, options) { window.__notified.push(title); window.__bodies.push(options.body); } close() {} };
  ` });
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  await alone?.center.close();
  await beside?.center.close();
  for (const center of centers) await center.close();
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

test('a first visit opens the Inbox on a failed check of a closed story, which is yours in the filter, the crew and the feed', { skip }, async () => {
  const first = await daemon('first', { others: false });
  centers.push(first.center);
  await load(first.center.url);
  await until(`document.querySelector('#decisions.focus ' + ${JSON.stringify('.decision[data-story="' + ID + '"]')})`, 'the Inbox on the first visit');
  const shown = await evaluate(`(() => {
    const found = document.querySelector(${JSON.stringify(card)});
    const tile = role => { const node = document.querySelector('#crew .agent[data-role="' + role + '"]'); return { needs: node.classList.contains('needs'), work: node.querySelector('em').textContent }; };
    return { heading: found.querySelector('header small').textContent, title: found.querySelector('.title').textContent,
      buttons: [...found.querySelectorAll('button')].map(each => each.textContent), rel: found.querySelector('a').getAttribute('rel'),
      filter: document.getElementById('filter').textContent, approver: tile('approver'), coordinator: tile('coordinator'),
      feed: [...document.querySelectorAll('#feed li')].filter(each => each.querySelector('.meta span')?.textContent === 'merged-checks').map(each => each.dataset.role) };
  })()`);
  assert.equal(shown.heading, ID + ' \u00b7 failed after the merge');
  assert.equal(shown.title, 'Story ' + ID);
  assert.deepEqual(shown.buttons, ['Details', 'Seen']);
  assert.equal(shown.rel, 'noopener');
  assert.match(shown.filter, /1 of 1/);
  assert.deepEqual(shown.approver, { needs: true, work: ID });
  assert.deepEqual(shown.coordinator, { needs: false, work: 'standing by' });
  assert.ok(shown.feed.length > 0);
  assert.deepEqual([...new Set(shown.feed)], ['watcher']);
  await evaluate(`[...document.querySelectorAll(${JSON.stringify(card + ' button')})].find(button => button.textContent === 'Seen').click()`);
  const role = await until(`[...document.querySelectorAll('#feed li')].find(each => each.querySelector('.meta span')?.textContent === 'checks-seen')?.dataset.role`, 'the Seen entry in the feed');
  assert.equal(role, 'approver');
});

test('a failure while the page is open notifies with the check names, and a second one reaches the card and notifies again', { skip }, async () => {
  const dbPath = join(root, 'growing.sqlite');
  await seedRunning(dbPath);
  const center = await serve(dbPath);
  await load(center.url);
  await until(`document.getElementById('stat-shipped').textContent === '1'`, 'the shipped story');
  await change(dbPath, { [WINDOWS]: 'failed', [UBUNTU]: 'running' });
  await until(`window.__bodies.length === 1`, 'the first notification');
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
  await until(`document.querySelector('#decisions.focus ' + ${JSON.stringify('.decision[data-story="' + ID + '"]')})`, 'the card');
  await change(dbPath, { [WINDOWS]: 'failed', [UBUNTU]: 'failed' });
  await until(`document.querySelector(${JSON.stringify(card)})?.textContent.includes(${JSON.stringify(UBUNTU)})`, 'the second failure on the card');
  await until(`window.__bodies.length === 2`, 'the second notification');
  assert.deepEqual(await evaluate('window.__bodies'), [
    'Story ' + ID + '\nFailed after the merge: ' + WINDOWS,
    'Story ' + ID + '\nFailed after the merge: ' + WINDOWS + ', ' + UBUNTU,
  ]);
});

test('an open story window follows the checks and offers Seen without a Details button', { skip }, async () => {
  const dbPath = join(root, 'window.sqlite');
  await seedRunning(dbPath);
  const center = await serve(dbPath);
  const lines = `[...document.querySelectorAll('#detail-body .merged-checks .check-line')].map(each => each.textContent)`;
  await load(center.url);
  await openWindow(ID);
  await until(`${lines}.join('|') === ${JSON.stringify(WINDOWS + ' \u00b7 running|' + UBUNTU + ' \u00b7 running')}`, 'both checks running');
  await change(dbPath, { [WINDOWS]: 'failed', [UBUNTU]: 'running' });
  await until(`${lines}[0]?.endsWith('failed')`, 'the failure in the open window');
  const buttons = await until(`(() => { const found = document.querySelector('#detail-body .stage-decisions .decision'); return found && [...found.querySelectorAll('button')].map(each => each.textContent); })()`, 'the card in the window');
  assert.deepEqual(buttons, ['Seen']);
  await change(dbPath, { [WINDOWS]: 'failed', [UBUNTU]: 'passed' });
  await until(`${lines}[1]?.endsWith('passed')`, 'the pass in the open window');
});

test('a long check name with nowhere to break stays inside the card and the story window', { skip }, async () => {
  const dbPath = join(root, 'long.sqlite');
  const name = 'x'.repeat(150);
  await seedRunning(dbPath, { name });
  await change(dbPath, { [name]: 'failed', [UBUNTU]: 'running' });
  const center = await serve(dbPath);
  await inbox(center.url);
  const [found] = await measure();
  assert.equal(found.overflow, false, 'the card overflows');
  const link = found.controls.find(control => control.href === runLink(name));
  assert.ok(inside(link.box, found.box), 'the link leaves the card: ' + JSON.stringify([link.box, found.box]));
  await load(center.url);
  await openWindow(ID);
  await until(`document.querySelector('#detail-body .merged-checks a')`, 'the merged checks section');
  assert.equal(await evaluate(`(() => { const body = document.getElementById('detail-body'); const section = body.querySelector('.merged-checks'); return [body, section].some(node => node.scrollWidth > node.clientWidth + 1); })()`), false, 'the story window overflows');
});

test('the story window has no checks section when none was followed, and says so when the checks could not be read', { skip }, async t => {
  const dbPath = join(root, 'sections.sqlite');
  const store = openStore(dbPath);
  try {
    const none = create(store, 'NONE-1');
    toPublished(none, 'https://github.com/example/repo/pull/1');
    none('retro-start', { detail: 'Retro before the merge.' });
    await watchOnce(store, { readPr: async () => merged([]), warn: () => {} });
    none('merged', { detail: 'Merged.' });
    none('handoff', { detail: 'Lessons recorded.' });
    assert.deepEqual(store.handover('NONE-1').story.mergedChecks.checks, []);
    const lost = create(store, 'LOST-1');
    toPublished(lost, 'https://github.com/example/repo/pull/2');
    lost('retro-start', { detail: 'Retro before the merge.' });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 7 * 3600000 });
    lost('merged', { detail: 'Merged.' });
    lost('handoff', { detail: 'Lessons recorded.' });
    t.mock.timers.reset();
    await watchOnce(store, { readPr: async () => { throw new Error('offline'); }, warn: () => {} });
    assert.equal(store.handover('LOST-1').story.mergedChecks.unreadable, true);
  } finally {
    store.close();
  }
  const center = await serve(dbPath);
  await load(center.url);
  await openWindow('NONE-1');
  await until(`document.querySelector('#detail-body .stages') && document.getElementById('detail-body').textContent.includes('Story NONE-1')`, 'the window of the story with no checks');
  assert.equal(await evaluate(`Boolean(document.querySelector('#detail-body .merged-checks'))`), false);
  await evaluate(`document.getElementById('detail').close()`);
  await openWindow('LOST-1');
  const text = await until(`document.querySelector('#detail-body .merged-checks')?.textContent`, 'the section for the unreadable checks');
  assert.equal(text, 'Merged before its checks finishedThe checks could not be read, so their result is unknown.');
});

const watchToasts = () => evaluate(`(() => {
  window.__toasts = [];
  window.__decided = 0;
  const node = document.getElementById('toast');
  new MutationObserver(() => { if (node.classList.contains('show')) window.__toasts.push(node.textContent); })
    .observe(node, { attributes: true, childList: true, characterData: true, subtree: true });
  const send = window.fetch;
  window.fetch = async (...args) => {
    const response = await send(...args);
    if (String(args[0]).includes('/api/decision')) window.__decided++;
    return response;
  };
})()`);

const press = (selector, label) => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector + ' button')})].find(button => button.textContent.trim() === ${JSON.stringify(label)}).click()`);

test('Seen shows no toast, since nothing is sent to anyone', { skip }, async () => {
  const quiet = await daemon('quiet', { others: false });
  centers.push(quiet.center);
  await inbox(quiet.center.url);
  await watchToasts();
  await press(card, 'Seen');
  await until(`window.__decided === 1 && !document.querySelector(${JSON.stringify(card)})`, 'Seen to be recorded and the card to go');
  await sleep(500);
  assert.deepEqual(await evaluate('window.__toasts'), []);
});

test('a Seen that fails still toasts the error, and another decision still toasts that it was sent', { skip }, async () => {
  const loud = await daemon('loud', { others: true });
  centers.push(loud.center);
  await inbox(loud.center.url);
  await watchToasts();
  await evaluate(`(() => {
    const send = window.fetch;
    window.__send = send;
    window.fetch = async (...args) => String(args[0]).includes('/api/decision')
      ? new Response(JSON.stringify({ error: 'Story changed' }), { status: 409 }) : send(...args);
  })()`);
  await press(card, 'Seen');
  await until(`document.getElementById('toast').className === 'toast show error'`, 'the error toast');
  assert.equal(await evaluate(`document.getElementById('toast').textContent`), 'Story changed');
  await evaluate(`window.fetch = window.__send`);
  await press('#decisions .decision[data-story="PLAN-1"]', 'Approve plan');
  await until(`window.__toasts.includes('Sent to Jarvis')`, 'the toast for the approval');
});
