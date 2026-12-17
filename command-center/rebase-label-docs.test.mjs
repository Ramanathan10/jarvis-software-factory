import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const says = (file, words) => assert.ok(read(file).includes(words), file + ' does not say: ' + words);

for (const file of ['skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md']) {
  test(file + ' says a rebase label is not a merge conflict and keeps the by-hand check', () => {
    says(file, 'staff the implementer');
    says(file, 'A `pr-observed` that says Rebase and merge would conflict is not a merge conflict and does not wake you: when the owner asks, tell them to use the method it names.');
    says(file, 'When the owner reports conflicts that Hawkeye did not observe and the PR\'s `mergeable` is clean, which happens while GitHub is still computing');
  });
}

test('the Jarvis phase table says a rebase label is not a merge conflict, in plain words', () => {
  const row = read('skills/jarvis/SKILL.md').split('\n').find(line => line.startsWith('| 8. Pull request |'));
  assert.ok(row.includes('a Hawkeye observation that says Rebase and merge would conflict is not a merge conflict: tell the owner to use the method it names'), row);
});

test('the console reference says how the rebase answer is read, stored and shown', () => {
  const file = 'mission-console/README.md';
  says(file, 'It reads mergeability from GitHub\'s `mergeable` and `mergeStateStatus`, and whether Rebase and merge would conflict from `canBeRebased` and the repository\'s allowed merge methods, ');
  says(file, 'On an open GitHub PR that merges cleanly, the observation may also carry `rebase`: `clean`, or `conflicting` with `safe` (`squash` or `merge`); the card says "Rebase and merge would conflict: use Squash and merge", with no wake and no block. A repository that allows only Rebase and merge reports it as `merge: conflicting`.');
});

test('the end-to-end guide lists the rebase scenario and what the stand-in answers', () => {
  const lines = read('e2e/README.md').split('\n');
  const at = lines.findIndex(line => line.startsWith('| `conflict-on-ready-pr` |'));
  assert.ok(lines[at + 1].startsWith('| `rebase-conflict-on-ready-pr` |'), lines[at + 1]);
  assert.ok(lines[at].includes('The stand-in takes per-PR checks, `mergeable`, `mergeStateStatus` and `canBeRebased`, and the repository\'s allowed merge methods, defaulting to clean, and answers the watcher\'s review query.'), lines[at]);
});
