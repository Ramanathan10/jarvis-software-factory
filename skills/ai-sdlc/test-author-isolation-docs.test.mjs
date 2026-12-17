import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const section = skill.split('## 2. Test-first handoff ')[1].split(' ## 3. Implement ')[0];

test('the spec is built from a file no other session writes and checked before it is committed', () => {
  assert.ok(section.includes("Build the spec from this story's own handover. Read it into a file no other session writes, such as the session's scratchpad or a fresh `mkdtemp` folder, never a fixed name in the shared temp folder: workers on other stories run at the same time and overwrite it. Before committing, check that the spec's title and `Spec:` line name this story."));
});

test('a child process given its own environment hides the code under test from mutation testing', () => {
  assert.ok(section.includes("A test that runs the code under test in a child process with an environment it builds itself hides that code from mutation testing: the mutation tool marks the active mutant in an environment variable, such as StrykerJS's `__STRYKER_ACTIVE_MUTANT__`, and the child runs unmutated code. Call the code in process, or pass that variable to the child."));
});
