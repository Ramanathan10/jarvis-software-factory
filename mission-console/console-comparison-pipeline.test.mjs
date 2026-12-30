import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import { openStore as openPlainStore } from './store.mjs';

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
let list = [];
const ticks = [];
const filter = new Node('select');
filter.value = '';
ids.set('harness-filter', filter);
Object.assign(globalThis, {
  document: {
    createElement: tag => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node('div')).get(id),
    querySelectorAll: () => [],
  },
  fetch: async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(list)) }),
  setInterval: callback => { ticks.push(callback); return 0; },
});
await import('./console.mjs');

const settle = () => new Promise(resolve => setTimeout(resolve, 10));
async function show(story) {
  list = [story];
  ticks.forEach(tick => tick());
  await settle();
  await settle();
}
const pipeline = () => ids.get('pipeline').children.map(step => step.textContent);

function storyAt(id, comparison, climb) {
  const store = openStore(':memory:');
  try {
    const record = (type, input = {}) => {
      const { revision } = store.snapshot().find(item => item.id === id);
      return store.record({ story: id, type, revision, key: id + '-' + revision, ...input });
    };
    store.record({ story: id, key: id + '-create', type: 'create', title: 'Story ' + id, detail: 'Brief.', branch: id, worktree: '/w/' + id, harness: 'Claude Code' });
    record('handoff', { detail: 'Context pack.' });
    record('plan', { detail: 'Plan.', comparison });
    record('approve');
    record('handoff', { detail: 'Tests ready.' });
    for (const [detail, command] of [['Red.', 'npm test'], ['Green.', 'npm test'], ['Gates.', 'npm run lint'], ['Mutation.', 'npx stryker run']]) record('handoff', { detail, command });
    record('handoff', { detail: 'Reviewed.' });
    climb?.(record);
    return store.snapshot().find(item => item.id === id);
  } finally {
    store.close();
  }
}

function createdBy(open, id, climb) {
  const store = open(':memory:');
  try {
    store.record({ story: id, key: id + '-create', type: 'create', title: 'Story ' + id, detail: 'Brief.', branch: id, worktree: '/w/' + id, harness: 'Claude Code' });
    climb?.(store);
    return store.snapshot().find(item => item.id === id);
  } finally {
    store.close();
  }
}

test('the legacy page shows no Scout step for a story that started in planning', async () => {
  await show(createdBy(openPlainStore, 'NEW-1'));
  assert.ok(!pipeline().some(step => step.includes('Scout')), JSON.stringify(pipeline()));
});

test('the legacy page keeps the Scout step for a story in scout or from before stories started in planning', async () => {
  await show(createdBy(openStore, 'OLD-1'));
  assert.ok(pipeline().some(step => step.includes('Scout')), JSON.stringify(pipeline()));
  await show(createdBy(openStore, 'OLD-2', store => store.record({ story: 'OLD-2', key: 'h', type: 'handoff', revision: 1, detail: 'Pack.' })));
  assert.ok(pipeline().some(step => step.includes('Scout')), JSON.stringify(pipeline()));
});

test('the legacy page shows Before & after as skipped for a story planned without it, once review has handed off', async () => {
  const story = storyAt('SKIP-1', false);
  assert.equal(story.phase, 'publishing');
  await show(story);
  const steps = pipeline();
  assert.ok(steps.includes('Before & after · skipped'), JSON.stringify(steps));
  assert.ok(!steps.some(step => /not recorded/.test(step)), JSON.stringify(steps));
});

test('the legacy page does not call Before & after skipped or unrecorded for a story planned with it', async () => {
  const story = storyAt('RUN-1', true);
  assert.equal(story.phase, 'comparison');
  await show(story);
  const steps = pipeline();
  assert.ok(steps.some(step => step.startsWith('Before & after')), JSON.stringify(steps));
  assert.ok(!steps.some(step => /skipped|not recorded/.test(step)), JSON.stringify(steps));
  const done = storyAt('RUN-2', true, record => {
    record('question', { comparison: true, question: 'capture', prompt: 'Accept?', options: ['Accept', 'Request changes'], recommended: 0 });
    record('answer', { question: 'capture', answer: 0 });
    record('handoff', { detail: 'Compared.' });
  });
  assert.equal(done.phase, 'publishing');
  await show(done);
  assert.ok(pipeline().some(step => step.startsWith('✓ Before & after')), JSON.stringify(pipeline()));
});
