import assert from 'node:assert/strict';
import { test } from 'node:test';

const loose = new Proxy(function () {}, {
  get: (target, key) => key === Symbol.iterator ? [][Symbol.iterator].bind([]) : key === Symbol.toPrimitive ? () => '' : loose,
  apply: () => loose,
  set: () => true,
});

class Node {
  constructor(tag) {
    Object.assign(this, { tag, children: [], className: '', attributes: {}, dataset: {}, listeners: {} });
    return new Proxy(this, { get: (target, key) => key in target ? target[key] : typeof key === 'symbol' ? undefined : loose });
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes.flat(); }
  replaceWith() {}
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener() {}
  get textContent() { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
  set textContent(value) { this.children = [String(value)]; }
}

const ids = new Map();
const now = new Date().toISOString();
const base = { title: 'A story', branch: 'story/x', worktree: 'C:/w/x', harness: 'Claude Code', questions: [], artifacts: [], files: [], events: [], revision: 1, createdAt: now, updatedAt: now, pr: 'https://github.com/acme/widgets/pull/10' };
const retro = { startedAt: now, mergedAt: now, detail: 'The PR merged.', lessonPrs: [{ url: 'https://github.com/acme/widgets/pull/20', worktree: 'C:/w/x', branch: 'story/x', at: now }] };
const stories = [
  { ...base, id: 'LES-1', phase: 'lessons', retro },
  { ...base, id: 'LES-B', phase: 'lessons', blocked: 'Stuck.', retro },
];
const filter = new Node('select');
filter.value = '';
ids.set('harness-filter', filter);
Object.assign(globalThis, {
  document: {
    createElement: tag => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node('div')).get(id),
    querySelectorAll: () => [],
  },
  fetch: async () => ({ ok: true, json: async () => stories }),
  setInterval: () => 0,
});
await import('./console.mjs');

const rows = () => Object.fromEntries(ids.get('overview').children.map(button => [button.children[0].textContent.split(' · ')[0], button.children[1].textContent]));

test('the console shows a lessons story as waiting on lesson PRs, owned by the coordinator, never as finishing the retro', () => {
  const row = rows()['LES-1'];
  assert.ok(row.includes('Waiting on lesson PRs'), row);
  assert.ok(row.startsWith('Jarvis'), row);
  assert.ok(!row.includes('Merged · finishing retro'), row);
});

test('a blocked lessons story shows Blocked', () => {
  assert.ok(rows()['LES-B'].includes('Blocked'), rows()['LES-B']);
});
