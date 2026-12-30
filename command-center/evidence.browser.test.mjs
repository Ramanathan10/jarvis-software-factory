import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';
import { deflateSync } from 'node:zlib';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the evidence browser test did not run.';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = buffer => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
const png = (width, height, [r, g, b]) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

let root;
let browser;
let socket;
let center;
let dbFile;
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

async function until(expression, what, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let cause = '';
  while (Date.now() < deadline) {
    const value = await evaluate(expression).catch(error => { cause = String(error.message).split(String.fromCharCode(10))[0]; return null; });
    if (value) return value;
    await sleep(100);
  }
  const seen = await evaluate(`document.body.innerText.slice(0, 600)`).catch(() => '');
  throw new Error('Timed out waiting for ' + what + (cause ? '. Last error: ' + cause : '') + '. The page shows: ' + seen);
}

async function open(url) {
  await send('Page.navigate', { url });
}

const dir = () => join(root, 'evidence');
const file = name => join(dir(), name);
const lines = count => Array.from({ length: count }, (_, index) => 'row ' + index).join('\n') + '\n';

let stateOf;
let raw;
const artifacts = {};
const register = (story, id, kind, caption, name) => {
  const path = file(name);
  const stats = statSync(path);
  const entry = { id, kind, caption, path, size: stats.size, mtimeMs: stats.mtimeMs, at: new Date().toISOString() };
  (artifacts[story] ??= []).push(entry);
  return entry;
};

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'evidence-browser-'));
  process.env.AI_SDLC_HOME = join(root, 'home');
  mkdirSync(dir(), { recursive: true });
  dbFile = join(root, 'console.sqlite');
  const { openStore } = await import('../mission-console/store.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const store = openStore(dbFile);
  const create = (story, title) => store.record({ story, key: randomUUID(), type: 'create', title, detail: title, branch: 'story/' + story.toLowerCase(), worktree: join(root, story), harness: 'Seed Harness', repo: 'example/web-app' });
  const question = story => {
    const { revision } = store.handover(story).story;
    store.record({ story, key: randomUUID(), revision, type: 'question', question: 'accept', prompt: 'Accept the comparison?', options: ['Accept', 'Change'], recommended: 0 });
  };
  for (const [story, title] of [['PAIRS-1', 'Pairs of captures'], ['TEXTS-1', 'Text captures'], ['BIG-1', 'A long text pair'], ['FAIL-1', 'Captures that fail'], ['CMP-1', 'Comparison before its first capture'], ['CMP-2', 'Comparison with an image'], ['CMP-3', 'Comparison with a context pack only'], ['CMP-4', 'Comparison with text only'], ['REV-1', 'Review with a capture and a question'], ['ARCH-1', 'Shipped with text captures'], ['GONE-1', 'Text pairs with one side missing'], ['VIEW-1', 'Solo captures'], ['ONLY-1', 'Only a pair'], ['NONE-1', 'No captures at all'], ['NONE-2', 'Comparison with no capture list'], ['CMP-5', 'Comparison with a pair only'], ['CMP-6', 'Comparison with an unsided and a sided capture'], ['COL-1', 'First of two stories whose ids run together'], ['COL-12', 'Second of two stories whose ids run together']]) create(story, title);
  for (const story of ['CMP-1', 'CMP-2', 'CMP-3', 'CMP-4', 'REV-1', 'NONE-2', 'CMP-5', 'CMP-6']) question(story);
  store.close();

  writeFileSync(file('board-before.png'), png(40, 30, [200, 30, 30]));
  writeFileSync(file('board-after.png'), png(40, 30, [30, 30, 200]));
  writeFileSync(file('board-after-old.png'), png(40, 30, [90, 90, 90]));
  writeFileSync(file('flow.png'), png(40, 30, [30, 200, 30]));
  copyFileSync(new URL('./fixtures/evidence-before.webm', import.meta.url), file('clip-before.webm'));
  copyFileSync(new URL('./fixtures/evidence-after.webm', import.meta.url), file('clip-after.webm'));
  writeFileSync(file('output.txt'), 'same line\nold line\nend line\n');
  writeFileSync(file('output-after.txt'), 'same line\nnew line\nend line\n');
  writeFileSync(file('context-pack.md'), 'pack\n');
  writeFileSync(file('comparison.md'), 'summary\n');

  register('PAIRS-1', 'p-pack', 'document', 'PAIRS-1 context pack', 'context-pack.md');
  register('PAIRS-1', 'p-b1', 'before', 'Board before the change', 'board-before.png');
  register('PAIRS-1', 'p-a0', 'after', 'Board after old try', 'board-after.png');
  register('PAIRS-1', 'p-vb', 'recording', 'Before clip', 'clip-before.webm');
  register('PAIRS-1', 'p-tb', 'document', 'BEFORE: command output', 'output.txt');
  register('PAIRS-1', 'p-a1', 'after', 'Board after the change', 'board-after.png');
  register('PAIRS-1', 'p-va', 'recording', 'After clip', 'clip-after.webm');
  register('PAIRS-1', 'p-ta', 'document', 'AFTER: command output', 'output-after.txt');
  register('PAIRS-1', 'p-flow', 'diagram', 'Lone diagram of the flow', 'flow.png');
  register('PAIRS-1', 'p-sum', 'document', 'Before and after: summary of the change', 'comparison.md');

  writeFileSync(file('whitespace-before.txt'), 'alpha\r\nbeta  \r\ngamma');
  writeFileSync(file('whitespace-after.txt'), 'alpha\nbeta\ngamma\n');
  writeFileSync(file('indent-before.txt'), 'top\n  inner\n');
  writeFileSync(file('indent-after.txt'), 'top\n    inner\n');
  register('TEXTS-1', 't-wb', 'document', 'BEFORE: whitespace only', 'whitespace-before.txt');
  register('TEXTS-1', 't-wa', 'document', 'AFTER: whitespace only', 'whitespace-after.txt');
  register('TEXTS-1', 't-ib', 'document', 'BEFORE: indentation', 'indent-before.txt');
  register('TEXTS-1', 't-ia', 'document', 'AFTER: indentation', 'indent-after.txt');

  writeFileSync(file('big-before.txt'), lines(2001));
  writeFileSync(file('big-after.txt'), lines(2001).replace('row 7\n', 'row seven\n'));
  register('BIG-1', 'b-b', 'document', 'BEFORE: long output', 'big-before.txt');
  register('BIG-1', 'b-a', 'document', 'AFTER: long output', 'big-after.txt');

  writeFileSync(file('changed-after.png'), png(40, 30, [10, 10, 10]));
  writeFileSync(file('gone-after.png'), png(40, 30, [20, 20, 20]));
  copyFileSync(new URL('./fixtures/evidence-after.webm', import.meta.url), file('gone-clip.webm'));
  writeFileSync(file('gone-text.txt'), 'text that will go\n');
  writeFileSync(file('changed-text.txt'), 'text that will change\n');
  register('FAIL-1', 'f-img-changed', 'after', 'Changed image', 'changed-after.png');
  register('FAIL-1', 'f-img-gone', 'after', 'Deleted image', 'gone-after.png');
  register('FAIL-1', 'f-vid-gone', 'recording', 'Deleted video', 'gone-clip.webm');
  register('FAIL-1', 'f-txt-gone', 'document', 'AFTER: deleted text', 'gone-text.txt');
  register('FAIL-1', 'f-txt-changed', 'document', 'AFTER: changed text', 'changed-text.txt');
  writeFileSync(file('changed-after.png'), png(60, 40, [250, 250, 10]));
  writeFileSync(file('changed-text.txt'), 'text that changed after registration, longer\n');
  for (const name of ['gone-after.png', 'gone-clip.webm', 'gone-text.txt']) rmSync(file(name));

  register('CMP-2', 'c2-pack', 'document', 'CMP-2 context pack', 'context-pack.md');
  register('CMP-2', 'c2-b', 'before', 'Board before', 'board-before.png');
  register('CMP-3', 'c3-pack', 'document', 'CMP-3 context pack', 'context-pack.md');
  register('CMP-4', 'c4-b', 'document', 'BEFORE: command output', 'output.txt');
  register('REV-1', 'r-b', 'before', 'Board before', 'board-before.png');

  register('ARCH-1', 'ar-b', 'document', 'BEFORE: archived output', 'output.txt');
  register('ARCH-1', 'ar-a', 'document', 'AFTER: archived output', 'output-after.txt');

  writeFileSync(file('gone-a-before.txt'), 'a before\nshared\n');
  writeFileSync(file('gone-a-after.txt'), 'a after\nshared\n');
  writeFileSync(file('gone-b-before.txt'), 'b before\nshared\n');
  writeFileSync(file('gone-b-after.txt'), 'b after\nshared\n');
  register('GONE-1', 'g-ab', 'document', 'BEFORE: first output', 'gone-a-before.txt');
  register('GONE-1', 'g-aa', 'document', 'AFTER: first output', 'gone-a-after.txt');
  register('GONE-1', 'g-bb', 'document', 'BEFORE: second output', 'gone-b-before.txt');
  register('GONE-1', 'g-ba', 'document', 'AFTER: second output', 'gone-b-after.txt');
  rmSync(file('gone-a-before.txt'));
  rmSync(file('gone-b-after.txt'));

  writeFileSync(file('view-solo.png'), png(40, 30, [120, 60, 20]));
  copyFileSync(new URL('./fixtures/evidence-after.webm', import.meta.url), file('view-solo.webm'));
  writeFileSync(file('view-solo.txt'), 'solo line one\nsolo line two\n');
  register('VIEW-1', 'v-img', 'after', 'Solo after image', 'view-solo.png');
  register('VIEW-1', 'v-vid', 'recording', 'After solo clip', 'view-solo.webm');
  register('VIEW-1', 'v-txt', 'document', 'AFTER: solo text', 'view-solo.txt');

  writeFileSync(file('col-one.txt'), 'collision one' + String.fromCharCode(10));
  writeFileSync(file('col-two.txt'), 'collision two' + String.fromCharCode(10));
  register('COL-1', '2x', 'document', 'AFTER: first story text', 'col-one.txt');
  register('COL-12', 'x', 'document', 'AFTER: second story text', 'col-two.txt');
  register('ONLY-1', 'o-b', 'before', 'Only board before', 'board-before.png');
  register('ONLY-1', 'o-a', 'after', 'Only board after', 'board-after.png');
  register('CMP-5', 'c5-b', 'before', 'Pair board before', 'board-before.png');
  register('CMP-5', 'c5-a', 'after', 'Pair board after', 'board-after.png');
  register('CMP-6', 'c6-d', 'diagram', 'Lone flow', 'flow.png');
  register('CMP-6', 'c6-b', 'document', 'BEFORE: lone output', 'output.txt');

  raw = new DatabaseSync(dbFile);
  stateOf = (story, patch) => {
    const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get(story).state);
    Object.assign(state, typeof patch === 'function' ? patch(state) : patch);
    raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), story);
  };
  const phases = { 'PAIRS-1': 'review', 'TEXTS-1': 'review', 'BIG-1': 'review', 'FAIL-1': 'review', 'CMP-1': 'comparison', 'CMP-2': 'comparison', 'CMP-3': 'comparison', 'CMP-4': 'comparison', 'REV-1': 'review', 'ARCH-1': 'closed' };
  for (const [story, phase] of Object.entries(phases)) stateOf(story, { phase, artifacts: artifacts[story] ?? [] });
  stateOf('ARCH-1', { retro: { mergedAt: new Date().toISOString() } });
  for (const [story, phase] of Object.entries({ 'GONE-1': 'review', 'VIEW-1': 'review', 'ONLY-1': 'review', 'NONE-1': 'review', 'NONE-2': 'comparison', 'CMP-5': 'comparison', 'CMP-6': 'comparison', 'COL-1': 'review', 'COL-12': 'review' })) stateOf(story, { phase });
  for (const story of ['GONE-1', 'VIEW-1', 'ONLY-1', 'CMP-5', 'CMP-6', 'COL-1', 'COL-12']) stateOf(story, { artifacts: artifacts[story] });
  stateOf('CMP-2', { plan: Array.from({ length: 160 }, (_, n) => 'Plan paragraph ' + n + ' of the long plan.').join('\n\n') });

  const { start } = await import('./serve.mjs');
  center = await start({ port: await freePort(), dbPath: dbFile, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });

  for (const [id, status] of [['p-b1', 200], ['f-img-changed', 409], ['f-img-changed&current=1', 200], ['f-img-gone&current=1', 404], ['f-img-gone', 404]]) {
    const story = id.startsWith('p-') ? 'PAIRS-1' : 'FAIL-1';
    const response = await fetch(center.url + 'api/media?story=' + story + '&id=' + id);
    assert.equal(response.status, status, 'seed check: ' + id);
  }

  browser = await launchBrowser(browserPath, root, { size: '1680,1050' });
  const debugPort = browser.debugPort;
  let pages;
  for (let i = 0; i < 50 && !pages?.some(each => each.type === 'page'); i++) {
    pages = await fetch('http://127.0.0.1:' + debugPort + '/json/list').then(response => response.json(), () => null);
    if (!pages?.some(each => each.type === 'page')) await sleep(100);
  }
  const page = pages.find(each => each.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__errors = []; window.addEventListener('unhandledrejection', event => window.__errors.push(String(event.reason))); window.addEventListener('error', event => window.__errors.push(String(event.message)));" });
  await send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  await center?.close();
  raw?.close();
  await removeRoot(root, leftovers);
});

const key = async (name, code, windowsVirtualKeyCode) => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode });
};

const clickAt = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};

const showView = async view => {
  await open(center.url);
  await until(`(() => {
    if (document.querySelector('${view === 'archive' ? 'article.archive-row' : 'article.track'}')) return true;
    document.querySelector('.views button[data-view="${view}"]')?.click();
    return false;
  })()`, 'the ' + view + ' view');
};

const openStory = async (id, prepare) => {
  await showView('track');
  if (prepare) await evaluate(prepare);
  await until(`(() => {
    const row = [...document.querySelectorAll('article.track')].find(each => each.querySelector('.id')?.textContent === '${id}');
    if (!row?.classList.contains('waiting')) row?.click();
    else if (!document.querySelector('#detail[open]')) {
      const details = () => [...document.querySelectorAll('.decision[data-story="' + row.querySelector('.id').textContent + '"] header button')].find(button => button.textContent === 'Details');
      if (!details()) document.getElementById('stat-waiting-button').click();
      details()?.click();
    }
    return Boolean(document.querySelector('#detail[open]'));
  })()`, 'the detail window of ' + id);
  await until(`performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/api/history?story=${id}') && entry.responseEnd > 0)`, 'the history of ' + id);
  await sleep(50);
  await evaluate(`document.querySelector('#detail .stage').click()`);
};

const helpers = `
const evidence = () => document.getElementById('evidence') ?? (() => { throw new Error('the detail window has no #evidence section'); })();
const shown = () => [...document.querySelectorAll('#detail .captures, #detail .stage-documents')];
const deepest = text => shown().flatMap(section => [...section.querySelectorAll('*')]).filter(node => node.textContent.includes(text)).at(-1);
const left = text => deepest(text).getBoundingClientRect().left;
const top = text => deepest(text).getBoundingClientRect().top;
const rowOf = (a, b) => [...evidence().querySelectorAll('*')].filter(node => node.textContent.includes(a) && node.textContent.includes(b)).at(-1);
const info = node => {
  const candidates = [node, node.parentElement].filter(Boolean);
  const own = candidates.find(each => each.textContent.trim().length < node.textContent.trim().length + 3) ?? node;
  const sign = (getComputedStyle(own, '::before').content + getComputedStyle(own, '::after').content).replace(/["']/g, '') + own.textContent.trim().slice(0, 1) + (own.previousElementSibling?.textContent.trim().length === 1 ? own.previousElementSibling.textContent.trim() : '');
  return { removed: sign.includes('-'), added: sign.includes('+'), color: [own, own.parentElement, own.parentElement?.parentElement].filter(Boolean).map(each => getComputedStyle(each).color + getComputedStyle(each).backgroundColor).join('|') };
};
const lineOf = text => info(deepest(text));
const linesIn = (root, text) => [...root.querySelectorAll('*')].filter(node => node.textContent.includes(text) && ![...node.children].some(child => child.textContent.includes(text))).map(info);
`;

test('an image pair shows in one row, before left and after right, each with its caption', { skip }, async () => {
  await openStory('PAIRS-1');
  const result = await evaluate(`(() => { ${helpers}
    const heading = [...document.querySelectorAll('#detail h3')].map(node => node.textContent);
    const row = rowOf('Board before the change', 'Board after the change');
    const images = row ? [...row.querySelectorAll('img')] : [];
    return { heading, hasRow: Boolean(row), before: left('Board before the change'), after: left('Board after the change'),
      images: images.map(image => ({ src: image.getAttribute('src'), left: image.getBoundingClientRect().left })) };
  })()`);
  assert.ok(result.heading.some(text => /Before and after/.test(text)), 'a Before and after section: ' + result.heading);
  assert.ok(result.hasRow, 'the two captions share one row');
  assert.ok(result.before < result.after, 'before left of after');
  assert.equal(result.images.length, 2);
  assert.ok(result.images[0].left < result.images[1].left);
  assert.ok(result.images.every(image => image.src.startsWith('/api/media?')));
});

test('a capture registered again shows only its newest entry', { skip }, async () => {
  await openStory('PAIRS-1');
  const text = await evaluate(`(() => { ${helpers} return evidence().textContent; })()`);
  assert.ok(!text.includes('Board after old try'));
});

test('singles and other documents follow the pairs, and a summary stays a link', { skip }, async () => {
  await openStory('PAIRS-1');
  const result = await evaluate(`(() => { ${helpers}
    const rows = ['Board before the change', 'Before clip', 'BEFORE: command output'].map(text => deepest(text).getBoundingClientRect().bottom);
    const links = [...document.querySelectorAll('#detail .stage-documents a')].map(link => link.textContent);
    return { lastPair: Math.max(...rows), diagram: top('Lone diagram of the flow'), pack: top('PAIRS-1 context pack'), summary: top('Before and after: summary of the change'), links,
      diagramImages: Boolean(deepest('Lone diagram of the flow').closest('li, figure, div')?.querySelector('img')) };
  })()`);
  assert.ok(result.diagram >= result.lastPair - 1, 'the diagram is below the pairs');
  assert.ok(result.pack >= result.diagram && result.summary >= result.diagram, 'documents are below the singles');
  assert.ok(result.links.some(text => text.includes('PAIRS-1 context pack')));
  assert.ok(result.links.some(text => text.includes('Before and after: summary of the change')));
  assert.ok(result.diagramImages);
});

test('a text pair shows as monospace text with removed lines marked - and added lines marked +', { skip }, async () => {
  await openStory('PAIRS-1');
  const result = await until(`(() => { ${helpers}
    const row = rowOf('BEFORE: command output', 'AFTER: command output');
    if (!row || !row.textContent.includes('old line') || !row.textContent.includes('new line')) return null;
    const family = getComputedStyle(deepest('same line')).fontFamily;
    return { family, before: left('old line'), after: left('new line'), old: lineOf('old line'), added: lineOf('new line'), same: lineOf('same line') };
  })()`, 'both text panes');
  assert.match(result.family, /mono|consolas|courier/i);
  assert.ok(result.before < result.after);
  assert.equal(result.old.removed, true, 'old line has a - margin sign');
  assert.equal(result.added.added, true, 'new line has a + margin sign');
  assert.equal(result.old.added, false);
  assert.equal(result.added.removed, false);
  assert.equal(result.same.removed || result.same.added, false, 'an unchanged line has no sign');
  assert.notEqual(result.old.color, result.same.color, 'a removed line has its own colour');
  assert.notEqual(result.added.color, result.same.color, 'an added line has its own colour');
});

test('texts that differ only in line endings, trailing spaces or a final newline show no marks, a change of indentation does', { skip }, async () => {
  await openStory('TEXTS-1');
  const result = await until(`(() => { ${helpers}
    const plain = rowOf('BEFORE: whitespace only', 'AFTER: whitespace only');
    const indent = rowOf('BEFORE: indentation', 'AFTER: indentation');
    if (!plain?.textContent.includes('gamma') || !indent?.textContent.includes('inner')) return null;
    return { alpha: lineOf('alpha'), beta: lineOf('beta'), gamma: lineOf('gamma'), top: lineOf('top'), inner: [...indent.querySelectorAll('*')].filter(node => node.textContent.includes('inner')).length, note: evidence().textContent.includes('Too long to highlight differences.') };
  })()`, 'the text panes');
  for (const name of ['alpha', 'beta', 'gamma']) assert.equal(result[name].removed || result[name].added, false, name + ' is not marked');
  assert.equal(result.top.removed || result.top.added, false);
  assert.equal(result.note, false);
  const marks = await evaluate(`(() => { ${helpers}
    const indent = rowOf('BEFORE: indentation', 'AFTER: indentation');
    const found = linesIn(indent, 'inner');
    return { removed: found.some(line => line.removed), added: found.some(line => line.added) };
  })()`);
  assert.equal(marks.removed, true, 'the before indentation line carries a - sign');
  assert.equal(marks.added, true, 'the after indentation line carries a + sign');
});

test('a text side over 2,000 lines shows unmarked with a note', { skip }, async () => {
  await openStory('BIG-1');
  const result = await until(`(() => { ${helpers}
    const row = rowOf('BEFORE: long output', 'AFTER: long output');
    if (!row || !row.textContent.includes('row 2000')) return null;
    return { note: row.textContent.includes('Too long to highlight differences.'), seven: lineOf('row seven'), signs: (row.textContent.match(/^[+-]/gm) ?? []).length };
  })()`, 'the long text pair');
  assert.equal(result.note, true);
  assert.equal(result.seven.added, false);
  assert.equal(result.signs, 0);
});

test('a deleted or changed capture shows one message and its file name, for an image, a video and a text', { skip }, async () => {
  await openStory('FAIL-1');
  const expected = ['changed-after.png', 'gone-after.png', 'gone-clip.webm', 'gone-text.txt', 'changed-text.txt'];
  const result = await until(`(() => { ${helpers}
    for (const node of document.querySelectorAll('#evidence img, #evidence video, #evidence pre, #evidence li, #evidence figure')) node.scrollIntoView({ block: 'center' });
    const text = evidence().textContent;
    const count = sentence => text.split(sentence).length - 1;
    return count('This file changed after it was registered.') === 2 && count('The capture file is missing.') === 3 ? text : null;
  })()`, 'two changed and three missing messages', 20000);
  for (const name of expected) assert.ok(result.includes(name), name + ' is named');
});

test('clicking an image opens the viewer at window size, swaps between before and after, and Escape closes only the viewer', { skip }, async () => {
  await openStory('PAIRS-1');
  const point = await until(`(() => { ${helpers}
    const image = rowOf('Board before the change', 'Board after the change').querySelector('img');
    if (!image.complete || image.naturalWidth === 0) return null;
    image.scrollIntoView({ block: 'center' });
    const box = image.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  })()`, 'the loaded image');
  await clickAt(point.x, point.y);
  const opened = await until(`(() => {
    const viewer = document.getElementById('viewer');
    if (!viewer?.open) return null;
    const box = viewer.getBoundingClientRect();
    const media = viewer.querySelector('img');
    return { width: box.width, height: box.height, innerWidth, innerHeight, text: viewer.textContent, src: media?.getAttribute('src'), buttons: [...viewer.querySelectorAll('button')].map(button => (button.textContent + ' ' + (button.getAttribute('aria-label') ?? '')).trim()) };
  })()`, 'the viewer');
  assert.ok(opened.width >= opened.innerWidth * 0.8 && opened.height >= opened.innerHeight * 0.8, 'viewer is about the window size');
  assert.ok(opened.text.includes('Board before the change'), 'viewer shows the caption');
  assert.ok(opened.buttons.some(text => /close/i.test(text)), 'a close button: ' + opened.buttons);
  assert.ok(opened.buttons.includes('Show after'));
  await evaluate(`[...document.getElementById('viewer').querySelectorAll('button')].find(button => button.textContent.trim() === 'Show after').click()`);
  const swapped = await until(`(() => {
    const viewer = document.getElementById('viewer');
    return viewer.textContent.includes('Board after the change') && [...viewer.querySelectorAll('button')].some(button => button.textContent.trim() === 'Show before') ? viewer.querySelector('img').getAttribute('src') : null;
  })()`, 'the swap to the after');
  assert.notEqual(swapped, opened.src);
  await evaluate(`[...document.getElementById('viewer').querySelectorAll('button')].find(button => button.textContent.trim() === 'Show before').click()`);
  await until(`document.getElementById('viewer').textContent.includes('Board before the change')`, 'the swap back');
  await key('Escape', 'Escape', 27);
  await until(`!document.getElementById('viewer').open`, 'the viewer to close');
  assert.equal(await evaluate(`document.getElementById('detail').open`), true);
});

test('a click on the viewer backdrop closes it', { skip }, async () => {
  await openStory('PAIRS-1');
  await evaluate(`(() => { ${helpers}
    const image = rowOf('Board before the change', 'Board after the change').querySelector('img');
    image.scrollIntoView({ block: 'center' });
    image.click();
  })()`);
  await until(`document.getElementById('viewer')?.open`, 'the viewer');
  await evaluate(`document.getElementById('viewer').click()`);
  await until(`!document.getElementById('viewer').open`, 'the viewer to close');
});

test('a video pair plays with native controls inside its half of the row, and only Enlarge opens the viewer', { skip }, async () => {
  await openStory('PAIRS-1');
  const result = await until(`(() => { ${helpers}
    const row = rowOf('Before clip', 'After clip');
    const videos = row ? [...row.querySelectorAll('video')] : [];
    if (videos.length !== 2 || videos.some(video => video.readyState < 1)) return null;
    const box = row.getBoundingClientRect();
    return { controls: videos.map(video => video.controls), rects: videos.map(video => { const rect = video.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width }; }), row: { left: box.left, right: box.right, width: box.width }, unavailable: row.textContent.includes('Capture unavailable') };
  })()`, 'two loaded videos');
  assert.deepEqual(result.controls, [true, true]);
  assert.ok(result.rects[0].right <= result.rects[1].left + 1, 'before video left of after video');
  assert.ok(result.rects.every(rect => rect.width <= result.row.width / 2 + 2), 'each video fits its half');
  assert.equal(result.unavailable, false);
  const play = await evaluate(`(() => { ${helpers}
    const video = rowOf('Before clip', 'After clip').querySelector('video');
    video.scrollIntoView({ block: 'center' });
    const box = video.getBoundingClientRect();
    return { x: box.left + 18, y: box.bottom - 18 };
  })()`);
  await clickAt(play.x, play.y);
  await sleep(400);
  assert.equal(await evaluate(`Boolean(document.getElementById('viewer')?.open)`), false, 'pressing the play control does not open the viewer');
  await evaluate(`(() => { ${helpers}
    const row = rowOf('Before clip', 'After clip');
    [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Enlarge').click();
  })()`);
  await until(`document.getElementById('viewer')?.open && document.getElementById('viewer').querySelector('video')`, 'the viewer with a video');
});

test('the Enlarge button of a text pane opens the viewer with that text', { skip }, async () => {
  await openStory('PAIRS-1');
  await until(`(() => { ${helpers}
    const row = rowOf('BEFORE: command output', 'AFTER: command output');
    return row?.textContent.includes('old line') ? true : null;
  })()`, 'the text pane');
  await evaluate(`(() => { ${helpers}
    const row = rowOf('BEFORE: command output', 'AFTER: command output');
    [...row.querySelectorAll('button')].find(button => button.textContent.trim() === 'Enlarge').click();
  })()`);
  const text = await until(`document.getElementById('viewer')?.open ? document.getElementById('viewer').textContent : null`, 'the viewer');
  assert.ok(text.includes('old line') || text.includes('new line'));
});

const cardButton = story => `(() => {
  const card = [...document.querySelectorAll('.decision')].find(each => each.dataset.story === '${story}');
  if (!card) return null;
  return { present: [...card.querySelectorAll('button')].some(button => button.textContent.trim() === 'View before and after') };
})()`;

test('a comparison question card shows View before and after only when a capture with a side exists, and it opens the section', { skip }, async () => {
  await open(center.url);
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
  await until(`document.querySelector('.decision[data-story="CMP-1"]') && document.querySelector('.decision[data-story="REV-1"]')`, 'the question cards');
  assert.equal((await evaluate(cardButton('CMP-1'))).present, false, 'no capture yet');
  assert.equal((await evaluate(cardButton('CMP-2'))).present, true, 'an image capture');
  assert.equal((await evaluate(cardButton('CMP-3'))).present, false, 'a context pack is not a capture');
  assert.equal((await evaluate(cardButton('CMP-4'))).present, true, 'a text capture');
  assert.equal((await evaluate(cardButton('REV-1'))).present, false, 'not in the comparison phase');

  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(dbFile);
  const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get('CMP-1').state);
  state.artifacts = [register('CMP-1', 'c1-b', 'before', 'Board before', 'board-before.png')];
  raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), 'CMP-1');
  raw.close();
  await until(`(${cardButton('CMP-1')})?.present`, 'the button to appear without a reload', 20000);

  await evaluate(`[...document.querySelector('.decision[data-story="CMP-1"]').querySelectorAll('button')].find(button => button.textContent.trim() === 'View before and after').click()`);
  const shown = await until(`(() => {
    const evidence = document.querySelector('#detail[open] #evidence');
    if (!evidence) return null;
    const box = evidence.getBoundingClientRect();
    return box.top >= 0 && box.top < innerHeight;
  })()`, 'the detail window at the evidence section');
  assert.equal(shown, true);
});

test('a shipped story shows the section in the Archive, requests each text capture once, and the card and row carry no media', { skip }, async () => {
  await showView('archive');
  const noMedia = await evaluate(`[...document.querySelectorAll('article.archive-row')].every(row => !row.querySelector('img, video'))`);
  assert.equal(noMedia, true);
  await evaluate(`[...document.querySelectorAll('article.archive-row')].find(row => row.textContent.includes('ARCH-1')).click()`);
  await until(`(() => { ${helpers}
    const row = evidence() && rowOf('BEFORE: archived output', 'AFTER: archived output');
    return row?.textContent.includes('old line') && row.textContent.includes('new line') ? true : null;
  })()`, 'the archived text pair');
  await sleep(1500);
  const requests = await evaluate(`(() => {
    const names = performance.getEntriesByType('resource').map(entry => entry.name);
    return { before: names.filter(name => name.includes('id=ar-b')).length, after: names.filter(name => name.includes('id=ar-a')).length, history: names.filter(name => name.includes('/api/history?story=ARCH-1')).length };
  })()`);
  assert.deepEqual([requests.before, requests.after], [1, 1]);
  assert.ok(requests.history >= 1);
  await showView('track');
  const card = await evaluate(`[...document.querySelectorAll('article.track')].every(row => !row.querySelector('img, video'))`);
  assert.equal(card, true);
});

const shapes = `
const tag = node => node.tagName.toLowerCase() + (node.className ? '.' + String(node.className).trim().split(/\\s+/).join('.') : '');
const attr = (node, name) => node.getAttribute(name);
`;

const gate = rejects => `(() => {
  window.__gate = { held: true, queue: [], rejects: ${JSON.stringify(rejects)} };
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(input?.url ?? input);
    if (!url.includes('/api/media')) return real(input, init);
    return new Promise((resolve, reject) => {
      const go = () => { if (window.__gate.rejects.some(part => url.includes(part))) reject(new TypeError('offline')); else resolve(real(input, init)); };
      if (window.__gate.held) window.__gate.queue.push(go); else go();
    });
  };
})()`;
const release = `(() => { window.__gate.held = false; window.__gate.queue.splice(0).forEach(go => go()); })()`;

const openInbox = async () => {
  await open(center.url);
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
};

const noErrors = async () => assert.deepEqual(await evaluate(`window.__errors`), []);

test('the evidence section is a heading, the pairs, the singles and the document links, each built from its own classes and attributes', { skip }, async () => {
  await openStory('PAIRS-1');
  const result = await until(`(() => { ${helpers} ${shapes}
    const section = evidence();
    if (section.querySelectorAll('.text-pane .lines').length !== 2) return null;
    const link = li => { const a = li.firstElementChild; return { kids: [...li.children].map(tag), href: attr(a, 'href'), target: attr(a, 'target'), rel: attr(a, 'rel'), text: a.textContent, items: a.children.length }; };
    return {
      tag: section.tagName + '#' + section.id,
      children: [...section.children].map(tag),
      heading: section.firstElementChild.textContent,
      pairs: [...section.querySelectorAll(':scope > .pair')].map(pair => [...pair.children].map(figure => ({ figure: tag(figure), kids: [...figure.children].map(tag), caption: figure.firstElementChild.textContent }))),
      singles: [...section.querySelectorAll(':scope > .singles > *')].map(figure => ({ figure: tag(figure), kids: [...figure.children].map(tag), caption: figure.firstElementChild.textContent })),
      thumbs: [...section.querySelectorAll('button.thumb')].map(button => ({ type: attr(button, 'type'), label: attr(button, 'aria-label'), kids: [...button.children].map(tag), alt: attr(button.firstElementChild, 'alt'), loading: attr(button.firstElementChild, 'loading'), local: attr(button.firstElementChild, 'src').startsWith('/api/media?story=') })),
      videos: [...section.querySelectorAll('video')].map(video => ({ controls: attr(video, 'controls'), preload: attr(video, 'preload'), local: attr(video, 'src').startsWith('/api/media?story='), parent: tag(video.parentElement), next: tag(video.nextElementSibling), nextType: attr(video.nextElementSibling, 'type'), nextText: video.nextElementSibling.textContent })),
      panes: [...section.querySelectorAll('.text-pane')].map(pane => ({ parent: tag(pane.parentElement), next: tag(pane.nextElementSibling), nextType: attr(pane.nextElementSibling, 'type'), nextText: pane.nextElementSibling.textContent })),
      documents: [...document.querySelectorAll('#detail .stage-documents > ul.evidence > li')].map(link),
      diagrams: [...document.querySelectorAll('#detail .stage-diagram > *')].map(tag),
    };
  })()`, 'the evidence section with both text panes filled');
  assert.equal(result.tag, 'SECTION#evidence');
  assert.deepEqual(result.children, ['h3', 'div.pair', 'div.pair', 'div.pair']);
  assert.equal(result.heading, 'Before and after');
  const figure = (kids, caption) => ({ figure: 'figure.capture', kids, caption });
  assert.deepEqual(result.pairs, [
    [figure(['figcaption', 'button.thumb'], 'Board before the change'), figure(['figcaption', 'button.thumb'], 'Board after the change')],
    [figure(['figcaption', 'video', 'button.link'], 'Before clip'), figure(['figcaption', 'video', 'button.link'], 'After clip')],
    [figure(['figcaption', 'div.text-pane', 'button.link'], 'BEFORE: command output'), figure(['figcaption', 'div.text-pane', 'button.link'], 'AFTER: command output')],
  ]);
  assert.deepEqual(result.singles, []);
  assert.deepEqual(result.diagrams, ['h3', 'figure.capture']);
  const thumb = caption => ({ type: 'button', label: 'Enlarge ' + caption, kids: ['img'], alt: caption, loading: 'lazy', local: true });
  assert.deepEqual(result.thumbs, [thumb('Board before the change'), thumb('Board after the change')]);
  const video = { controls: '', preload: 'metadata', local: true, parent: 'figure.capture', next: 'button.link', nextType: 'button', nextText: 'Enlarge' };
  assert.deepEqual(result.videos, [video, video]);
  const pane = { parent: 'figure.capture', next: 'button.link', nextType: 'button', nextText: 'Enlarge' };
  assert.deepEqual(result.panes, [pane, pane]);
  const link = (id, text) => ({ kids: ['a'], href: '/api/media?story=PAIRS-1&id=' + id, target: '_blank', rel: 'noopener', text, items: 0 });
  assert.deepEqual(result.documents, [link('p-pack', 'document · PAIRS-1 context pack (context-pack.md)'), link('p-sum', 'document · Before and after: summary of the change (comparison.md)')]);
  await noErrors();
});

test('a text pair is two panes of lines, each a sign and a text, the changed lines marked with their own class', { skip }, async () => {
  await openStory('PAIRS-1');
  const result = await until(`(() => { ${helpers} ${shapes}
    const panes = [...evidence().querySelectorAll('.text-pane')];
    if (panes.length !== 2 || panes.some(pane => !pane.querySelector('.lines'))) return null;
    return panes.map(pane => ({ kids: [...pane.children].map(tag), rows: [...pane.querySelectorAll('.lines > *')].map(row => ({ row: tag(row), kids: [...row.children].map(tag), sign: row.children[0].textContent, text: row.children[1].textContent })) }));
  })()`, 'both text panes');
  const row = (name, sign, text) => ({ row: 'div.' + name, kids: ['span.sign', 'span.text'], sign, text });
  assert.deepEqual(result[0], { kids: ['div.lines'], rows: [row('line', ' ', 'same line'), row('line.removed', '-', 'old line'), row('line', ' ', 'end line')] });
  assert.deepEqual(result[1], { kids: ['div.lines'], rows: [row('line', ' ', 'same line'), row('line.added', '+', 'new line'), row('line', ' ', 'end line')] });
  await noErrors();
});

test('a text capture shows Loading… until its text arrives, and the viewer does the same', { skip }, async () => {
  await openStory('PAIRS-1', gate([]));
  const loading = await until(`(() => { ${helpers} ${shapes}
    const panes = [...evidence().querySelectorAll('.text-pane')];
    return panes.length === 2 ? panes.map(pane => ({ kids: [...pane.children].map(tag), text: pane.textContent })) : null;
  })()`, 'the loading panes');
  assert.deepEqual(loading, [{ kids: ['p.hint'], text: 'Loading…' }, { kids: ['p.hint'], text: 'Loading…' }]);
  await evaluate(`(() => { ${helpers}
    [...evidence().querySelectorAll('.text-pane')][1].nextElementSibling.click();
  })()`);
  const viewer = await until(`(() => { ${shapes}
    const viewer = document.getElementById('viewer');
    if (!viewer.open) return null;
    const media = viewer.querySelector('.viewer-media');
    return { kids: [...media.children].map(tag), text: media.textContent };
  })()`, 'the viewer while loading');
  assert.deepEqual(viewer, { kids: ['p.hint'], text: 'Loading…' });
  await evaluate(release);
  const shown = await until(`(() => { ${shapes}
    const media = document.getElementById('viewer').querySelector('.viewer-media');
    return media.querySelector('pre') ? { kids: [...media.children].map(tag), text: media.textContent } : null;
  })()`, 'the viewer text');
  assert.deepEqual(shown, { kids: ['pre'], text: 'same line\nnew line\nend line\n' });
  await noErrors();
});

test('a text that cannot be fetched at all shows the unavailable message with its file name and does not break the other side', { skip }, async () => {
  await openStory('PAIRS-1', gate(['id=p-tb']));
  await evaluate(release);
  const result = await until(`(() => { ${helpers} ${shapes}
    const row = rowOf('BEFORE: command output', 'AFTER: command output');
    const panes = [...row.querySelectorAll('.text-pane')];
    if (panes.length !== 2 || panes.some(pane => pane.textContent === 'Loading…')) return null;
    const missing = panes[0].firstElementChild;
    return { row: [...row.children].map(tag), left: [...panes[0].children].map(tag), missing: { text: missing.textContent, code: missing.querySelector('code').textContent, kids: [...missing.children].map(tag) }, right: [...panes[1].children].map(tag), rightText: panes[1].textContent };
  })()`, 'the unavailable pane');
  assert.deepEqual(result.row, ['figure.capture', 'figure.capture']);
  assert.deepEqual(result.left, ['p.unavailable']);
  assert.deepEqual(result.missing, { text: 'Capture unavailable. output.txt', code: 'output.txt', kids: ['span', 'code'] });
  assert.deepEqual(result.right, ['pre']);
  assert.equal(result.rightText, 'same line\nnew line\nend line\n');
  await evaluate(`(() => { ${helpers}
    [...rowOf('BEFORE: command output', 'AFTER: command output').querySelectorAll('.text-pane')][0].nextElementSibling.click();
  })()`);
  const viewer = await until(`(() => { ${shapes}
    const viewer = document.getElementById('viewer');
    const media = viewer.querySelector('.viewer-media');
    return viewer.open && media.querySelector('p.unavailable') ? { kids: [...media.children].map(tag), code: media.querySelector('code').textContent } : null;
  })()`, 'the viewer with the unavailable text');
  assert.deepEqual(viewer, { kids: ['p.unavailable'], code: 'output.txt' });
  const enlargeAgain = async () => {
    await evaluate(`document.querySelector('#viewer button.close').click()`);
    await until(`!document.getElementById('viewer').open`, 'the viewer to close');
    await evaluate(`(() => { ${helpers}
      [...rowOf('BEFORE: command output', 'AFTER: command output').querySelectorAll('.text-pane')][0].nextElementSibling.click();
    })()`);
    return until(`(() => {
      const viewer = document.getElementById('viewer');
      const pre = viewer.querySelector('.viewer-media pre');
      return viewer.open && pre ? pre.textContent : null;
    })()`, 'the viewer to show the text after the fetch works again', 3000);
  };
  const requests = () => evaluate(`performance.getEntriesByType('resource').filter(entry => entry.name.includes('id=p-tb')).length`);
  await evaluate(`window.__gate.rejects = []`);
  assert.equal(await enlargeAgain(), 'same line\nold line\nend line\n');
  await sleep(300);
  const fetched = await requests();
  assert.equal(fetched, 1, 'the retry requests the capture once');
  assert.equal(await enlargeAgain(), 'same line\nold line\nend line\n');
  await sleep(300);
  assert.equal(await requests(), fetched, 'the successful text is cached');
  await noErrors();
});

test('a text pair with one side missing shows the other as plain text, the missing one as unavailable, and no too-long note', { skip }, async () => {
  await openStory('GONE-1');
  const result = await until(`(() => { ${helpers} ${shapes}
    const rows = [...evidence().querySelectorAll('.pair')];
    if (rows.length !== 2 || rows.some(row => row.textContent.includes('Loading…') || row.textContent.includes('Capture unavailable.'))) return null;
    return rows.map(row => ({ kids: [...row.children].map(tag), panes: [...row.querySelectorAll('.text-pane')].map(pane => ({ kids: [...pane.children].map(tag), text: pane.textContent })) }));
  })()`, 'both rows');
  const unavailable = name => ({ kids: ['p.unavailable'], text: 'The capture file is missing. ' + name });
  assert.deepEqual(result, [
    { kids: ['figure.capture', 'figure.capture'], panes: [unavailable('gone-a-before.txt'), { kids: ['pre'], text: 'a after\nshared\n' }] },
    { kids: ['figure.capture', 'figure.capture'], panes: [{ kids: ['pre'], text: 'b before\nshared\n' }, unavailable('gone-b-after.txt')] },
  ]);
  await noErrors();
});

test('a text pair too long to compare is plain text with the note after its two figures', { skip }, async () => {
  await openStory('BIG-1');
  const result = await until(`(() => { ${helpers} ${shapes}
    const row = rowOf('BEFORE: long output', 'AFTER: long output');
    if (!row?.querySelector('.text-pane pre')) return null;
    const note = row.lastElementChild;
    return { kids: [...row.children].map(tag), noteTag: tag(note), noteText: note.textContent, panes: [...row.querySelectorAll('.text-pane')].map(pane => [...pane.children].map(tag)), lines: row.querySelectorAll('.lines, .line, .sign').length };
  })()`, 'the long pair');
  assert.deepEqual(result, { kids: ['figure.capture', 'figure.capture', 'p.hint.note'], noteTag: 'p.hint.note', noteText: 'Too long to highlight differences.', panes: [['pre'], ['pre']], lines: 0 });
  await noErrors();
});

test('a single text capture is plain text in one pane', { skip }, async () => {
  await openStory('CMP-4');
  const result = await until(`(() => { ${helpers} ${shapes}
    const pane = evidence().querySelector('.singles .text-pane');
    if (!pane?.querySelector('pre')) return null;
    return { children: [...evidence().children].map(tag), singles: [...evidence().querySelector('.singles').children].map(tag), kids: [...pane.children].map(tag), text: pane.textContent, caption: pane.parentElement.firstElementChild.textContent };
  })()`, 'the single text');
  assert.deepEqual(result, { children: ['h3', 'div.singles'], singles: ['figure.capture'], kids: ['pre'], text: 'same line\nold line\nend line\n', caption: 'BEFORE: command output' });
  await noErrors();
});

test('a story shows only the lists it has: pairs, singles, documents, or no section at all', { skip }, async () => {
  const sections = {};
  for (const id of ['ONLY-1', 'CMP-3', 'CMP-2', 'NONE-1']) {
    await openStory(id);
    sections[id] = await until(`(() => {
      const detail = document.querySelector('#detail[open]');
      if (!detail || !detail.textContent.includes('${id}')) return null;
      const section = document.getElementById('evidence');
      return { present: Boolean(section), children: section ? [...section.children].map(node => node.tagName.toLowerCase() + (node.className ? '.' + node.className : '')) : [], headings: [...detail.querySelectorAll('h3')].map(node => node.textContent), open: detail.open };
    })()`, 'the detail of ' + id);
    await evaluate(`document.getElementById('detail').close()`);
  }
  assert.deepEqual(sections['ONLY-1'].children, ['h3', 'div.pair']);
  assert.equal(sections['CMP-3'].present, false);
  assert.ok(sections['CMP-3'].headings.includes('Documents'));
  assert.ok(!sections['CMP-3'].headings.includes('Before and after'));
  assert.deepEqual(sections['CMP-2'].children, ['h3', 'div.singles']);
  assert.ok(sections['CMP-2'].headings.includes('Documents'));
  assert.equal(sections['NONE-1'].present, false);
  assert.ok(!sections['NONE-1'].headings.includes('Before and after'));
  assert.equal(sections['NONE-1'].open, true);
});

test('the viewer holds the caption, a swap button and a close button over the media, and closes only from the close button, Escape or the backdrop', { skip }, async () => {
  await openStory('PAIRS-1');
  await evaluate(`(() => { ${helpers}
    const image = rowOf('Board before the change', 'Board after the change').querySelector('img');
    image.scrollIntoView({ block: 'center' });
    image.parentElement.click();
  })()`);
  const viewer = await until(`(() => { ${shapes}
    const viewer = document.getElementById('viewer');
    if (!viewer.open) return null;
    const header = viewer.firstElementChild;
    const [swap, close] = [header.children[1], header.children[2]];
    const media = viewer.querySelector('.viewer-media');
    const image = media.firstElementChild;
    return { children: [...viewer.children].map(tag), header: [...header.children].map(tag), caption: header.firstElementChild.textContent, headerText: header.textContent, swap: { type: attr(swap, 'type'), text: swap.textContent }, close: { type: attr(close, 'type'), label: attr(close, 'aria-label'), text: close.textContent }, media: [...media.children].map(tag), alt: attr(image, 'alt'), local: attr(image, 'src').startsWith('/api/media?story=PAIRS-1&id=p-b1') };
  })()`, 'the viewer');
  assert.deepEqual(viewer, {
    children: ['header', 'div.viewer-media'],
    header: ['span.viewer-caption', 'button', 'button.close'],
    caption: 'Board before the change',
    headerText: 'Board before the changeShow after✕',
    swap: { type: 'button', text: 'Show after' },
    close: { type: 'button', label: 'Close', text: '✕' },
    media: ['img'],
    alt: 'Board before the change',
    local: true,
  });
  await evaluate(`document.querySelector('#viewer .viewer-caption').click()`);
  await evaluate(`document.querySelector('#viewer .viewer-media img').click()`);
  await evaluate(`document.querySelector('#viewer header').click()`);
  await sleep(200);
  assert.equal(await evaluate(`document.getElementById('viewer').open`), true, 'a click inside the viewer leaves it open');
  await evaluate(`document.querySelector('#viewer button.close').click()`);
  await until(`!document.getElementById('viewer').open`, 'the close button to close the viewer');
  assert.equal(await evaluate(`document.getElementById('detail').open`), true);
  await noErrors();
});

test('the viewer of a capture with no partner has no swap button, and a video opens with controls', { skip }, async () => {
  await openStory('PAIRS-1');
  await evaluate(`(() => { ${helpers}
    const thumb = document.querySelector('#detail .stage-diagram button.thumb');
    thumb.scrollIntoView({ block: 'center' });
    thumb.click();
  })()`);
  const single = await until(`(() => { ${shapes}
    const viewer = document.getElementById('viewer');
    return viewer.open ? { header: [...viewer.firstElementChild.children].map(tag), caption: viewer.firstElementChild.textContent } : null;
  })()`, 'the viewer of the single');
  assert.deepEqual(single, { header: ['span.viewer-caption', 'button.close'], caption: 'Lone diagram of the flow✕' });
  await evaluate(`document.querySelector('#viewer button.close').click()`);
  await until(`!document.getElementById('viewer').open`, 'the viewer to close');
  await evaluate(`(() => { ${helpers}
    [...rowOf('Before clip', 'After clip').querySelectorAll('button.link')][0].click();
  })()`);
  const video = await until(`(() => { ${shapes}
    const viewer = document.getElementById('viewer');
    const media = viewer.querySelector('.viewer-media');
    return viewer.open ? { media: [...media.children].map(tag), controls: attr(media.firstElementChild, 'controls'), local: attr(media.firstElementChild, 'src').includes('id=p-vb'), header: viewer.firstElementChild.textContent } : null;
  })()`, 'the viewer of the video');
  assert.deepEqual(video, { media: ['video'], controls: '', local: true, header: 'Before clipShow after✕' });
  await evaluate(`[...document.querySelectorAll('#viewer header button')].find(button => button.textContent === 'Show after').click()`);
  const swapped = await until(`(() => {
    const viewer = document.getElementById('viewer');
    const media = viewer.querySelector('.viewer-media');
    return viewer.open && media.firstElementChild?.getAttribute('src').includes('id=p-va') ? viewer.firstElementChild.textContent : null;
  })()`, 'the swap to the after clip');
  assert.equal(swapped, 'After clipShow before✕');
  await noErrors();
});

const startPlaying = async expression => {
  await until(`(() => { ${helpers} const video = ${expression}; return video && video.readyState >= 1 ? true : null; })()`, 'a loaded video');
  const paused = await evaluate(`(async () => { ${helpers}
    const video = ${expression};
    window.__video = video;
    video.muted = true;
    video.loop = true;
    await video.play();
    return video.paused;
  })()`);
  assert.equal(paused, false, 'the video is playing before the step under test');
};

for (const [route, close] of [
  ['the close button', () => evaluate(`document.querySelector('#viewer button.close').click()`)],
  ['Escape', () => key('Escape', 'Escape', 27)],
  ['a backdrop click', () => evaluate(`document.getElementById('viewer').click()`)],
]) {
  test('closing the viewer by ' + route + ' stops its video', { skip }, async () => {
    await openStory('PAIRS-1');
    await evaluate(`(() => { ${helpers} rowOf('Before clip', 'After clip').querySelector('button.link').click(); })()`);
    await startPlaying(`document.querySelector('#viewer[open] video')`);
    await close();
    await until(`!document.getElementById('viewer').open`, 'the viewer to close');
    await until(`window.__video.paused`, 'the viewer video to pause after closing by ' + route, 3000);
    await noErrors();
  });
}

test('enlarging a playing video pauses the one in the detail window', { skip }, async () => {
  await openStory('PAIRS-1');
  await startPlaying(`rowOf('Before clip', 'After clip').querySelector('video')`);
  await evaluate(`window.__video.nextElementSibling.click()`);
  await until(`document.getElementById('viewer').open`, 'the viewer');
  await until(`window.__video.paused`, 'the detail window video to pause behind the viewer', 3000);
  await noErrors();
});

test('a capture the viewer cannot load is replaced by the unavailable message with its file name', { skip }, async () => {
  await openStory('VIEW-1');
  await until(`(() => { ${helpers}
    const image = evidence().querySelector('img');
    const video = evidence().querySelector('video');
    return image?.complete && image.naturalWidth > 0 && video?.readyState >= 1 && evidence().querySelector('.text-pane pre') ? true : null;
  })()`, 'the loaded captures');
  writeFileSync(file('view-solo.png'), png(80, 60, [1, 2, 3]));
  writeFileSync(file('view-solo.webm'), Buffer.concat([readFileSync(file('view-solo.webm')), Buffer.from('changed')]));
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  try {
    await evaluate(`(() => { ${helpers} evidence().querySelector('button.thumb').click(); })()`);
    const image = await until(`(() => {
      const media = document.querySelector('#viewer .viewer-media');
      return document.getElementById('viewer').open && media.querySelector('p.unavailable button') ? { kids: [...media.children].map(node => node.tagName.toLowerCase() + '.' + node.className), text: media.textContent } : null;
    })()`, 'the unavailable image');
    assert.deepEqual(image, { kids: ['p.unavailable'], text: 'This file changed after it was registered. view-solo.png Show the current file' });
    await evaluate(`document.querySelector('#viewer p.unavailable button').click()`);
    const shown = await until(`(() => {
      const image = document.querySelector('#viewer .current-file img');
      return image?.complete && image.naturalWidth > 0 ? { width: image.naturalWidth, text: image.parentElement.textContent } : null;
    })()`, 'the current file');
    assert.deepEqual(shown, { width: 80, text: 'Current file, not the one registered.' });
    await evaluate(`document.querySelector('#viewer button.close').click()`);
    await until(`!document.getElementById('viewer').open`, 'the viewer to close');
    await evaluate(`(() => { ${helpers} evidence().querySelector('video').nextElementSibling.click(); })()`);
    const video = await until(`(() => {
      const media = document.querySelector('#viewer .viewer-media');
      return document.getElementById('viewer').open && media.querySelector('p.unavailable button') ? { kids: [...media.children].map(node => node.tagName.toLowerCase() + '.' + node.className), text: media.textContent } : null;
    })()`, 'the unavailable video');
    assert.deepEqual(video, { kids: ['p.unavailable'], text: 'This file changed after it was registered. view-solo.webm Show the current file' });
  } finally {
    await send('Network.setCacheDisabled', { cacheDisabled: false });
  }
});

test('captures that load request only what they show: no image or video is also fetched as text', { skip }, async () => {
  await openStory('PAIRS-1');
  await until(`(() => { ${helpers}
    const images = [...evidence().querySelectorAll('img')];
    for (const image of images) image.scrollIntoView({ block: 'center' });
    return evidence().querySelectorAll('.text-pane .lines').length === 2 && images.every(image => image.complete && image.naturalWidth > 0) ? true : null;
  })()`, 'the panes and images');
  await sleep(1200);
  const counts = await evaluate(`(() => {
    const names = performance.getEntriesByType('resource').map(entry => entry.name);
    const count = id => names.filter(name => name.includes('id=' + id)).length;
    return { image: [count('p-b1'), count('p-a1'), count('p-flow')], video: [count('p-vb'), count('p-va')], text: [count('p-tb'), count('p-ta')], documents: [count('p-pack'), count('p-sum')] };
  })()`);
  assert.deepEqual(counts.text, [1, 1]);
  assert.deepEqual(counts.documents, [0, 0]);
  assert.ok(counts.image.every(count => count === 1), JSON.stringify(counts.image));
  await noErrors();
});

test('the comparison card holds View before and after and Details side by side, and only View scrolls the evidence into view', { skip }, async t => {
  await openInbox();
  await send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 600, deviceScaleFactor: 1, mobile: false });
  t.after(() => send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false }));
  await until(`document.querySelector('.decision[data-story="CMP-2"]')`, 'the CMP-2 card');
  const buttons = await evaluate(`(() => {
    const header = document.querySelector('.decision[data-story="CMP-2"] header');
    const holder = header.lastElementChild;
    return { header: [...header.children].map(node => node.tagName.toLowerCase()), buttons: [...holder.children].map(node => node.tagName + ':' + node.className + ':' + node.getAttribute('type') + ':' + node.textContent) };
  })()`);
  assert.deepEqual(buttons, { header: ['small', 'span'], buttons: ['BUTTON:link:button:View before and after', 'BUTTON:link:button:Details'] });
  const gap = await evaluate(`(() => {
    const [view, details] = [...document.querySelector('.decision[data-story="CMP-2"] header span').children].map(button => button.getBoundingClientRect());
    return details.left - view.right;
  })()`);
  assert.ok(gap >= 4, 'View before and after and Details do not touch: the horizontal gap is ' + gap + 'px');
  const plain = await evaluate(`(() => {
    const card = document.querySelector('.decision[data-story="CMP-3"] header');
    return [...card.lastElementChild.children].map(node => node.textContent);
  })()`);
  assert.deepEqual(plain, ['Details']);
  await evaluate(`[...document.querySelector('.decision[data-story="CMP-2"] header span').children].find(button => button.textContent === 'Details').click()`);
  const opened = await until(`(() => {
    const detail = document.querySelector('#detail[open]');
    const evidence = document.getElementById('evidence');
    return detail && evidence ? { title: detail.querySelector('h2')?.textContent, top: evidence.getBoundingClientRect().top, scroll: document.getElementById('detail-body').scrollTop } : null;
  })()`, 'the detail window from Details');
  assert.equal(opened.title, 'Comparison with an image');
  assert.equal(opened.scroll, 0, 'Details leaves the window at its top: ' + JSON.stringify(opened));
  await evaluate(`document.getElementById('detail').close()`);
  await evaluate(`[...document.querySelector('.decision[data-story="CMP-2"] header span').children].find(button => button.textContent === 'View before and after').click()`);
  const scrolled = await until(`(() => {
    const evidence = document.querySelector('#detail[open] #evidence');
    if (!evidence) return null;
    const top = evidence.getBoundingClientRect().top;
    return top >= 0 && top < innerHeight && top < ${opened.top} ? top : null;
  })()`, 'View to scroll the evidence up');
  assert.ok(opened.top > 600, 'Details leaves the evidence below the window: ' + JSON.stringify(opened));
  assert.ok(scrolled < opened.top, 'View scrolls the evidence up from ' + opened.top + ' to ' + scrolled);
  await noErrors();
});

test('a comparison card shows the button for a pair alone, for a sided single among unsided ones, and not for an unsided capture or a missing capture list', { skip }, async () => {
  await openInbox();
  await until(`document.querySelector('.decision[data-story="CMP-5"]') && document.querySelector('.decision[data-story="NONE-2"]')`, 'the cards');
  assert.equal((await evaluate(cardButton('CMP-5'))).present, true, 'a pair alone');
  assert.equal((await evaluate(cardButton('CMP-6'))).present, true, 'a sided single beside an unsided one');
  assert.equal((await evaluate(cardButton('NONE-2'))).present, false, 'no capture list at all');
  await noErrors();
});

test('a story with no capture list opens its detail window', { skip }, async () => {
  await openStory('NONE-1');
  assert.equal(await evaluate(`Boolean(document.querySelector('#detail[open] h2')) && document.querySelector('#detail[open] h2').textContent`), 'No captures at all');
  await noErrors();
});

const rewriteArtifacts = async (story, list) => {
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(dbFile);
  const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get(story).state);
  state.artifacts = list;
  raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), story);
  raw.close();
};

test('the inbox cards are not redrawn when a story outside the comparison phase loses a capture, and are when a comparison story does', { skip }, async () => {
  await showView('track');
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
  await until(`document.querySelector('.decision[data-story="REV-1"]') && document.querySelector('.decision[data-story="CMP-5"]')`, 'the cards');
  const context = id => evaluate(`document.querySelector('.decision[data-story="${id}"] .decision-context')?.textContent ?? ''`);
  assert.match(await context('CMP-2'), /1 attachment/);
  assert.doesNotMatch(await context('CMP-3'), /attachment/);
  await evaluate(`(() => {
    for (const card of document.querySelectorAll('.decision')) card.dataset.keep = 'yes';
    for (const row of document.querySelectorAll('article.track')) row.dataset.keep = 'yes';
  })()`);
  const saved = artifacts['REV-1'];
  await rewriteArtifacts('REV-1', []);
  await until(`(() => {
    const rows = [...document.querySelectorAll('article.track')].filter(row => row.querySelector('.id')?.textContent === 'REV-1');
    return rows.length > 0 && rows.every(row => row.dataset.keep !== 'yes') ? true : null;
  })()`, 'the board to redraw REV-1', 20000);
  const kept = await evaluate(`[...document.querySelectorAll('.decision')].map(card => card.dataset.story + ':' + (card.dataset.keep ?? 'redrawn'))`);
  assert.ok(kept.includes('REV-1:yes'), 'the review card stays: ' + kept);
  assert.ok(kept.every(entry => entry.endsWith(':yes')), 'no card is redrawn: ' + kept);
  await rewriteArtifacts('REV-1', saved);
  await evaluate(`for (const card of document.querySelectorAll('.decision')) card.dataset.keep = 'yes'`);
  await evaluate(`window.__stale = [...document.querySelector('.decision[data-story="CMP-5"]').querySelectorAll('button')].find(button => button.textContent === 'View before and after')`);
  await rewriteArtifacts('CMP-5', []);
  await until(`(${cardButton('CMP-5')})?.present === false ? true : null`, 'the button to disappear without a reload', 20000);
  const redrawn = await evaluate(`document.querySelector('.decision[data-story="CMP-5"]').dataset.keep ?? 'redrawn'`);
  assert.equal(redrawn, 'redrawn');
  await evaluate(`window.__stale.click()`);
  await until(`document.querySelector('#detail[open] h2')?.textContent === 'Comparison with a pair only'`, 'the detail window from the stale button');
  assert.equal(await evaluate(`Boolean(document.getElementById('evidence'))`), false, 'no captures are left to show');
  await sleep(100);
  await noErrors();
  await evaluate(`document.getElementById('detail').close()`);
  await rewriteArtifacts('CMP-5', artifacts['CMP-5']);
  await until(`(${cardButton('CMP-5')})?.present === true ? true : null`, 'the button to come back without a reload', 20000);
  await noErrors();
});

test('a text is requested once per story and capture, even when another story has an id that runs into the same letters', { skip }, async () => {
  await showView('track');
  const text = async id => {
    await evaluate(`[...document.querySelectorAll('article.track')].find(each => each.querySelector('.id')?.textContent === '${id}').click()`);
    await evaluate(`document.querySelector('#detail .stage').click()`);
    await until(`Boolean(document.querySelector('#detail[open] #evidence .text-pane pre'))`, 'the text of ' + id);
    const shown = await evaluate(`document.querySelector('#detail[open] #evidence .text-pane pre').textContent`);
    await evaluate(`document.getElementById('detail').close()`);
    return shown;
  };
  assert.equal(await text('COL-1'), 'collision one\n');
  assert.equal(await text('COL-12'), 'collision two\n');
  await noErrors();
});
