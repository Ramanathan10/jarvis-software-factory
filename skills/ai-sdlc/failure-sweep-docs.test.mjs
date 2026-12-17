import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('review checks every call before a step the code must reach in the same round', () => {
  assert.ok(skill.includes('When a finding is one path that skips a step the code must reach, such as a kill, a release or a cleanup, or that waits before it with no time limit, check every call before that step for a throw, a rejection and a wait that never ends in the same round, and propose the fix that closes them all, not only the call the finding names.'));
});

test('a faked external command failure is built from a real failing run', () => {
  assert.ok(skill.includes('A test that fakes the failure of an external command, such as a subprocess that exits non-zero or times out, builds the fake from what a real failing run of that command returned: its error message, exit code, killed flag, signal, and stderr with its line endings. A failure written by hand, such as one line of stderr and an error message without the command line, passes code that mishandles the real one.'));
});
