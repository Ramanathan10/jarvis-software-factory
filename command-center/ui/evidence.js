const imageTypes = new Set(['png', 'jpg', 'jpeg', 'webp']);
const videoTypes = new Set(['mp4', 'webm']);
const textTypes = new Set(['md', 'json', 'txt']);
const summary = /^\s*(before[\s-]+and[\s-]+after|after\s+versus)/i;
const captioned = /^\s*(before|after)\b/i;
const LIMIT = 2000;

const parts = path => String(path ?? '').replace(/\\/g, '/').split('/');
const extensionOf = path => {
  const name = parts(path).pop();
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
};

export const captureType = artifact => {
  const extension = extensionOf(artifact.path);
  if (imageTypes.has(extension)) return 'image';
  if (videoTypes.has(extension)) return 'video';
  return artifact.kind === 'document' && textTypes.has(extension) ? 'text' : null;
};

export const sideOf = artifact => {
  if (artifact.kind === 'before' || artifact.kind === 'after') return artifact.kind;
  const caption = artifact.caption ?? '';
  if (summary.test(caption)) return null;
  const match = captioned.exec(caption);
  return match ? match[1].toLowerCase() : null;
};

const tidy = text => text.toLowerCase().replace(/before|after/g, '').replace(/[-_. ]+/g, '-').replace(/^-+|-+$/g, '');

const keyOf = (artifact, type) => {
  const segments = parts(artifact.path);
  const file = segments.pop();
  const dot = file.lastIndexOf('.');
  return [type, tidy(segments.pop() ?? ''), tidy(dot < 0 ? file : file.slice(0, dot))].join('|');
};

export const pairEvidence = artifacts => {
  const newest = new Map();
  artifacts.forEach((artifact, index) => newest.set(parts(artifact.path).join('/'), index));
  const kept = [...newest.values()].sort((a, b) => a - b);
  const slots = [];
  const documents = [];
  const groups = new Map();
  for (const index of kept) {
    const artifact = artifacts[index];
    const type = captureType(artifact);
    const side = sideOf(artifact);
    const capture = type === 'image' || type === 'video' || (type === 'text' && side);
    if (!capture) { documents.push(artifact); continue; }
    if (!side) { slots.push({ index, single: artifact }); continue; }
    const key = keyOf(artifact, type);
    if (!groups.has(key)) groups.set(key, { before: [], after: [] });
    groups.get(key)[side].push({ index, artifact });
  }
  for (const group of groups.values()) {
    const before = group.before.pop();
    const after = group.after.pop();
    const rest = [...group.before, ...group.after];
    if (before && after) slots.push({ index: Math.min(before.index, after.index), pair: { before: before.artifact, after: after.artifact } });
    else for (const one of [before, after]) if (one) rest.push(one);
    for (const one of rest) slots.push({ index: one.index, single: one.artifact });
  }
  slots.sort((a, b) => a.index - b.index);
  return {
    pairs: slots.filter(slot => slot.pair).map(slot => slot.pair),
    singles: slots.filter(slot => slot.single).map(slot => slot.single),
    documents,
  };
};

const linesOf = text => {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

export const lineDiff = (before, after) => {
  const a = linesOf(before);
  const b = linesOf(after);
  if (a.length > LIMIT || b.length > LIMIT) return null;
  const x = a.map(line => line.replace(/[ \t]+$/, ''));
  const y = b.map(line => line.replace(/[ \t]+$/, ''));
  const width = y.length + 1;
  const table = new Uint16Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { removed.push({ text: a[i++], removed: false }); added.push({ text: b[j++], added: false }); }
    else if (j >= y.length || (i < x.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) removed.push({ text: a[i++], removed: true });
    else added.push({ text: b[j++], added: true });
  }
  return { before: removed, after: added };
};
