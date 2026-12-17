import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalCurrent, checkApproval } from './approval-model.mjs';

test('approved startup has one independent writer, including a restart before assignment', () => {
  const result = checkApproval();
  assert.ok(result.states > 0, JSON.stringify(result));
  assert.equal(result.invariant, undefined);
});

const planned = ['Approve', 'ReleasedPlannerEnds', 'RequestStart(manual)'];
const regressions = {
  serializesStarts: { invariant: 'OneWriterPerWorktree', trace: [...planned, 'RequestStart(automatic)', 'Spawn', 'Spawn'] },
  waitsForReleasedTurns: { invariant: 'OneWriterPerWorktree', trace: ['Approve', 'RequestStart(manual)', 'Spawn'] },
  stopsDeliveredApproval: { invariant: 'OneApprovedStartup', trace: [...planned, 'Spawn', 'Settled', 'TestTurnEnds', 'ReleaseTester', 'RequestStart(automatic)', 'Spawn'] },
  assignsAtSpawn: { invariant: 'NoUnrecordedProcess', trace: [...planned, 'Spawn', 'Restart'] },
  joinCarries: { invariant: 'NeverBlocked', trace: [...planned, 'RequestStart(automatic)', 'Spawn', 'Settled', 'TestTurnEnds'] },
};

test('the approved startup model explores every reachable state of the code as it is', () => {
  assert.deepEqual(checkApproval(), { states: 63 });
});

for (const flag of Object.keys(approvalCurrent)) {
  test('the approved startup model detects a regression in ' + flag, () => {
    const result = checkApproval({ ...approvalCurrent, [flag]: false });
    assert.deepEqual(result, regressions[flag]);
    assert.ok(result.trace.includes('Spawn'));
  });
}

test('the code as it is assigns the test author at spawn, and the model says so', () => {
  assert.equal(approvalCurrent.assignsAtSpawn, true);
  const result = checkApproval(approvalCurrent);
  assert.equal(result.invariant, undefined, JSON.stringify(result));
  assert.ok(result.states > 0);
});

test('without the assignment at spawn, the approved startup model reaches a violation', () => {
  const result = checkApproval({ ...approvalCurrent, assignsAtSpawn: false });
  assert.ok(result.invariant, JSON.stringify(result));
});

test('an automatic test start that joins a queued manual start without carrying the approval leaves it blocked', () => {
  assert.equal(approvalCurrent.joinCarries, true);
  const result = checkApproval({ ...approvalCurrent, joinCarries: false });
  assert.equal(result.invariant, 'NeverBlocked', JSON.stringify(result));
  const steps = ['RequestStart(manual)', 'RequestStart(automatic)', 'Spawn', 'Settled', 'TestTurnEnds'];
  let from = 0;
  for (const step of steps) {
    const at = result.trace.indexOf(step, from);
    assert.ok(at >= 0, step + ' is missing or out of order in ' + JSON.stringify(result.trace));
    from = at + 1;
  }
});
