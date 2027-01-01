import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from './mission-console/store.mjs';

export function setup(t, id = 'p') {
  const directory = mkdtempSync(join(tmpdir(), 'probe-'));
  const path = join(directory, 'stories.db');
  const stores = [];
  t.after(() => {
    stores.forEach(store => store.close());
    rmSync(directory, { recursive: true, force: true });
  });
  const open = () => { const store = openStore(path); stores.push(store); return store; };
  const store = open();
  store.record({ story: id, key: id + '-create', type: 'create', title: 'T', detail: 'Brief.', branch: 'b', worktree: '/w', harness: 'Codex' });
  let n = 0;
  const story = () => store.snapshot().find(item => item.id === id);
  const record = (type, input = {}) => store.record({ story: id, type, revision: story().revision, key: id + '-k' + n++, ...input });
  const toReview = () => {
    record('plan', { comparison: false, detail: 'Plan.' });
    record('approve');
    record('handoff', { detail: 'Tests ready.' });
    record('handoff', { detail: 'Red.', command: 'npm test' });
    record('handoff', { detail: 'Green.', command: 'npm test' });
    record('handoff', { detail: 'Gates.', command: 'npm run lint' });
    record('handoff', { detail: 'Mutation.', command: 'npx stryker run' });
  };
  const raw = work => { const db = new DatabaseSync(path); try { return work(db); } finally { db.close(); } };
  return { store, story, record, toReview, raw, open, id, path };
}
