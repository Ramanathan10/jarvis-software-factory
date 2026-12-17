import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const background = readFileSync(new URL('./BACKGROUND.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('background Jarvis records comparison-choice instead of staffing it', () => {
  assert.match(background, /Then staff that phase's role\. `comparison-choice` has none, and only a story approved before the choice moved to the plan reaches it: record it with the answer the profile or approved spec gives, as the Jarvis phase table says, then staff the phase it moves to\./);
});
