import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lanes, phases, roles } from '../mission-console/roles.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');

const loose = new Proxy(function () {}, {
  get: (target, key) => key === Symbol.iterator ? [][Symbol.iterator].bind([]) : key === Symbol.toPrimitive ? () => '' : loose,
  apply: () => loose,
  set: () => true,
});

class Node {
  constructor() {
    Object.assign(this, { children: [], className: '', style: {}, value: '', hidden: true, textContent: '' });
    return new Proxy(this, { get: (target, key) => key in target ? target[key] : typeof key === 'symbol' ? undefined : loose });
  }
}

const ids = new Map();
const sources = [];
const intervals = [];
const meta = { roles, phases, columns: lanes(phases, 2), codeNotice: 'First line.\n\nSecond line.', profileProblem: 'Bad profile.' };
let metaReads = 0;
let now = Date.now();
Date.now = () => now;
const reply = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const node = id => ids.get(id) ?? ids.set(id, new Node()).get(id);

Object.assign(globalThis, {
  document: {
    body: new Node(),
    createElement: () => new Node(),
    createElementNS: () => new Node(),
    getElementById: node,
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  fetch: async url => {
    if (String(url) !== '/api/meta') return reply({});
    metaReads++;
    return reply({ ...meta });
  },
  EventSource: class { constructor() { this.listeners = {}; sources.push(this); } addEventListener(type, listener) { this.listeners[type] = listener; } close() {} },
  setInterval: callback => intervals.push(callback),
  CSS: { escape: value => value },
  window: globalThis,
});
await import('./ui/app.js');

const flush = () => new Promise(resolve => setImmediate(resolve));
const emit = async (type, data = {}) => {
  sources.at(-1).listeners[type]({ data: JSON.stringify(data) });
  await flush();
};
const shown = id => [node(id).textContent, node(id).hidden];

test('the first load shows the code notice beside the profile problem', () => {
  assert.deepEqual(shown('code-notice'), ['First line.\n\nSecond line.', false]);
  assert.deepEqual(shown('profile-problem'), ['Bad profile.', false]);
});

test('a stories frame updates the code notice, and hides it when meta has none', async () => {
  meta.codeNotice = 'Changed.';
  await emit('stories', { stories: [] });
  assert.deepEqual(shown('code-notice'), ['Changed.', false]);
  delete meta.codeNotice;
  await emit('stories', { stories: [] });
  assert.deepEqual(shown('code-notice'), ['', true]);
});

test('on an idle board a beat reads meta again once the last read is 30 seconds old', async () => {
  await emit('stories', { stories: [] });
  const reads = metaReads;
  meta.codeNotice = 'Found while idle.';
  now += 29000;
  await emit('beat');
  assert.equal(metaReads, reads, 'a read under 30 seconds old is kept');
  now += 1001;
  await emit('beat');
  assert.equal(metaReads, reads + 1);
  assert.deepEqual(shown('code-notice'), ['Found while idle.', false]);
  await emit('beat');
  assert.equal(metaReads, reads + 1, 'the next beat waits another 30 seconds');
});

test('beats alone keep the page marked live', async () => {
  await emit('stories', { stories: [] });
  now += 6000;
  await emit('beat');
  for (const tick of intervals) tick();
  assert.equal(node('live-label').textContent, 'LIVE');
});

test('the page has the code notice under the header, after the profile problem, as a hidden status', () => {
  const html = read('./ui/index.html');
  assert.match(html, /id="profile-problem"[^>]*><\/div>\s*<div class="profile-problem" id="code-notice" role="status" hidden><\/div>/);
});

test('the banner style keeps the two lines of the notice apart', () => {
  assert.match(read('./ui/app.css'), /^\.profile-problem \{[^}]*white-space:\s*pre-line/m);
});
