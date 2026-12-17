import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanes, phases, roles } from '../mission-console/roles.mjs';
import { readFileSync } from 'node:fs';

const loose = new Proxy(function () {}, {
  get: (target, key) => key === Symbol.iterator ? [][Symbol.iterator].bind([]) : key === Symbol.toPrimitive ? () => '' : loose,
  apply: () => loose,
  set: () => true,
});

class Node {
  constructor(tag) {
    Object.assign(this, { tag: String(tag).toLowerCase(), attributes: {}, children: [], className: '', style: {}, listeners: {} });
    this.classList = {
      contains: name => this.classes().includes(name),
      toggle: (name, on = !this.classes().includes(name)) => { this.className = [...this.classes().filter(each => each !== name), ...(on ? [name] : [])].join(' '); return on; },
      add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
      remove: (...names) => names.forEach(name => this.classList.toggle(name, false)),
    };
    return new Proxy(this, { get: (target, key) => key in target ? target[key] : typeof key === 'symbol' ? undefined : loose });
  }
  classes() { return this.className.split(/\s+/).filter(Boolean); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes.flat(); }
  get dataset() { return Object.fromEntries(Object.entries(this.attributes).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5), value])); }
  matches(selector) { const [, tag, name] = selector.match(/^([a-z0-9]*)(?:\.([\w-]+))?$/) ?? []; return (!tag || this.tag === tag) && (!name || this.classes().includes(name)); }
  querySelectorAll(selector) { return this.children.filter(child => child instanceof Object).flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  get textContent() { return this.children.map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : child.textContent).join(''); }
  set textContent(value) { this.children = [String(value)]; }
}

const ids = new Map();
const sources = [];
const viewButtons = ['lanes', 'agents', 'track', 'archive'].map(name => { const button = new Node('button'); button.setAttribute('data-view', name); return button; });
const meta = { roles, phases, columns: lanes(phases, 2) };
Object.assign(globalThis, {
  document: {
    body: new Node('body'),
    createElement: tag => new Node(tag),
    createElementNS: (space, tag) => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node('div')).get(id),
    querySelectorAll: selector => selector === '.views button' ? viewButtons : [],
    querySelector: () => null,
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  fetch: async () => ({ ok: true, json: async () => meta }),
  EventSource: class { constructor() { this.listeners = {}; sources.push(this); } addEventListener(type, listener) { this.listeners[type] = listener; } close() {} },
  setInterval: () => 0,
  window: globalThis,
});
await import('./ui/app.js');

const now = () => new Date().toISOString();
const base = { title: 'A story', branch: 'story/x', worktree: 'C:/w/x', harness: 'Claude Code', questions: [], artifacts: [], files: [], createdAt: now(), updatedAt: now() };
const HEAD = 'c'.repeat(40);
const lessonPr = (number, status, extra = {}) => ({
  url: 'https://github.com/acme/widgets/pull/' + number, worktree: 'C:/w/x', branch: 'story/x', at: now(),
  observation: { head: HEAD, status, failedCount: status === 'failed' ? 1 : 0, failures: status === 'failed' ? ['Tests'] : [], at: now(), ...extra },
});
const waiting = {
  ...base, id: 'LES-1', repo: 'acme/widgets', phase: 'lessons', pr: 'https://github.com/acme/widgets/pull/10',
  retro: { startedAt: now(), mergedAt: now(), detail: 'Lessons are in five PRs.', lessonPrs: [
    lessonPr(20, 'failed'), lessonPr(21, 'merged'), lessonPr(22, 'closed'), lessonPr(23, 'passed', { merge: 'conflicting' }), lessonPr(24, 'passed'),
  ] },
};
const retro = {
  ...base, id: 'RET-1', repo: 'acme/widgets', phase: 'retro', pr: 'https://github.com/acme/widgets/pull/11',
  retro: { returnPhase: 'ci', startedAt: now(), mergedAt: now(), detail: 'Merged.' },
};
sources.at(-1).listeners.stories({ data: JSON.stringify({ stories: [waiting, retro] }) });

const walk = node => node && typeof node === 'object' ? [node, ...node.children.flatMap(walk)] : [];
const cards = new Map(walk(ids.get('board')).filter(node => node.tag === 'article' && node.classes().includes('card')).map(card => [card.children.find(child => child?.tag === 'header')?.textContent.match(/[A-Z]+-\d+/)?.[0], card]));
const laneOf = card => walk(ids.get('board')).filter(node => node.children?.some(child => child?.tag === 'h2') && walk(node).includes(card)).at(-1)
  ?.children.find(child => child?.tag === 'h2')?.children.find(child => typeof child === 'string');

test('a lessons story and a merged retro both sit in the Retro lane', () => {
  assert.ok(cards.get('LES-1'), 'the board rendered no card for the lessons story');
  assert.equal(laneOf(cards.get('LES-1')), 'Retro');
  assert.equal(laneOf(cards.get('RET-1')), 'Retro');
});

test('the lessons card reads Waiting on lesson PRs and its idle text says so, instead of no active worker', () => {
  const text = cards.get('LES-1').textContent;
  assert.match(text, /Waiting on lesson PRs/i);
  assert.doesNotMatch(text, /no active worker/);
});

test('the lessons card links each lesson PR by number and shows its state', () => {
  const card = cards.get('LES-1');
  const links = walk(card).filter(node => node.tag === 'a');
  for (const number of [20, 21, 22, 23, 24]) {
    const link = links.find(node => String(node.href ?? node.attributes?.href ?? '').endsWith('/pull/' + number));
    assert.ok(link, 'no link to lesson PR #' + number);
    assert.match(link.textContent, new RegExp('#?' + number));
  }
  const text = card.textContent.toLowerCase();
  for (const state of ['checks failing', 'merged', 'closed', 'conflicting', 'open']) assert.ok(text.includes(state), 'the card never says ' + state);
});

test('the story\'s own PR is not listed among the lesson PRs on the card', () => {
  assert.ok(cards.get('LES-1'), 'the board rendered no card for the lessons story');
  const links = walk(cards.get('LES-1')).filter(node => node.tag === 'a').map(node => String(node.href ?? ''));
  assert.ok(links.length >= 5, 'the card lists no lesson PR links');
  assert.ok(!links.some(href => href.endsWith('/pull/10')), 'the main PR is listed as a lesson PR');
});

test('the step strip flows to however many lanes there are and the lessons list is styled', () => {
  const css = readFileSync(new URL('./ui/app.css', import.meta.url), 'utf8');
  assert.match(css, /^\.steps \{[^}]*grid-auto-flow: column; grid-auto-columns: 1fr;/m);
  assert.doesNotMatch(css, /^\.steps \{[^}]*repeat\(\d+, 1fr\)/m);
  assert.match(css, /^\.card \.lessons \{[^}]*list-style: none; margin: 0; padding: 0;/m);
});
