import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { seedScout } from '../e2e/scout-story.mjs';
import { phaseTiers as preflightTiers } from '../skills/ai-sdlc-setup/scripts/preflight.mjs';
import { phaseTiers } from './roles.mjs';
import { openStore } from './store.mjs';

function created(t) {
  const directory = mkdtempSync(join(tmpdir(), 'planning-start-'));
  const path = join(directory, 'stories.db');
  const store = openStore(path);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  store.record({ story: 'new', key: 'create', type: 'create', title: 'New', detail: 'Brief.', branch: 'b', worktree: '/w', harness: 'Codex' });
  const story = () => store.snapshot()[0];
  const record = (type, input = {}) => store.record({ story: 'new', type, revision: story().revision, key: 'k' + story().revision, ...input });
  return { path, store, story, record };
}

test('a new story is in planning and takes its planner from draft to plan, with no handoff', t => {
  const { story, record } = created(t);
  assert.deepEqual([story().phase, story().startPhase], ['planning', 'planning']);
  record('assign-worker', { session: 'planner-1' });
  const assignment = story().worker.id;
  assert.throws(() => record('handoff', { assignment, detail: 'Pack.' }), { status: 409 });
  record('release-worker', { assignment, detail: 'Idle.' });
  assert.throws(() => record('handoff', { detail: 'Pack.' }), /The story is in planning, which has no handoff\./);
  record('assign-worker', { session: 'planner-2' });
  record('draft-plan', { assignment: story().worker.id, detail: 'Draft.' });
  record('question', { assignment: story().worker.id, question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 });
  record('answer', { question: 'scope', answer: 0 });
  record('release-worker', { assignment: story().worker.id, detail: 'Plan ready.' });
  record('plan', { comparison: false, detail: 'Plan.' });
  assert.equal(story().phase, 'approval');
});

test('a story already in scout still takes its scout worker to planning', t => {
  const { path, story, record } = created(t);
  seedScout(path, 'new');
  assert.equal(story().phase, 'scout');
  record('assign-worker', { session: 'scout-1' });
  record('release-worker', { assignment: story().worker.id, detail: 'Pack registered.' });
  record('handoff', { detail: 'Context pack ready.' });
  assert.equal(story().phase, 'planning');
});

test('scouting runs on the standard tier in the Command Center and in preflight', () => {
  assert.deepEqual([phaseTiers.scout, preflightTiers.scout], ['standard', 'standard']);
});
