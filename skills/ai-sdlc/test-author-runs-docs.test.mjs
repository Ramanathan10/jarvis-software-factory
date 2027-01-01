import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const lines = path => readFileSync(new URL(path, root), 'utf8').split(/\r?\n/);
const lineStarting = (path, start) => {
  const line = lines(path).find(candidate => candidate.startsWith(start));
  assert.ok(line, `${path} lacks the line that starts "${start}"`);
  return line;
};

const rule = 'The test author runs the new and changed tests, the existing tests that read the files the change touches, and the end-to-end scenarios it added or changed. It leaves the rest of the test suite and every other end-to-end scenario to the later phases, with one exception: when the change breaks tests too widely to list them by reading, it may run the full test suite once each time the story is in testing, and after that it reruns only the tests that failed and the ones it edited. When it changes a file that end-to-end scenarios share and none of the scenarios it edited uses the changed part, it also runs one that does; running every scenario is left to publishing, under Affected final checks. The testing handoff names the tests and scenarios that ran, why the full suite ran when it did, and each test it could not run in this phase, so gates or publishing covers it. These limits change neither the red each new test shows nor what gates, publishing and CI run.';

test('section 2 limits what the test author runs, right after the red run', () => {
  const section = lines('skills/ai-sdlc/SKILL.md').join('\n').split('\n## 2. Test-first handoff\n')[1].split('\n## 3. Implement\n')[0];
  const paragraphs = section.trim().split('\n\n');
  const red = paragraphs.findIndex(paragraph => paragraph.startsWith('Run the focused tests against the unchanged implementation'));
  assert.notEqual(red, -1, 'section 2 lacks the red run');
  assert.equal(paragraphs[red + 1], rule);
});

test('step 5 of the e2e guide points to section 2 for what a test author runs', () => {
  const step = lineStarting('e2e/README.md', '5. Run it against the unfixed code');
  assert.ok(step.endsWith(" What a story's test author runs is in `2. Test-first handoff` of the `ai-sdlc` skill."), 'step 5 does not end with the pointer');
});

test('the before-committing rule in AGENTS.md points a test author to section 2', () => {
  const bullet = lineStarting('AGENTS.md', '- Run `node affected-tests.mjs` before committing.');
  assert.ok(bullet.startsWith("- Run `node affected-tests.mjs` before committing. A story's test author runs what `2. Test-first handoff` of `ai-sdlc` names instead. "), 'the before-committing sentence is not followed by the pointer');
});

test('the end-to-end bullet in AGENTS.md points to section 2 for what to run while writing tests', () => {
  const bullet = lineStarting('AGENTS.md', '- A change to how workers start, how decisions reach them, or how Jarvis is woken');
  assert.ok(bullet.endsWith(' What to run while writing tests is in `2. Test-first handoff` of `ai-sdlc`.'), 'the end-to-end bullet does not end with the pointer');
});
