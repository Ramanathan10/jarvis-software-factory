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
const head = 'c'.repeat(40);
const stories = [
  { ...base, id: 'MRG-1', phase: 'retro', retro: { returnPhase: 'ci', startedAt: now, mergedAt: now, detail: 'The PR merged.' } },
  { ...base, id: 'MRG-B', phase: 'retro', blocked: 'Waiting on the owner.', retro: { returnPhase: 'ci', startedAt: now, mergedAt: now, detail: 'The PR merged.' } },
  { ...base, id: 'MRG-D', phase: 'retro', pendingDecision: { seq: 3 }, retro: { returnPhase: 'ci', startedAt: now, mergedAt: now, detail: 'The PR merged.' } },
  { ...base, id: 'LEFT-1', phase: 'ci', retro: { returnPhase: 'ci', startedAt: now, mergedAt: now, detail: 'The PR merged.' } },
  { ...base, id: 'CNF-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'conflicting' } },
  { ...base, id: 'CNF-C', phase: 'ci', prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'conflicting' } },
  { ...base, id: 'RDY-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean' } },
  { ...base, id: 'BHD-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'behind' } },
  { ...base, id: 'RBS-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean', rebase: 'conflicting', safe: 'squash' } },
  { ...base, id: 'RBM-C', phase: 'ci', prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean', rebase: 'conflicting', safe: 'merge' } },
  { ...base, id: 'RBC-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean', rebase: 'clean' } },
  { ...base, id: 'RBB-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'conflicting', rebase: 'conflicting', safe: 'squash' } },
  { ...base, id: 'RBR-M', phase: 'merge', readyHead: head, prObservation: { head, status: 'passed', failedCount: 0, failures: [], merge: 'clean', rebase: 'conflicting', safe: 'squash',
    review: { approvals: [], changesRequested: ['reviewer-a'], unresolved: 2, earlier: 0, items: [], keys: [], more: false, lastActivityAt: now } } },
  { ...base, id: 'RET-1', phase: 'retro', retro: { returnPhase: 'ci', startedAt: now, detail: 'Review lessons.' } },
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

test('the console labels a story in retro after its merge as merged with the finishing retro, owned by the coordinator', () => {
  const merged = rows()['MRG-1'];
  assert.ok(merged.includes('Merged · finishing retro'), merged);
  assert.ok(merged.startsWith('Jarvis'), merged);
});

test('the console does not call a story in retro with its PR still open merged', () => {
  const open = rows()['RET-1'];
  assert.ok(!open.includes('Merged'), open);
});

test('a blocked merged retro shows Blocked, not merged', () => {
  const blocked = rows()['MRG-B'];
  assert.ok(blocked.includes('Blocked'), blocked);
  assert.ok(!blocked.includes('Merged · finishing retro'), blocked);
});

test('a merged retro with a saved decision shows it is waiting for Jarvis, with an alert', () => {
  const waiting = rows()['MRG-D'];
  assert.ok(waiting.includes('Decision saved · waiting for Jarvis'), waiting);
  assert.ok(!waiting.includes('Merged · finishing retro'), waiting);
  const button = ids.get('overview').children.find(each => each.children[0].textContent.startsWith('MRG-D'));
  assert.ok(String(button.children[1].className).includes('attention-text'), 'no alert on the decision row');
});

test('a story that left the retro does not read as merged and finishing the retro, even if it kept retro.mergedAt', () => {
  const left = rows()['LEFT-1'];
  assert.ok(!left.includes('Merged · finishing retro'), left);
});

test('a story in merge or ci whose PR conflicts with main shows the conflict with an alert, never PR ready to merge', () => {
  for (const id of ['CNF-M', 'CNF-C']) {
    const row = rows()[id];
    assert.ok(row.includes('Merge conflict with main'), id + ': ' + row);
    assert.ok(!row.includes('PR ready to merge') && !row.includes('readiness needs confirmation'), id + ': ' + row);
    const button = ids.get('overview').children.find(each => each.children[0].textContent.startsWith(id));
    assert.ok(String(button.children[1].className).includes('attention-text'), id + ' has no alert');
  }
});

test('a ready story whose PR does not conflict still reads ready, and behind main is added to the label without an alert', () => {
  assert.ok(rows()['RDY-M'].includes('PR ready to merge'), rows()['RDY-M']);
  assert.ok(!rows()['RDY-M'].includes('Behind main'), rows()['RDY-M']);
  assert.ok(rows()['BHD-M'].includes('PR ready to merge') && rows()['BHD-M'].includes('Behind main'), rows()['BHD-M']);
  const button = ids.get('overview').children.find(each => each.children[0].textContent.startsWith('BHD-M'));
  assert.ok(!String(button.children[1].className).includes('attention-text'), 'Behind main raised an alert');
});

test('a rebase conflict is added to the status label with the safe method, without an alert', () => {
  for (const [id, words] of [['RBS-M', 'use Squash and merge'], ['RBM-C', 'use a merge commit']]) {
    assert.ok(rows()[id].includes('Rebase and merge would conflict: ' + words), rows()[id]);
    const button = ids.get('overview').children.find(each => each.children[0].textContent.startsWith(id));
    assert.ok(!String(button.children[1].className).includes('attention-text'), id + ' raised an alert');
  }
  assert.ok(rows()['RBS-M'].includes('PR ready to merge'), rows()['RBS-M']);
  assert.ok(!rows()['RBC-M'].includes('Rebase and merge'), rows()['RBC-M']);
});

test('the status label is exact with and without review labels and the rebase text', () => {
  const row = said => 'Hawkeye · PR watcher · PR ready to merge' + said + ' · Claude Code';
  assert.equal(rows()['RDY-M'], row(''));
  assert.equal(rows()['RBS-M'], row(' · Rebase and merge would conflict: use Squash and merge'));
  assert.equal(rows()['RBR-M'], row(' · Changes requested · 1 reviewer · 2 unresolved threads · Rebase and merge would conflict: use Squash and merge'));
});

test('a PR that conflicts with main is never labelled with a safe merge method', () => {
  assert.equal(rows()['RBB-M'], 'Hawkeye · PR watcher · Merge conflict with main · Claude Code');
});
