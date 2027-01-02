import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { documentTypes, mediaTypes } from '../mission-console/media.mjs';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { isMain } from '../mission-console/is-main.mjs';
import { openStore } from '../mission-console/store.mjs';

function safe(request) {
  if (request.type === 'complete-cleanup') throw new Error('Erased events cannot be replayed.');
  return request;
}

export function capture(path, story) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare('SELECT request, event FROM events WHERE story = ? ORDER BY seq').all(story);
    if (!rows.length) throw new Error('No recorded story.');
    return rows.map(({ request, event }) => {
      const { phase, revision, type } = JSON.parse(event);
      if (!phase) throw new Error('Erased history cannot be replayed.');
      return { request: safe(JSON.parse(request)), expect: { phase, revision, type } };
    });
  } finally {
    db.close();
  }
}

export function replay(steps) {
  if (!Array.isArray(steps) || !steps.length) throw new Error('Supply recorded interactions.');
  const scouted = new Set(steps.filter(({ request, expect }) => request?.type === 'create' && expect?.phase === 'scout')
    .map(({ request }) => request.story));
  const unthreaded = request => request?.type === 'return-to-build' &&
    (request.threads === undefined || request.threads.some?.(item => item?.outcome === 'to-build' && item.path !== undefined && item.thread === undefined));
  const beforeOwedReplies = new Set(steps.filter(({ request, expect }) => !expect?.reject && unthreaded(request)).map(({ request }) => request.key));
  const store = openStore(':memory:', { reviewRoundLimit: () => 3, startsInScout: story => scouted.has(story),
    owesReplies: request => !beforeOwedReplies.has(request.key) });
  const failures = [];
  const recorded = new Map();
  const files = new Map();
  let folder;
  function local(request) {
    if (request.type !== 'artifact') return safe(request);
    const ext = win32.extname(request.path).toLowerCase();
    if (!Object.hasOwn(request.kind === 'document' ? documentTypes : mediaTypes, ext)) throw new Error('Unsupported evidence type.');
    if (!files.has(request.path)) {
      folder ??= mkdtempSync(join(tmpdir(), 'story-replay-'));
      const file = join(folder, String(files.size) + ext);
      writeFileSync(file, 'Replay placeholder', { flag: 'wx', mode: 0o600 });
      files.set(request.path, file);
    }
    return { ...request, path: files.get(request.path) };
  }
  try {
    for (const [index, { request, expect }] of steps.entries()) {
      try {
        const result = store.record(local(request));
        if (result.unchanged) {
          if (expect?.unchanged !== true || Object.keys(expect).length !== 1) {
            failures.push({ step: index + 1, expect, actual: { unchanged: true } });
          }
          continue;
        }
        if (!result.replayed) {
          const event = store.handover(request.story).story.events.find(item => item.seq === result.seq);
          if (!event) throw new Error('Missing recorded event.');
          recorded.set(result.seq, { phase: event.phase, revision: event.revision, type: event.type });
        }
        const actual = { ...recorded.get(result.seq),
          pending: store.pendingFor(request.story).map(event => event.type), replayed: !!result.replayed };
        if (!expect?.phase || !Object.entries(expect).every(([key, value]) => Object.hasOwn(actual, key) && JSON.stringify(actual[key]) === JSON.stringify(value))) {
          failures.push({ step: index + 1, expect, actual });
        }
      } catch (error) {
        if (!expect?.reject || expect.reject !== error.message) failures.push({ step: index + 1, error: error.message });
      }
    }
    return { total: steps.length, passed: steps.length - failures.length, failures };
  } finally {
    store.close();
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  const [action, path, story, output] = process.argv.slice(2);
  if (action === 'capture' && output && process.argv.length === 6) {
    writeFileSync(output, JSON.stringify(capture(path, story), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  } else if (action === 'run' && path && process.argv.length === 4) {
    const score = replay(JSON.parse(readFileSync(path, 'utf8')));
    console.log(JSON.stringify(score, null, 2));
    if (score.failures.length) process.exitCode = 1;
  } else {
    console.error('Usage: node evals/replay.mjs capture DATABASE STORY OUTPUT or run RECORDING');
    process.exitCode = 1;
  }
}
