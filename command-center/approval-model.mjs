export const approvalCurrent = { serializesStarts: true, waitsForReleasedTurns: true, stopsDeliveredApproval: true, assignsAtSpawn: true, joinCarries: true };

export function checkApproval(fix = approvalCurrent) {
  const initial = { approved: false, pending: false, planner: true, manual: false, reserved: false, releases: false, procs: [], intent: false, assigned: false, everAssigned: false, spawned: 0, running: 0, blocked: false, restarted: false };
  const keyOf = state => JSON.stringify(state);
  const seen = new Map([[keyOf(initial), []]]);
  const queue = [initial];
  while (queue.length) {
    const state = queue.shift();
    const trace = seen.get(keyOf(state));
    if (state.running + Number(state.planner) > 1) return { invariant: 'OneWriterPerWorktree', trace };
    if (state.spawned > 1) return { invariant: 'OneApprovedStartup', trace };
    if (state.running > 0 && !state.assigned && !state.procs.some(proc => proc.at === 'spawned')) return { invariant: 'NoUnrecordedProcess', trace };
    if (state.pending && state.reserved && !state.running && !state.procs.some(proc => proc.awaited)) return { invariant: 'NeverBlocked', trace };
    if (state.spawned && !state.approved) return { invariant: 'ApprovalBeforeTests', trace };
    if (state.approved && !state.pending) return { invariant: 'LaunchDoesNotAcknowledge', trace };
    const add = (label, change) => {
      const next = structuredClone(state);
      change(next);
      const key = keyOf(next);
      if (!seen.has(key)) { seen.set(key, [...trace, label]); queue.push(next); }
    };
    if (!state.approved) add('Approve', next => { next.approved = next.pending = true; });
    if (state.planner) add('ReleasedPlannerEnds', next => { next.planner = false; });
    if (state.approved && !state.assigned && !state.blocked && (!fix.stopsDeliveredApproval || !state.everAssigned)) {
      const request = automatic => next => {
        if (automatic) next.reserved = true;
        else next.manual = true;
        if (!fix.serializesStarts || !next.procs.length) {
          next.intent = true;
          next.procs.push({ at: 'waiting', awaited: automatic, carries: automatic });
        } else if (automatic) {
          next.procs[0].awaited = true;
          next.procs[0].carries = fix.joinCarries;
        }
      };
      if (!state.manual) add('RequestStart(manual)', request(false));
      if (!state.reserved) add('RequestStart(automatic)', request(true));
    }
    const resolve = (next, index) => {
      const [proc] = next.procs.splice(index, 1);
      if (!proc.awaited) return;
      if (proc.carries && next.running) next.releases = true;
      else if (proc.carries) next.reserved = false;
    };
    const fail = (next, index) => {
      const [proc] = next.procs.splice(index, 1);
      if (proc.awaited) next.reserved = false;
      next.blocked = true;
    };
    state.procs.forEach((proc, index) => {
      if (proc.at === 'waiting' && (!fix.waitsForReleasedTurns || !state.planner)) {
        add('Spawn', next => {
          next.procs[index].at = fix.assignsAtSpawn ? 'settling' : 'spawned';
          next.spawned += 1;
          next.running += 1;
          if (fix.assignsAtSpawn) next.assigned = next.everAssigned = true;
        });
        add('LaunchFailure', next => fail(next, index));
      }
      if (proc.at === 'spawned') add('Assign', next => { resolve(next, index); next.assigned = next.everAssigned = true; });
      if (proc.at === 'settling') {
        add('Settled', next => resolve(next, index));
        add('LaunchFailure', next => { fail(next, index); next.running = Math.max(0, next.running - 1); next.assigned = false; });
      }
    });
    if (state.running) add('TestTurnEnds', next => {
      next.running -= 1;
      if (next.releases) next.reserved = next.releases = false;
    });
    if (state.assigned && !state.running) add('ReleaseTester', next => { next.assigned = false; });
    if (!state.restarted) add('Restart', next => {
      next.restarted = true;
      next.manual = next.reserved = next.releases = false;
      next.procs = [];
    });
  }
  return { states: seen.size };
}
