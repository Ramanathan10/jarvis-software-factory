const MINUTE = 60000;
const kindNames = [['working', 'agents working'], ['waiting', 'waiting on you'], ['idle', 'idle']];

export const duration = ms => {
  if (ms <= 0) return '0m';
  if (ms < MINUTE) return '<1m';
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
  return Math.floor(minutes / 1440) + 'd ' + Math.floor((minutes % 1440) / 60) + 'h';
};

const sum = (parts, kind) => parts.filter(part => !kind || part.kind === kind).reduce((total, part) => total + part.length, 0);

export const measure = (timeline, now) => {
  const stop = timeline.end ? Date.parse(timeline.end) : now;
  const steps = timeline.steps.map((step, index) => {
    const edge = index + 1 < timeline.steps.length ? Date.parse(timeline.steps[index + 1].at) : stop;
    const parts = step.parts.map((part, at) => {
      const next = at + 1 < step.parts.length ? Date.parse(step.parts[at + 1].at) : edge;
      return { kind: part.kind, at: part.at, length: Math.max(0, next - Date.parse(part.at)) };
    });
    const kinds = Object.fromEntries(kindNames.map(([kind]) => [kind, sum(parts, kind)]));
    return { phase: step.phase, at: step.at, length: sum(parts), kinds, parts };
  });
  const kinds = Object.fromEntries(kindNames.map(([kind]) => [kind, steps.reduce((total, step) => total + step.kinds[kind], 0)]));
  return { total: steps.reduce((total, step) => total + step.length, 0), kinds, steps };
};

export const share = (part, total) => {
  if (total <= 0) return '';
  const percent = Math.floor(part * 100 / total);
  return part > 0 && percent < 1 ? '<1%' : percent + '%';
};

export const totalsText = measured => {
  const percent = share(measured.kinds.waiting, measured.total);
  return duration(measured.total) + ' total · ' + duration(measured.kinds.waiting) + ' waiting on you' + (percent ? ' (' + percent + ')' : '');
};

export const stepText = (label, step) => {
  const kinds = kindNames.filter(([kind]) => step.kinds[kind] > 0).map(([kind, name]) => name + ' ' + duration(step.kinds[kind]));
  return label + ' ' + duration(step.length) + (kinds.length ? ': ' + kinds.join(', ') : '');
};

export const nextIndex = (key, index, count) => {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowRight') return Math.min(index + 1, count - 1);
  if (key === 'ArrowLeft') return Math.max(index - 1, 0);
  return index;
};
