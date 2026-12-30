import { timelineOf } from './timeline.mjs';

const returns = new Set(['plan-feedback', 'return-to-build', 'return-to-testing', 'replan']);

export function measuredTimeline(events, rate = process.env.SF_WORKER_USD_PER_HOUR) {
  const timeline = timelineOf(events);
  if (!timeline) return null;
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  let completedMs = 0;
  let completed = 0;
  let started = 0;
  let rework = 0;
  let failures = 0;
  let reported = null;
  const active = new Map();
  for (const event of ordered) {
    if (event.type === 'merged') break;
    if (returns.has(event.type)) rework++;
    if (event.type === 'activity') {
      const amount = /^Story cost USD ([0-9]{1,9}(?:\.[0-9]{1,6})?)$/.exec(event.detail);
      if (amount) reported = Number(amount[1]);
    }
    const id = event.worker?.id;
    if (!id) continue;
    if (event.type === 'turn-started') {
      active.set(id, Date.parse(event.at));
      started++;
    }
    if (event.type === 'turn-ended') {
      if (['failed', 'lost'].includes(event.worker.lastTurn?.outcome)) failures++;
      const elapsed = Date.parse(event.at) - active.get(id);
      if (event.worker.lastTurn?.outcome !== 'lost' && Number.isFinite(elapsed) && elapsed >= 0) {
        completedMs += elapsed;
        completed++;
      }
      active.delete(id);
    }
  }
  const hourly = /^\d{1,6}(?:\.\d{1,6})?$/.test(rate) ? Number(rate) : null;
  const estimate = hourly !== null && completed ? completedMs * hourly / 3600000 : null;
  return { ...timeline, metrics: { started, completed, completedMs, failures, rework, reported, estimate } };
}
