import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measuredTimeline } from './delivery-metrics.mjs';

const event = (seq, type, detail, id = 'a') => ({
  seq, type, at: new Date(seq * 60000).toISOString(), phase: 'building', detail,
  worker: { id, lastTurn: { outcome: 'failed' } },
});

test('full history counts work through merge once and prices only paired turns', () => {
  const history = [event(0, 'turn-started'), event(30, 'turn-ended'), event(31, 'return-to-build'),
    event(32, 'return-to-testing'), event(33, 'plan-feedback'), event(34, 'replan'),
    event(35, 'turn-started'), event(36, 'merged'), event(37, 'turn-ended')];
  assert.deepEqual(measuredTimeline(history.reverse(), '2.50').metrics, {
    started: 2, completed: 1, completedMs: 1800000, failures: 1, rework: 4, reported: null, estimate: 1.25,
  });
});

test('the latest cumulative report replaces earlier spend, including zero', () => {
  const history = [event(0, 'activity', 'Story cost USD 1.99'), event(1, 'activity', 'Story cost USD 0'),
    event(2, 'activity', 'Story cost USD -2')];
  assert.equal(measuredTimeline(history, '').metrics.reported, 0);
  assert.equal(measuredTimeline(history.slice(0, 1), '').metrics.reported, 1.99);
});

test('unknown cost stays unknown and different workers cannot share a turn', () => {
  const events = [event(1, 'turn-started'), event(2, 'turn-ended', '', 'b')];
  const result = measuredTimeline(events, '9').metrics;
  assert.equal(result.estimate, null);
  assert.equal(result.reported, null);
  assert.equal(measuredTimeline([], '5'), null);
  assert.equal(measuredTimeline([event(1, 'turn-started'), event(2, 'turn-ended')], '-2').metrics.estimate, null);
});

test('discovery of a lost worker after downtime adds a failure without billable time', () => {
  const lost = event(720, 'turn-ended');
  lost.worker.lastTurn.outcome = 'lost';
  const history = [event(0, 'turn-started'), lost];
  assert.deepEqual(measuredTimeline(history, '10').metrics, {
    started: 1, completed: 0, completedMs: 0, failures: 1, rework: 0, reported: null, estimate: null,
  });
  history.push(event(730, 'turn-started'), event(736, 'turn-ended'));
  assert.equal(measuredTimeline(history, '10').metrics.estimate, 1);
});
