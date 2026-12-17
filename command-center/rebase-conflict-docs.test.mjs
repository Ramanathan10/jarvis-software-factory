import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\s+/g, ' ');

for (const file of ['skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md']) {
  test(file + ' sends the owner to Squash and merge when only they see conflicts', () => {
    const text = read(file);
    assert.match(text, /conflicts that Hawkeye did not observe and the PR's `mergeable` is clean, which happens while GitHub is still computing whether the branch can be rebased, check which merge methods the repository allows\./);
    assert.match(text, /A branch that merged the default branch conflicts under Rebase and merge, because a rebase drops its merge commits\. Do not return to build; tell the owner to use Squash and merge\./);
  });
}
