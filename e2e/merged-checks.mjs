export const PR = 'https://github.com/example/repo/pull/9';
export const HEAD = 'd'.repeat(40);

export const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();

export const runLink = name => 'https://github.com/example/repo/actions/runs/' + encodeURIComponent(name);

export const check = (name, state, endedAt) => ({ name, url: runLink(name), state, id: name, ...(endedAt ? { endedAt } : {}) });

export const merged = (followed, mergedAt = ago(5), head = HEAD) => ({ head, status: 'merged', failedCount: 0, failures: [], mergedAt, followed });

export function writer(store, story) {
  return (type, input = {}) => {
    const { revision } = store.handover(story).story;
    return store.record({ story, type, revision, key: story + '-' + type + '-' + revision, ...input });
  };
}

export function toPublished(record, url = PR) {
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'node --test' });
  record('handoff', { detail: 'Verified green.', command: 'node --test' });
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'stryker' });
  record('handoff', { detail: 'Review passed.' });
  record('pr-opened', { url });
}

export function closeMerged(record) {
  record('retro-start', { detail: 'Review lessons.' });
  record('handoff', { detail: 'Lessons recorded.' });
  record('merged', { detail: 'Merged at 1234abc.' });
}
