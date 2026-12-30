import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('a plan that rewrites a rule maps each case the old wording handled to the new wording', () => {
  assert.match(skill, /When it rewrites a rule in a skill or doc, list each case the old wording handled, including those it covered without naming them, beside the new wording that handles it, and keep the old wording for any case none does\./);
});
