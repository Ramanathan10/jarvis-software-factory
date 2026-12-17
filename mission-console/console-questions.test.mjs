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
  append(...nodes) { nodes.forEach(each => { if (typeof each === 'object') each.parent = this; }); this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes.flat()); }
  replaceWith(next) {
    const siblings = this.parent.children;
    next.parent = this.parent;
    siblings[siblings.indexOf(this)] = next;
  }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener() {}
  get textContent() { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
  set textContent(value) { this.children = [String(value)]; }
}

const ids = new Map();
const now = new Date().toISOString();
const note = { at: now, reason: 'The PR merged.' };
const base = { title: 'A story', branch: 'story/x', worktree: 'C:/w/x', harness: 'Claude Code', artifacts: [], files: [], events: [], revision: 1, createdAt: now, updatedAt: now };
const ask = (id, extra = {}) => ({ id, prompt: 'Prompt ' + id + '?', options: ['Yes', 'No'], recommended: 0, ...extra });
let stories = [
  { ...base, id: 'PLN-OPEN', phase: 'planning', questions: [ask('q1', { answer: 'Yes' }), ask('q2')] },
  { ...base, id: 'PLN-DONE', phase: 'planning', questions: [ask('q1', { answer: 'Yes' })] },
  { ...base, id: 'PLN-WD', phase: 'planning', questions: [ask('q1', { withdrawn: note })] },
  { ...base, id: 'BLD-OPEN', phase: 'building', questions: [ask('q1')] },
];
const filter = new Node('select');
filter.value = '';
ids.set('harness-filter', filter);
let tick;
Object.assign(globalThis, {
  document: {
    createElement: tag => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node('div')).get(id),
    querySelectorAll: () => [],
  },
  fetch: async () => ({ ok: true, json: async () => stories }),
  setInterval: callback => { tick = callback; return 0; },
});
await import('./console.mjs');

const rows = () => Object.fromEntries(ids.get('overview').children.map(button => [button.children[0].textContent.split(' · ')[0], button.children[1].textContent]));
const overviewButton = id => ids.get('overview').children.find(each => each.children[0].textContent.startsWith(id));
const questions = () => ids.get('questions').children;

async function show(next) {
  stories = next;
  tick();
  await new Promise(resolve => setTimeout(resolve, 20));
}

test('a planning story with an open question asks the owner to answer, and answered, withdrawn or non-planning stories do not', () => {
  assert.ok(rows()['PLN-OPEN'].includes('Answer Captain America'), rows()['PLN-OPEN']);
  for (const id of ['PLN-DONE', 'PLN-WD', 'BLD-OPEN']) assert.ok(!rows()[id].includes('Answer Captain America'), id + ': ' + rows()[id]);
  assert.ok(ids.get('story-status').children[0].textContent.includes('Answer Captain America'));
  assert.ok(String(ids.get('story-status').children[0].className).includes('decision'));
});

test('an answered question renders as its prompt, a dash and the answer, and a withdrawn one with its reason', async () => {
  await show([{ ...base, id: 'RND-1', phase: 'planning', revision: 1, questions: [ask('a1', { answer: 'Keep it' }), ask('w1', { withdrawn: note }), ask('o1')] }]);
  const [answered, withdrawn, open] = questions();
  assert.equal(answered.tagName, 'P');
  assert.equal(answered.textContent, 'Prompt a1? — Keep it');
  assert.equal(answered.className, 'muted multiline');
  assert.equal(withdrawn.tagName, 'P');
  assert.equal(withdrawn.textContent, 'Prompt w1? — withdrawn: The PR merged.');
  assert.equal(withdrawn.className, 'muted multiline');
  assert.equal(open.tagName, 'FORM');
});

test('re-rendering replaces an open question form with a paragraph once it is answered or withdrawn and keeps an unchanged paragraph', async () => {
  const before = questions().slice();
  await show([{ ...base, id: 'RND-1', phase: 'planning', revision: 2, questions: [ask('a1', { answer: 'Keep it' }), ask('w1', { withdrawn: note }), ask('o1', { answer: 'No' })] }]);
  const after = questions();
  assert.equal(after.length, 3);
  assert.strictEqual(after[0], before[0], 'an unchanged answered paragraph is kept');
  assert.strictEqual(after[1], before[1], 'an unchanged withdrawn paragraph is kept');
  assert.notStrictEqual(after[2], before[2]);
  assert.equal(after[2].tagName, 'P');
  assert.equal(after[2].textContent, 'Prompt o1? — No');

  await show([{ ...base, id: 'RND-1', phase: 'planning', revision: 3, questions: [ask('a1', { answer: 'Keep it' }), ask('w1', { withdrawn: note }), ask('o1', { answer: 'No' })] }]);
  assert.strictEqual(questions()[2], after[2], 'a replaced paragraph is kept on the next render');
});

test('re-rendering keeps an open question form untouched', async () => {
  await show([{ ...base, id: 'RND-2', phase: 'planning', revision: 1, questions: [ask('o1'), ask('o2')] }]);
  const forms = questions().slice();
  assert.deepEqual(forms.map(each => each.tagName), ['FORM', 'FORM']);
  await show([{ ...base, id: 'RND-2', phase: 'planning', revision: 2, questions: [ask('o1'), ask('o2', { withdrawn: note })] }]);
  assert.strictEqual(questions()[0], forms[0]);
  assert.equal(questions()[1].tagName, 'P');
  assert.equal(questions()[1].textContent, 'Prompt o2? — withdrawn: The PR merged.');
});
