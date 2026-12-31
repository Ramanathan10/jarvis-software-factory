import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createConsoleService } from '../command-center/console-service.mjs';
import { openStore } from '../mission-console/store.mjs';

export function seedScout(dbPath, story) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('BEGIN IMMEDIATE');
    const state = JSON.parse(db.prepare('SELECT state FROM stories WHERE id = ?').get(story).state);
    state.phase = 'scout';
    delete state.startPhase;
    db.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), story);
    const rows = db.prepare('SELECT rowid AS row, event FROM events WHERE story = ?').all(story);
    for (const { row, event } of rows) {
      const parsed = JSON.parse(event);
      if (parsed.type === 'create') db.prepare('UPDATE events SET event = ? WHERE rowid = ?').run(JSON.stringify({ ...parsed, phase: 'scout' }), row);
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

const seedingCreates = (target, method, dbPath) => {
  const original = target[method];
  target[method] = (input, ...rest) => {
    const result = original(input, ...rest);
    if ((method === 'createStory' || input.type === 'create') && result.revision === 1) seedScout(dbPath, input.story);
    return result;
  };
  return target;
};

export function openScoutStore(dbPath, ...rest) {
  if (dbPath !== ':memory:') return seedingCreates(openStore(dbPath, ...rest), 'record', dbPath);
  const folder = mkdtempSync(join(tmpdir(), 'scout-story-'));
  const file = join(folder, 'stories.sqlite');
  const store = seedingCreates(openStore(file, ...rest), 'record', file);
  const close = store.close;
  store.close = () => {
    close();
    rmSync(folder, { recursive: true, force: true });
  };
  return store;
}

export const createScoutService = (options, ...rest) => seedingCreates(createConsoleService(options, ...rest), 'createStory', options.dbPath);
