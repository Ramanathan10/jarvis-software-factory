import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const section = (path, heading) => {
  const after = read(path).split('\n' + heading + '\n')[1];
  assert.ok(after, path + ' has "' + heading + '"');
  return after.split(/\n#{2,3} /)[0].trim();
};
const testLevels = () => read('skills/ai-sdlc/references/plan-template.md')
  .split('\n## Test level\n').slice(1).map(after => after.trim().split('\n')[0]);
const gate = 'the full quick gate as its command marked "run by the gates stage (phase 4)" (the implementer runs only what `3. Implement` of `ai-sdlc` says), and each local final check the profile lists to run in publishing';

test('the Feature Test level names the full quick gate as run by the gates stage', () => {
  assert.equal(testLevels()[0], 'The level chosen and why, the tests to write first, the focused commands, ' + gate + ' (end-to-end or functional checks that run on this machine) as its exact command, in full; publishing narrows it under Affected final checks. A story that changes only text, such as skills or docs, still gets a red test on the text it adds.');
});

test('the Bug Test level names the full quick gate as run by the gates stage', () => {
  assert.equal(testLevels()[1], 'The failing test that reproduces the bug, the focused commands, ' + gate + ' as its exact command, in full; publishing narrows it under Affected final checks. A bug fixed only in text still gets a red test on the text it adds.');
});

test('phase 3 leaves the full suite to phase 4 and final checks to publishing, whatever the spec names', () => {
  const implement = section('skills/ai-sdlc/SKILL.md', '## 3. Implement');
  assert.ok(implement.includes('Run the focused tests, then the tests of the files you changed. Leave the full suite to phase 4, which runs it on the same head, and the local final checks, such as an end-to-end run, to publishing, even when the spec or context pack names their commands. Before handing off,'), implement);
});

test('the runbook describes both of Claude Code\'s notes', () => {
  const runbook = read('skills/jarvis/RUNBOOK.md');
  assert.ok(runbook.includes('Claude Code\'s notes tell the worker to pass `run_in_background: false` when it starts a subagent, because a headless turn that ends stops a background subagent, and to start a command that can run longer than 10 minutes in the background with a timeout long enough for it, up to 7200000 ms. Codex has no notes'), 'RUNBOOK.md describes both notes');
});

test('AGENTS.md leaves the run before a commit to phase 4 in a story', () => {
  const agents = read('AGENTS.md');
  assert.ok(agents.includes('- Outside a story, run `node affected-tests.mjs` before committing. In a story, phase 4 runs it, and no earlier commit waits for it. It runs each test file'), 'AGENTS.md says no earlier commit in a story waits for the run');
});
