import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventInputs, explore } from './lifecycle-model.mjs';

const few = evidence => eventInputs(evidence).filter(([type]) => ['blocked', 'resume'].includes(type));

test('explore visits every state it queued, in the order it found them', () => {
  const states = explore({ inputs: few });
  assert.ok(states.size > 1);
  const ids = [...states.keys()];
  for (const node of states.values()) for (const edge of node.edges) assert.ok(ids.includes(edge.to));
  assert.ok([...states.values()].every(node => node.state.deleted || node.edges.length > 0));
});

test('explore reports each new state with how many it has finished, when asked', () => {
  const seen = [];
  const states = explore({ inputs: few, every: 1, progress: report => seen.push(report) });
  assert.deepEqual(seen.map(report => report.states), Array.from({ length: states.size - 1 }, (_, index) => index + 2));
  assert.equal(seen[0].done, 0);
  assert.ok(seen.every((report, index) => index === 0 || report.done >= seen[index - 1].done));
});

test('explore reports only every so many states, and nothing when not asked', () => {
  const seen = [];
  const states = explore({ inputs: few, every: 2, progress: report => seen.push(report.states) });
  assert.deepEqual(seen, Array.from({ length: Math.floor(states.size / 2) }, (_, index) => (index + 1) * 2));
  assert.equal(explore({ inputs: few, every: 1 }).size, states.size);
});

test('explore starts from a story in planning and one created in scout', () => {
  const [planning, scout] = explore({ inputs: few }).values();
  assert.deepEqual([planning.state.phase, planning.path], ['planning', []]);
  assert.deepEqual([scout.state.phase, scout.path], ['scout', ['create-in-scout']]);
});

test('explore does not report a starting state the count has not reached', () => {
  const seen = [];
  const states = explore({ inputs: few, every: 3, progress: report => seen.push(report.states) });
  assert.ok(states.size >= 3);
  assert.deepEqual(seen, Array.from({ length: Math.floor(states.size / 3) }, (_, index) => (index + 1) * 3));
});
