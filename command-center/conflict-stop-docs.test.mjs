import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\s+/g, ' ');

const says = (file, sentence) => assert.ok(read(file).includes(sentence), file + ' does not say: ' + sentence);

test('the runbook states when the Command Center stops a worker for a conflict and what Jarvis does after', () => {
  const runbook = 'skills/jarvis/RUNBOOK.md';
  says(runbook, "The Command Center stops a running worker turn when its story's pull request starts conflicting in `ci`, `merge`, `publishing` or `pr-review`, then wakes Jarvis.");
  says(runbook, "Before the return from `pr-review`, withdraw each open `pr-` question with the detail `Merge conflict: asked again after the rebuild.`, omit `seen`, and quote each answer not yet acted on in the return's `detail`. Withdraw any other open question the stopped worker asked.");
  says(runbook, 'In that return, also send `threads` with one `to-build` entry for each answer not yet acted on that asks for a fix, including conversation comments without a thread id, so the publisher replies to them; with none, send no `threads`.');
  says(runbook, 'Fill each entry as PR review step 8 of the `pull-request` skill says (`author`, `comment`, `outcome`, `path`, `line` and `thread`).');
  says(runbook, "Take `thread` from the question prompt; when an older prompt lacks it, take it from the round's summary `document` artifact, or from the start of the `key` of the `prObservation.review.items` entry whose `url` is that thread's link, and never guess.");
  says(runbook, "When a thread's id cannot be found, send its entry without `path`, `line` and `thread`, start its `comment` with the thread's link, or its file and line when there is no link, and say in the return's `detail` that the publisher replies in that thread and resolves it.");
  says(runbook, "After a stopped turn, the return's `detail` also says: abort any unfinished merge or rebase and check for uncommitted changes and a leftover git lock first.");
});

test('PR review puts the thread id in every question prompt about review threads', () => {
  says('skills/pull-request/SKILL.md', "Every prompt about review threads gives each thread's thread id (`PRRT_...` on GitHub, the number on Azure DevOps), grouped or not. A grouped question's prompt also lists the author and link of every thread it covers");
});

for (const file of ['skills/jarvis/BACKGROUND.md', 'skills/jarvis/SKILL.md']) {
  test(file + ' names publishing and pr-review where it says what a conflict does', () => {
    const found = read(file).split(/;| - /).filter(part => part.includes('`conflict: true`'));
    assert.ok(found.some(part => part.includes('`publishing`') && part.includes('`pr-review`')), found.join(' | '));
  });
}

test('the console README says a conflict in ci, merge, pr-review and publishing wakes Jarvis and stops the worker', () => {
  const readme = 'mission-console/README.md';
  says(readme, 'In `ci`, `merge` or `pr-review`, becoming `conflicting` (or a new head that conflicts) wakes Jarvis with `conflict: true`; in `publishing`, a conflicting head not already known to conflict does, and nothing else from that observation is stored. The Command Center first stops a running worker turn.');
  assert.ok(!read(readme).includes('in `pr-review` a conflict is stored without waking'));
  const row = readFileSync(new URL('../' + readme, import.meta.url), 'utf8').split(/\r?\n/).find(line => line.startsWith('| `return-to-build`'));
  assert.match(row, /review items again in `ci`/);
  assert.ok(row.includes("a return from PR review must send `threads`, except Jarvis's return on a conflict with no fix answer"), row);
});

test('ADR 0072 records that a merge conflict stops the running worker', () => {
  const name = readdirSync(new URL('../docs/adr/', import.meta.url)).find(file => file.startsWith('0072-'));
  assert.ok(name, 'docs/adr has no 0072');
  assert.match(read('docs/adr/' + name), /A merge conflict stops the running worker/);
  says('docs/adr/' + name, "Jarvis's conflict return from PR review takes `threads` only for the answers that ask for a fix (ADR 0071)");
});
