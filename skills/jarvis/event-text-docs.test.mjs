import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const runbook = readFileSync(new URL('./RUNBOOK.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('workers write the text an event carries with file tools, not script string literals', () => {
  assert.match(runbook, /Build the JSON in a file or with `JSON\.stringify`, with forward slashes in paths\. Write and change the text an event carries, such as a plan, spec or question, with the Write and Edit tools, never inside a script's string literal, where `\\n`, `\\r` and `\\t` become control characters\./);
});
