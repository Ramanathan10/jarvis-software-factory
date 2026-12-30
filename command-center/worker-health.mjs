import { waitsOnSomebody, stallOf } from './supervisor.mjs';

const progress = new Set(['handoff', 'activity', 'artifact', 'draft-plan', 'plan', 'answer', 'resume', 'replan', 'return-to-build', 'return-to-testing']);

export function diagnose(story, history) {
  const worker = story.worker;
  if (!worker || story.phase === 'closed' || waitsOnSomebody(story)) return null;
  let failures = 0;
  let stalls = 0;
  let tentative = null;
  let last = Date.parse(worker.turn?.at);
  for (const event of history) {
    if (event.worker?.id !== worker.id) continue;
    if (event.type === 'assign-worker') break;
    if (progress.has(event.type) && event.by !== 'jarvis') {
      if (tentative === 'stall') stalls--;
      if (tentative === 'failure') failures--;
      if (Date.parse(event.at) > last) last = Date.parse(event.at);
      break;
    }
    if (event.type === 'turn-started') tentative = null;
    if (event.type !== 'turn-ended') continue;
    if (stallOf(event, worker.id)) {
      stalls++;
      tentative = 'stall';
    } else if (['failed', 'lost'].includes(event.worker.lastTurn?.outcome)) {
      failures++;
      tentative = 'failure';
    } else break;
  }
  if (!worker.turn && failures + stalls < 2) return null;
  return { failures, stalls, quietSince: last };
}

export function healthMessage(result, now = Date.now()) {
  if (!result) return null;
  const { quietSince, failures, stalls } = result;
  const messages = [];
  if (failures + stalls >= 2) messages.push((failures + stalls) + ' turns without progress (' + failures + ' failed or lost, ' + stalls + ' stalled). Inspect the log and resolve the cause before retrying.');
  if (now - quietSince >= 15 * 60000) messages.push('No recorded progress for 15 minutes. Check the worker log before retrying.');
  return messages.join(' ') || null;
}
