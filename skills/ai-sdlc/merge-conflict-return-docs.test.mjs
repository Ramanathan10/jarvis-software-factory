import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('phase 3 fetches again before handing off a story returned with a merge conflict', () => {
  assert.ok(skill.includes('Before handing off, run `git fetch origin` again; when the default branch moved during the turn, take it once more the same way and resolve it, so the later phases run on the latest base.'));
});

test('phase 3 takes a moved default branch on a return from review too', () => {
  assert.ok(skill.includes("A story returned from review starts the same way when the remote default branch has moved past the branch's base, even with no conflict, so the gates and mutation run once, on the base the story publishes on."));
});

test('phase 3 takes the default branch the publishing way on every build', () => {
  assert.ok(skill.includes('Whenever the build phase takes the remote default branch, on a first build, after a return to testing or after any other return, rebase onto it when the branch is not on `origin` and the repository allows no merge commits (Publishing step 3 of the `pull-request` skill), and merge it otherwise: every merge commit on an unpushed branch is replayed, and can conflict, when publishing rebases it.'));
});
