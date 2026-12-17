import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('an owner answer that replaces approved text re-checks the acceptance criteria in the same turn', () => {
  assert.match(skill, /the review of the fix checks them all\. When an owner's answer replaces approved text, re-check every acceptance criterion and the reproduction against the new text in the same turn, and put any criterion it breaks in that question\. A finding whose fix/);
});
