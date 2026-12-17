import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { jarvisTable } from '../mission-console/lifecycle-model.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

const phaseNine = 'When `story.retro.mergedAt` is set, land repository lessons in a lesson PR and record `lesson-pr` with its URL. The first one in the story\'s repository goes on the story\'s branch, reset to `origin/main`, when the host deleted that branch on merge; any other gets its own worktree, recorded with the PR. Report replies you post on a lesson PR in `activity` with `posted` and its `url`. A follow-up story or an update to another story goes in the lessons, not in a lesson PR.';

const files = [
  'skills/ai-sdlc/SKILL.md',
  'skills/jarvis/SKILL.md',
  'skills/jarvis/RUNBOOK.md',
  'skills/jarvis/BACKGROUND.md',
  'mission-console/README.md',
  'e2e/README.md',
  '.agents/skills/verify-story-lifecycle/SKILL.md',
];

test('ai-sdlc phase 9 tells the retro worker to land lessons in a lesson PR and record it', () => {
  assert.ok(read('skills/ai-sdlc/SKILL.md').includes(phaseNine));
});

for (const file of files) {
  test(file + ' names the lessons phase and the lesson-pr event', () => {
    const text = read(file);
    assert.match(text, /`lessons`/, 'the phase `lessons`');
    assert.match(text, /`lesson-pr`/, 'the event `lesson-pr`');
  });
}

for (const file of ['skills/jarvis/SKILL.md', 'skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md']) {
  test(file + ' says the closing handoff of a merged retro moves the story to lessons when it recorded a lesson PR, and that the closing handoff from lessons closes it', () => {
    const text = read(file);
    assert.match(text, /moves the story to `lessons` when it recorded a lesson PR/);
    assert.match(text, /from `lessons`/);
  });
}

for (const file of ['skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md']) {
  test(file + ' covers a lesson PR closed unmerged, a lesson PR the worker did not record, and the worker that answers a lesson PR comment', () => {
    const text = read(file);
    assert.match(text, /closed unmerged/i, 'the owner question on a lesson PR closed unmerged');
    assert.match(text, /record `lesson-pr`/i, 'Jarvis recording a lesson PR the worker missed');
    assert.match(text, /retro worker/i, 'the worker started for lesson PR feedback');
  });
}

test('the Jarvis phase table has a retro row that lists retro and lessons, and names lesson-pr and the handoff', () => {
  const table = jarvisTable(read('skills/jarvis/SKILL.md'));
  const row = table.find(item => item.phases.includes('lessons'));
  assert.ok(row, 'no Jarvis phase table row lists `lessons`');
  assert.ok(row.row.startsWith('9.'), 'lessons is not in the 9. Retro row: ' + row.row);
  assert.ok(row.phases.includes('retro'));
  for (const type of ['lesson-pr', 'handoff']) assert.ok(row.events.includes(type), 'the retro row does not name ' + type);
});
