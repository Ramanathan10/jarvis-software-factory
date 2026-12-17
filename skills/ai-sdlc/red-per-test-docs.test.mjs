import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('a test that needs no new export shows its own red in a file that loads on the base', () => {
  assert.ok(skill.includes("A test file that imports a name the base does not export fails to load on the base, so none of its tests runs there: the load failure shows the missing export, not any test's own red. A test that needs no new export, such as one that spawns the program, imports it or reads a document, goes in a file that loads on the base, and each such test shows its own failure there."));
});

test('a test of joined output gives the list at least two items', () => {
  assert.ok(skill.includes('A test of output that joins a list, such as a summary or failure line, gives the list at least two items: with one, a mutant of the separator survives.'));
});
