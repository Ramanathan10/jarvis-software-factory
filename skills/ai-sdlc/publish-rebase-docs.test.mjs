import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('../pull-request/SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('the publisher rebases an unpushed branch when the repository allows no merge commits', () => {
  assert.match(skill, /when the repository allows no merge commits \(`gh api repos\/<owner>\/<repo> --jq \.allow_merge_commit` prints `false`\) and the branch is not on `origin` yet, run `git rebase origin\/<default branch>`, because a merge commit makes Rebase and merge conflict\./);
  assert.match(skill, /Otherwise run `git merge origin\/<default branch>`: rebasing a pushed branch needs a force push\. On a conflict run `git rebase --abort` or `git merge --abort`/);
  assert.doesNotMatch(skill, /never rebase/);
});
