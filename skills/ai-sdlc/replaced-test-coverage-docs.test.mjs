import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('a plan that removes a test because another covers it maps each removed assertion to its replacement', () => {
  assert.match(skill, /each route gets a test\. When it removes or replaces a test or check because another covers it, list each assertion the removed one makes beside the assertion or acceptance criterion that takes it over, and keep the old check where none does\. Before presenting the plan for approval/);
});
