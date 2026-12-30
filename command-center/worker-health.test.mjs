import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stallPrefix } from './supervisor.mjs';
import { diagnose, healthMessage } from './worker-health.mjs';

const workerHealth = (story, history, now) => healthMessage(diagnose(story, history), now);

const at = new Date(0).toISOString();
const worker = { id: 'assigned' };
const story = { phase: 'building', questions: [], worker };
const failure = { type: 'turn-ended', worker: { ...worker, lastTurn: { outcome: 'failed' } } };
const stall = { type: 'turn-ended', worker, detail: stallPrefix };

test('repeated failures and stalls count only for the current worker since progress', () => {
  assert.match(workerHealth(story, [failure, stall]), /1 failed or lost, 1 stalled/);
  assert.equal(workerHealth(story, [failure, { type: 'artifact', worker }, stall]), null);
  assert.equal(workerHealth(story, [failure, { ...stall, worker: { id: 'previous' } }]), null);
  assert.equal(workerHealth({ ...story, blocked: true }, [failure, failure]), null);
});

test('quiet running turns are flagged only after fifteen minutes without worker activity', () => {
  const running = { ...story, worker: { ...worker, turn: { at } } };
  assert.equal(workerHealth(running, [], 899999), null);
  assert.match(workerHealth(running, [], 900000), /15 minutes/);
  assert.equal(workerHealth(running, [{ type: 'activity', worker, at: new Date(5000).toISOString() }], 900000), null);
  for (const wait of [{ pendingDecision: {} }, { phase: 'ci' }, { questions: [{}] }, { cleanup: {} }]) {
    assert.equal(workerHealth({ ...running, ...wait }, [], 900000), null);
  }
});

test('the newest events come first in store history', () => {
  const assigned = { type: 'assign-worker', worker };
  assert.match(workerHealth(story, [failure, failure, assigned]), /2 turns/);
  assert.equal(workerHealth(story, [{ type: 'activity', worker }, failure, failure, assigned]), null);
});

test('a clean turn breaks a failure streak but an ended stall counts', () => {
  const ended = { type: 'turn-ended', worker: { ...worker, lastTurn: { outcome: 'ended' } } };
  assert.equal(workerHealth(story, [failure, ended, failure]), null);
  assert.match(workerHealth(story, [failure, { ...ended, detail: stallPrefix }]), /2 turns/);
});

test('a productive turn with a stall prefix breaks the streak', () => {
  const start = { type: 'turn-started', worker };
  for (const type of ['activity', 'artifact']) {
    assert.equal(workerHealth(story, [stall, start, stall, { type, worker }, start, failure]), null);
    assert.match(workerHealth(story, [stall, start, stall, start, { type, worker }]), /2 turns/);
  }
});

test('a retry keeps the streak until progress, even when it also goes quiet', () => {
  const running = { ...story, worker: { ...worker, turn: { at } } };
  const history = [{ type: 'turn-started', worker }, failure, failure];
  assert.match(workerHealth(running, history, 100), /2 turns/);
  assert.match(workerHealth(running, history, 900000), /2 turns.*15 minutes/);
  assert.equal(workerHealth(running, [{ type: 'activity', worker, at }, ...history], 100), null);
});
