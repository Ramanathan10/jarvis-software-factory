import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('a test whose result matches the no-input result puts its input in place before building the reader', () => {
  assert.ok(skill.includes("When a test's expected result is the same as with no input at all, such as a corrupt file loading as empty, the test puts its input in place before it builds the code that reads it, or asserts something only reading that input causes. Built first, the code reads a missing input and the test passes without reaching the case it names."));
});
