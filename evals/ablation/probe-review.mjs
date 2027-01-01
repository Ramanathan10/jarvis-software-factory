import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './probe-lib.mjs';

const handoffs = s => s.store.history(s.id).filter(event => event.type === 'handoff').reverse();
const intoReview = s => handoffs(s).find(event => event.phase === 'review').at;
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);

test('absent before any review', t => {
  const s = setup(t);
  assert.equal(s.story().reviewStartedAt, undefined);
  s.record('plan', { comparison: false, detail: 'Plan.' });
  assert.equal(s.story().reviewStartedAt, undefined);
});

test('is the time of the event that moved the story into review', t => {
  const s = setup(t);
  s.toReview();
  assert.equal(s.story().reviewStartedAt, intoReview(s));
});

test('a passing review does not move it', t => {
  const s = setup(t);
  s.toReview();
  const first = intoReview(s);
  pause();
  s.record('handoff', { detail: 'Reviewed.' });
  assert.equal(s.story().reviewStartedAt, first);
});

test('a second review keeps the first time', t => {
  const s = setup(t);
  s.toReview();
  const first = intoReview(s);
  pause();
  s.record('return-to-build', { detail: 'Finding.' });
  s.record('handoff', { detail: 'Green.', command: 'npm test' });
  s.record('handoff', { detail: 'Gates.', command: 'npm run lint' });
  s.record('handoff', { detail: 'Mutation.', command: 'npx stryker run' });
  assert.equal(s.story().reviewStartedAt, first);
});

test('a story saved before this field existed reports it, even after many later events', t => {
  const s = setup(t);
  s.toReview();
  const first = intoReview(s);
  pause();
  for (let i = 0; i < 25; i++) {
    s.record('blocked', { detail: 'Waiting.' });
    s.record('resume', { detail: 'Resumed.' });
  }
  s.raw(db => {
    const state = JSON.parse(db.prepare('SELECT state FROM stories WHERE id = ?').get(s.id).state);
    delete state.reviewStartedAt;
    db.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), s.id);
  });
  assert.equal(s.open().snapshot()[0].reviewStartedAt, first);
});

test('only the story that was reviewed has it', t => {
  const s = setup(t);
  s.toReview();
  s.store.record({ story: 'other', key: 'o', type: 'create', title: 'O', detail: 'Brief.', branch: 'o', worktree: '/o', harness: 'Codex' });
  assert.equal(s.store.snapshot().find(item => item.id === 'other').reviewStartedAt, undefined);
});
