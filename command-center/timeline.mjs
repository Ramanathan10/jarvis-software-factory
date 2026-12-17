const OPEN = Infinity;

const ordered = events => [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

const monotone = list => {
  let time = -Infinity;
  let at = null;
  return list.map(event => {
    const next = Date.parse(event.at);
    if (next > time) { time = next; at = event.at; }
    return { event, time, at };
  });
};

const workerIntervals = list => {
  const turned = new Set(list.filter(item => item.event.type === 'turn-started').map(item => item.event.worker?.id));
  const intervals = [];
  const after = (from, test) => list.slice(from + 1).find(item => test(item.event));
  list.forEach((item, index) => {
    const { event } = item;
    const id = event.worker?.id;
    if (event.type === 'turn-started') {
      const next = list.findIndex((other, at) => at > index && other.event.type === 'turn-started' && other.event.worker?.id === id);
      const bound = next < 0 ? list.length : next;
      const ended = list.slice(index + 1, bound).find(other => other.event.type === 'turn-ended' && other.event.worker?.id === id);
      const released = after(index, each => each.type === 'release-worker' && each.worker?.id === id);
      const assigned = after(index, each => each.type === 'assign-worker');
      const stop = ended ?? released ?? assigned;
      intervals.push([item.time, stop ? stop.time : OPEN]);
    } else if (event.type === 'assign-worker' && !turned.has(id)) {
      const released = after(index, each => each.type === 'release-worker' && each.worker?.id === id);
      const assigned = after(index, each => each.type === 'assign-worker');
      const stop = released ?? assigned;
      intervals.push([item.time, stop ? stop.time : OPEN]);
    } else if (event.type === 'jarvis-turn-started') {
      const ended = after(index, each => each.type === 'jarvis-turn-ended');
      intervals.push([item.time, ended ? ended.time : OPEN]);
    }
  });
  return intervals;
};

export function timelineOf(events) {
  if (!events?.length) return null;
  const list = monotone(ordered(events));
  const start = list[0].at;
  const merged = list.find(item => item.event.type === 'merged');
  const endTime = merged ? merged.time : OPEN;
  const intervals = workerIntervals(list);
  let asked = 0;
  const samples = [];
  for (const item of list) {
    const { event } = item;
    if (event.type === 'question') asked++;
    if (event.type === 'answer') asked--;
    if (item.time >= endTime) continue;
    const waiting = event.phase === 'approval' || asked > 0;
    const working = intervals.some(([from, to]) => from <= item.time && item.time < to);
    const sample = { phase: event.phase, at: item.at, time: item.time, kind: waiting ? 'waiting' : working ? 'working' : 'idle' };
    if (samples.at(-1)?.time === item.time) samples[samples.length - 1] = sample;
    else samples.push(sample);
  }
  const steps = [];
  for (const sample of samples) {
    if (steps.at(-1)?.phase !== sample.phase) steps.push({ phase: sample.phase, at: sample.at, parts: [] });
    const parts = steps.at(-1).parts;
    if (parts.at(-1)?.kind !== sample.kind) parts.push({ kind: sample.kind, at: sample.at });
  }
  return { start, end: merged ? merged.at : null, steps };
}
