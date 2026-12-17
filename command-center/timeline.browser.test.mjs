import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the timeline browser test did not run.';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

function decodePng(buffer) {
  let offset = 8;
  let width = 0;
  let channels = 4;
  let height = 0;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    if (type === 'IHDR') { channels = buffer[offset + 17] === 6 ? 4 : 3; width = buffer.readUInt32BE(offset + 8); height = buffer.readUInt32BE(offset + 12); }
    if (type === 'IDAT') data.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const bpp = channels;
  const stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const left = i >= bpp ? pixels[y * stride + i - bpp] : 0;
      const up = y ? pixels[(y - 1) * stride + i] : 0;
      const upLeft = y && i >= bpp ? pixels[(y - 1) * stride + i - bpp] : 0;
      const predictor = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, upLeft) : 0;
      pixels[y * stride + i] = (x + predictor) & 255;
    }
  }
  return { width, height, at: (x, y) => [...pixels.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)].join(',') };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

let root;
let browser;
let socket;
let center;
let seeder;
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

async function until(expression, what) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await evaluate(expression).catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + what);
}

async function open(url) {
  await send('Page.navigate', { url });
}

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'qfmt-browser-'));
  const home = join(root, 'home');
  process.env.AI_SDLC_HOME = home;
  const dbPath = join(root, 'console.sqlite');
  const { openStore } = await import('../mission-console/store.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const store = openStore(dbPath);
  const create = (story, title) => store.record({ story, key: randomUUID(), type: 'create', title, detail: title, branch: 'story/' + story.toLowerCase(), worktree: join(root, story), harness: 'Seed Harness', repo: 'example/web-app' });
  create('WEB-7', 'Paginate the orders table');
  create('STEPS-49', 'A story that went back and forth');
  create('ARCH-49', 'Shipped');
  create('GAPS-60', 'A story with many short gaps');
  store.close();
  const raw = new DatabaseSync(dbPath);
  const hour = 3600000;
  const base = Date.now() - 6 * hour;
  const w1 = { id: 'w1', role: 'planner', session: 's1' };
  const history = {
    'WEB-7': [[0, 'create', 'scout'], [5, 'assign-worker', 'scout', w1], [15, 'release-worker', 'scout', w1], [20, 'handoff', 'planning'], [30, 'question', 'planning'], [100, 'answer', 'planning'],
      [110, 'plan', 'approval'], [150, 'approve', 'testing'], [160, 'jarvis-turn-started', 'testing'], [165, 'jarvis-turn-ended', 'testing']],
    'STEPS-49': [[0, 'create', 'scout'], ...Array.from({ length: 48 }, (_, index) => [3 * (index + 1), 'handoff', index % 2 ? 'building' : 'planning'])],
  };
  history['GAPS-60'] = [[0, 'create', 'scout'], [1, 'handoff', 'building'], ...Array.from({ length: 60 }, (_, index) => [[2 + 2 * index, 'assign-worker', 'building', { id: 'g' + index, role: 'builder', session: 's' + index }], [3 + 2 * index, 'release-worker', 'building', { id: 'g' + index, role: 'builder', session: 's' + index }]]).flat()];
  history['ARCH-49'] = history['STEPS-49'].map((row, index, all) => index === all.length - 1 ? [row[0], row[1], 'closed'] : row);
  for (const [story, rows] of Object.entries(history)) {
    const at = minutes => new Date(base + minutes * 60000).toISOString();
    rows.forEach(([minutes, type, phase, worker], index) => {
      const event = { at: at(minutes), type, phase, revision: index + 1, detail: type, ...(worker ? { worker } : {}) };
      if (index === 0) raw.prepare('UPDATE events SET event = ? WHERE story = ?').run(JSON.stringify(event), story);
      else raw.prepare('INSERT INTO events (key, story, request, event, pending) VALUES (?, ?, ?, ?, 0)').run(randomUUID(), story, '{}', JSON.stringify(event));
    });
    const state = JSON.parse(raw.prepare('SELECT state FROM stories WHERE id = ?').get(story).state);
    Object.assign(state, { createdAt: at(0), updatedAt: at(rows.at(-1)[0]), phase: rows.at(-1)[2], revision: rows.length });
    raw.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), story);
  }
  raw.close();
  seeder = openStore;
  dbFile = dbPath;

  const { start } = await import('./serve.mjs');
  center = await start({ port: await freePort(), dbPath, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 3200, deviceScaleFactor: 1, mobile: false });
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  await center?.close();
  await removeRoot(root, leftovers);
});

const key = async (name, code, windowsVirtualKeyCode) => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode });
};

const showTrack = async () => {
  await open(center.url);
  await until(`(() => {
    if (document.querySelectorAll('article.track').length >= 2) return true;
    document.querySelector('.views button[data-view="track"]')?.click();
    return false;
  })()`, 'the Track rows');
};

const rowScript = id => `[...document.querySelectorAll('article.track')].find(row => row.querySelector('.id')?.textContent === '${id}')`;
const barScript = id => `(${rowScript(id)}.querySelector('[role="group"]') ?? (() => { throw new Error('no bar (role=group) in the Track row of ${id}'); })())`;

test('a Track row shows the bar and the totals line, with the share', { skip }, async () => {
  await showTrack();
  const result = await evaluate(`(() => {
    const row = ${rowScript('WEB-7')};
    const group = row.querySelector('[role="group"]');
    return { name: group?.getAttribute('aria-label'), totals: row.querySelector('.time-totals')?.textContent, segments: group ? group.querySelectorAll('[role="img"]').length : 0, text: row.textContent };
  })()`);
  assert.match(result.name ?? '', /^Where the time went/);
  assert.match(result.totals ?? '', /^\d+h \d+m total · .* waiting on you \(\d+%\)$/);
  assert.equal(result.segments, 4);
  assert.doesNotMatch(result.text, /Running/);
});

test('the three kinds differ by their computed fill: solid, striped and outlined', { skip }, async () => {
  await showTrack();
  const fills = await evaluate(`(() => {
    const group = ${barScript('WEB-7')};
    const read = kind => {
      const node = group.querySelector('[data-kind="' + kind + '"]');
      if (!node) return null;
      const style = getComputedStyle(node);
      return { background: style.backgroundColor, image: style.backgroundImage, border: style.borderTopWidth + ' ' + style.borderTopStyle, outline: style.outlineWidth + ' ' + style.outlineStyle };
    };
    return { working: read('working'), waiting: read('waiting'), idle: read('idle') };
  })()`);
  for (const kind of ['working', 'waiting', 'idle']) assert.ok(fills[kind], 'a part of kind ' + kind);
  assert.notEqual(fills.working.background, 'rgba(0, 0, 0, 0)', 'agents working is solid');
  assert.equal(fills.working.image, 'none', 'agents working has no stripes');
  assert.match(fills.waiting.image, /gradient/, 'waiting on you is striped');
  assert.equal(fills.idle.background, 'rgba(0, 0, 0, 0)', 'idle has no fill');
  assert.equal(fills.idle.image, 'none');
  assert.ok(/^[1-9]/.test(fills.idle.border) || /^[1-9]/.test(fills.idle.outline), 'idle is outlined: ' + JSON.stringify(fills.idle));
  assert.notDeepEqual(fills.working, fills.waiting);
  assert.notDeepEqual(fills.working, fills.idle);
  assert.notDeepEqual(fills.waiting, fills.idle);
});

test('many short idle gaps do not take more room than their length: part widths follow their lengths', { skip }, async () => {
  await showTrack();
  const widths = await evaluate(`(() => {
    const segments = [...${barScript('GAPS-60')}.querySelectorAll('[role="img"]')];
    const segment = segments.sort((a, b) => b.querySelectorAll('[data-kind]').length - a.querySelectorAll('[data-kind]').length)[0];
    const parts = [...segment.querySelectorAll('[data-kind]')].slice(0, -1);
    return { count: parts.length, working: parts.filter(part => part.dataset.kind === 'working').map(part => part.getBoundingClientRect().width), idle: parts.filter(part => part.dataset.kind === 'idle').map(part => part.getBoundingClientRect().width) };
  })()`);
  assert.ok(widths.count >= 100, 'parts in the busiest segment: ' + widths.count);
  const mean = list => list.reduce((sum, width) => sum + width, 0) / list.length;
  assert.ok(Math.abs(mean(widths.idle) - mean(widths.working)) < 0.5, 'equal lengths, equal widths: idle ' + mean(widths.idle) + ', working ' + mean(widths.working));
});

test('a short idle part between working parts paints a hollow pixel at mid-height, not the working colour', { skip }, async () => {
  await showTrack();
  const found = await evaluate(`(() => {
    const segments = [...${barScript('GAPS-60')}.querySelectorAll('[role="img"]')];
    const segment = segments.sort((a, b) => b.querySelectorAll('[data-kind]').length - a.querySelectorAll('[data-kind]').length)[0];
    const parts = [...segment.querySelectorAll('[data-kind]')];
    const box = node => { const r = node.getBoundingClientRect(); return { left: r.left + scrollX, right: r.right + scrollX, top: r.top + scrollY, height: r.height }; };
    const idle = [];
    parts.forEach((part, index) => {
      if (part.dataset.kind !== 'idle' || !parts[index - 1] || !parts[index + 1]) return;
      if (parts[index - 1].dataset.kind !== 'working' || parts[index + 1].dataset.kind !== 'working') return;
      idle.push({ idle: box(part), before: box(parts[index - 1]) });
    });
    return idle;
  })()`);
  assert.ok(found.length >= 20, 'idle parts between working parts: ' + found.length);
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  const image = decodePng(Buffer.from(shot.data, 'base64'));
  let checked = 0;
  const solid = [];
  for (const { idle, before } of found) {
    const first = Math.ceil(idle.left - 0.01);
    const last = Math.floor(idle.right + 0.01) - 1;
    if (last < first) continue;
    const y = Math.round(idle.top + idle.height / 2);
    const working = image.at(Math.floor(before.left + (before.right - before.left) / 2), y);
    checked++;
    const hollow = Array.from({ length: last - first + 1 }, (_, index) => image.at(first + index, y)).some(pixel => pixel !== working);
    if (!hollow) solid.push(Math.round((idle.right - idle.left) * 100) / 100);
  }
  assert.ok(checked >= 20, 'idle parts with a whole pixel column: ' + checked);
  assert.deepEqual(solid, [], 'idle parts of these widths paint solid like working, of ' + checked);
});

test('a story with 49 steps has every segment at least 4 pixels wide, on Track and in the detail window', { skip }, async () => {
  await showTrack();
  const track = await evaluate(`[...${barScript('STEPS-49')}.querySelectorAll('[role="img"]')].map(node => node.getBoundingClientRect().width)`);
  assert.equal(track.length, 49);
  assert.ok(track.every(width => width >= 3.99), 'narrowest on Track: ' + Math.min(...track));
  await evaluate(`${rowScript('STEPS-49')}.click()`);
  await until(`document.querySelector('#detail-body [role="group"]')`, 'the detail bar');
  const detail = await evaluate(`[...document.querySelectorAll('#detail-body [role="group"] [role="img"]')].map(node => node.getBoundingClientRect().width)`);
  assert.equal(detail.length, 49);
  assert.ok(detail.every(width => width >= 3.99), 'narrowest in the detail window: ' + Math.min(...detail));
  await evaluate(`document.querySelector('#detail').close()`);
});

test('each bar is one Tab stop, the arrow keys, Home and End move between segments, and Enter opens the story', { skip }, async () => {
  await showTrack();
  const stops = await evaluate(`[...${barScript('WEB-7')}.querySelectorAll('[role="img"]')].filter(node => node.tabIndex === 0).length`);
  assert.equal(stops, 1);
  const active = () => evaluate(`[...${barScript('WEB-7')}.querySelectorAll('[role="img"]')].indexOf(document.activeElement)`);
  await evaluate(`${barScript('WEB-7')}.querySelector('[role="img"][tabindex="0"]').focus()`);
  assert.equal(await active(), 0);
  await key('ArrowRight', 'ArrowRight', 39);
  assert.equal(await active(), 1);
  await key('End', 'End', 35);
  assert.equal(await active(), 3);
  await key('ArrowRight', 'ArrowRight', 39);
  assert.equal(await active(), 3);
  await key('ArrowLeft', 'ArrowLeft', 37);
  assert.equal(await active(), 2);
  await key('Home', 'Home', 36);
  assert.equal(await active(), 0);
  await key('Enter', 'Enter', 13);
  await until(`document.querySelector('#detail-body')?.textContent.includes('Paginate the orders table')`, 'the detail window');
  await evaluate(`document.querySelector('#detail').close()`);
});

test('keyboard focus stays on the same segment when a frame redraws the row', { skip }, async () => {
  await showTrack();
  await evaluate(`(() => { const node = ${barScript('WEB-7')}.querySelectorAll('[role="img"]')[2]; node.focus(); window.__old = node; })()`);
  const store = seeder(dbFile);
  try {
    store.record({ story: 'WEB-7', key: randomUUID(), revision: store.handover('WEB-7').story.revision, type: 'activity', detail: 'A frame arrives while the segment is focused.' });
  } finally {
    store.close();
  }
  await until(`window.__old && !window.__old.isConnected`, 'the row to be redrawn');
  const index = await evaluate(`[...${barScript('WEB-7')}.querySelectorAll('[role="img"]')].indexOf(document.activeElement)`);
  assert.equal(index, 2, 'focus returns to the same segment');
});

const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

const recordFrame = async (detail, extra = {}) => {
  const store = seeder(dbFile);
  try {
    store.record({ story: 'WEB-7', key: randomUUID(), revision: store.handover('WEB-7').story.revision, type: 'activity', detail, ...extra });
  } finally {
    store.close();
  }
};

test('a redraw while a segment is focused does not scroll the Track board', { skip }, async () => {
  await resize(1680, 300);
  try {
    await showTrack();
    await evaluate(`(() => { const node = ${barScript('WEB-7')}.querySelectorAll('[role="img"]')[2]; node.focus(); window.__old = node; const board = document.querySelector('#board'); board.scrollTop = board.scrollHeight; window.__top = board.scrollTop; })()`);
    const top = await evaluate('window.__top');
    assert.ok(top > 0, 'the board scrolls');
    await recordFrame('A frame arrives while the segment is focused and the board is scrolled.');
    await until(`window.__old && !window.__old.isConnected`, 'the row to be redrawn');
    assert.equal(await evaluate(`document.querySelector('#board').scrollTop`), top, 'the board stays where it was scrolled');
  } finally {
    await resize(1680, 3200);
  }
});

test('a redraw while a detail-window segment is focused does not scroll the detail window', { skip }, async () => {
  await resize(1680, 400);
  try {
    await showTrack();
    await evaluate(`${rowScript('WEB-7')}.click()`);
    await until(`document.querySelector('#detail-body [role="group"]')`, 'the detail bar');
    const scroller = `(() => { let node = document.querySelector('#detail-body'); while (node && node.scrollHeight <= node.clientHeight) node = node.parentElement; return node; })()`;
    await evaluate(`(() => { const node = document.querySelectorAll('#detail-body [role="group"] [role="img"]')[2]; node.focus(); window.__old = node; const box = ${scroller}; box.scrollTop = box.scrollHeight; window.__top = box.scrollTop; })()`);
    const top = await evaluate('window.__top');
    assert.ok(top > 0, 'the detail window scrolls');
    await recordFrame('A worker starts while the detail segment is focused.', { type: 'assign-worker', session: 'detail-worker' });
    await until(`window.__old && !window.__old.isConnected`, 'the detail bar to be redrawn');
    assert.equal(await evaluate(`${scroller}.scrollTop`), top, 'the detail window stays where it was scrolled');
    await evaluate(`document.querySelector('#detail').close()`);
  } finally {
    await resize(1680, 3200);
  }
});

test('a 49-step bar on Archive is clear of the PR and Clear buttons at 375 pixels', { skip }, async () => {
  await resize(375, 3200);
  try {
    await open(center.url);
    await until(`(() => {
      if (document.querySelector('.archive-row')) return true;
      document.querySelector('.views button[data-view="archive"]')?.click();
      return false;
    })()`, 'the Archive rows');
    const result = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.archive-row')].find(each => each.querySelector('.id')?.textContent === 'ARCH-49');
      const segments = [...row.querySelectorAll('.tl-seg')].map(node => node.getBoundingClientRect());
      const aside = row.querySelector('.aside').getBoundingClientRect();
      const info = row.querySelector('.archive-info').getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      const style = getComputedStyle(row);
      const buttons = [...row.querySelectorAll('.aside button')].map(node => node.getBoundingClientRect());
      const contentLeft = rowBox.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const contentRight = rowBox.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      return { contentLeft, contentRight, infoLeft: info.left, buttonsRight: Math.max(...buttons.map(box => box.right)), count: segments.length, right: Math.max(...segments.map(box => box.right)), infoRight: info.right, bottom: Math.max(...segments.map(box => box.bottom)), asideTop: aside.top, overlap: segments.filter(box => box.right > aside.left && box.left < aside.right && box.bottom > aside.top && box.top < aside.bottom).length };
    })()`);
    assert.equal(result.count, 49);
    assert.ok(Math.abs(result.infoLeft - result.contentLeft) <= 0.5 && Math.abs(result.infoRight - result.contentRight) <= 0.5, 'the info column fills the row: ' + JSON.stringify(result));
    assert.ok(Math.abs(result.buttonsRight - result.contentRight) <= 0.5, 'the buttons end at the right edge: ' + JSON.stringify(result));
    assert.equal(result.overlap, 0, 'no segment lies under the PR and Clear buttons');
    assert.ok(result.right <= result.infoRight + 0.5, 'the bar stays inside its column: ' + JSON.stringify(result));
    assert.ok(result.asideTop >= result.bottom, 'the buttons sit below the bar: ' + JSON.stringify(result));
  } finally {
    await resize(1680, 3200);
  }
});

test('Alt, Ctrl, Meta and Shift with arrows, Home and End are left to the browser', { skip }, async () => {
  await showTrack();
  const outcome = await evaluate(`(() => {
    const nodes = [...${barScript('WEB-7')}.querySelectorAll('[role="img"]')];
    nodes[0].focus();
    const result = {};
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      for (const name of ['ArrowRight', 'End']) {
        const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, [modifier]: true });
        nodes[0].dispatchEvent(event);
        result[modifier + name] = { prevented: event.defaultPrevented, stayed: document.activeElement === nodes[0] };
      }
    }
    return result;
  })()`);
  for (const [name, each] of Object.entries(outcome)) assert.deepEqual(each, { prevented: false, stayed: true }, name);
});
