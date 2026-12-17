import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('ADR 0031 records that a worker is assigned before its program starts, and ADR 0004 points to it', () => {
  const adr = new URL('../docs/adr/0031-a-worker-is-assigned-before-its-program-starts.md', import.meta.url);
  assert.ok(existsSync(adr), 'ADR 0031 does not exist');
  assert.match(readFileSync(adr, 'utf8'), /^# .*assigned before/im);
  assert.ok(read('docs/adr/0004-how-a-worker-program-is-started.md').includes('A worker is assigned before its program starts; see ADR 0031.'));
});

test('the files that restate how a worker is assigned say the assignment comes before the program starts', () => {
  assert.ok(read('.agents/skills/verify-story-lifecycle/SKILL.md').includes('`assign-worker` may be provisional; `worker-session` fills the session once.'));
  assert.ok(read('mission-console/README.md').includes('`assign-worker` takes `session`, or `provisional: true` for Codex; `worker-session` takes `assignment` and `session`.'));
  assert.ok(read('e2e/README.md').includes('The daemon assigns a worker\'s session before its program starts.'));
  assert.ok(read('skills/jarvis/RUNBOOK.md').includes('the daemon records the assignment before the worker starts.'));
  assert.ok(read('skills/ai-sdlc/SKILL.md').includes('An assignment for your role with its session pending is yours.'));
});

test('the dashboard shows a worker with no session as pending, not as undefined', () => {
  const source = read('mission-console/console.mjs');
  assert.ok(source.includes('Session pending'));
  assert.doesNotMatch(source, /' Session ' \+ story\.worker\.session \+ '\.'/);
});
