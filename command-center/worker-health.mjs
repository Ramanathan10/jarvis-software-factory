import { waitsOnSomebody, stallOf } from './supervisor.mjs';

const progress = new Set(['handoff', 'activity', 'artifact', 'draft-plan', 'plan', 'answer', 'resume', 'replan', 'return-to-build', 'return-to-testing']);

export function diagnose(story, history) {
  const worker = story.worker;
  if (!worker || story.phase === 'closed' || waitsOnSomebody(story)) return null;
  let failures = 0;
  let stalls = 0;
  let last = Date.parse(worker.turn?.at);
  for (const event of history) {
    if (event.worker?.id !== worker.id) continue;
    if (event.type === 'assign-worker') break;
    if (progress.has(event.type) && event.by !== 'jarvis') {
      if (Date.parse(event.at) > last) last = Date.parse(event.at);
      break;
    }
    if (stallOf(event, worker.id)) stalls++;
    else if (event.type === 'turn-ended' && event.worker.lastTurn?.outcome === 'ended') break;
    else if (event.type === 'turn-ended' && ['failed', 'lost'].includes(event.worker.lastTurn?.outcome)) failures++;
  }
  if (worker.turn) {
    return { quietSince: last };
  }
  if (failures + stalls < 2) return null;
  return { failures, stalls };
}

export function healthMessage(result, now = Date.now()) {
  if (!result) return null;
  const { quietSince, failures, stalls } = result;
  if (quietSince !== undefined) {
    return now - quietSince >= 15 * 60000 ? 'No recorded progress for 15 minutes. Check the worker log before retrying.' : null;
  }
  return (failures + stalls) + ' turns without progress (' + failures + ' failed or lost, ' + stalls + ' stalled). Inspect the log and resolve the cause before retrying.';
}
