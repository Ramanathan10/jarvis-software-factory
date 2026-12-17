import assert from 'node:assert/strict';
import { test } from 'node:test';

const loose = new Proxy(function () {}, {
  get: (target, key) => key === Symbol.iterator ? [][Symbol.iterator].bind([]) : key === Symbol.toPrimitive ? () => '' : loose,
  apply: () => loose,
  set: () => true,
});

class Node {
  constructor(tag) {
    Object.assign(this, { tagName: String(tag).toUpperCase(), tag, children: [], className: '', attributes: {}, dataset: {}, listeners: {} });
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
const note = { at: now, reason: 'The PR merged.' };
const story = {
  title: 'A story', branch: 'story/x', worktree: 'C:/w/x', harness: 'Claude Code', artifacts: [], files: [], events: [], revision: 1, createdAt: now, updatedAt: now,
  pr: 'https://github.com/acme/widgets/pull/10', id: 'WDR-1', phase: 'retro',
  retro: { returnPhase: 'ci', startedAt: now, mergedAt: now, detail: 'The PR merged.' },
  questions: [
    { id: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename', 'Keep'], recommended: 0, withdrawn: note },
    { id: 'retro-1', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 },
  ],
};
const filter = new Node('select');
filter.value = '';
ids.set('harness-filter', filter);
Object.assign(globalThis, {
  document: {
    createElement: tag => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node('div')).get(id),
    querySelectorAll: () => [],
  },
  fetch: async () => ({ ok: true, json: async () => [story] }),
  setInterval: () => 0,
});
await import('./console.mjs');
await new Promise(resolve => setTimeout(resolve, 50));

test('the Mission Console shows a withdrawn question muted with its note and no answer form, and an open one with its form', () => {
  const [withdrawn, open] = ids.get('questions').children;
  assert.equal(withdrawn.dataset.question, 'pr-1-1');
  assert.equal(withdrawn.tagName, 'P', 'a withdrawn question is a paragraph, not a form');
  assert.ok(withdrawn.className.includes('muted'), withdrawn.className);
  assert.ok(withdrawn.textContent.includes('Rename the helper?'), withdrawn.textContent);
  assert.ok(withdrawn.textContent.includes('The PR merged.'), withdrawn.textContent);
  assert.equal(open.dataset.question, 'retro-1');
  assert.equal(open.tagName, 'FORM', 'an open question keeps its form');
});
