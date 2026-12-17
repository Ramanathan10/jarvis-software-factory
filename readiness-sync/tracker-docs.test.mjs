import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

const includesAll = (text, sentences) => {
  for (const sentence of sentences) assert.ok(text.includes(sentence), 'missing: ' + sentence);
};

const unproven = [
  "Only the GitHub reader has read a real story. The Azure DevOps reader has run only against a stand-in for `az` in its tests, and no real Linear story has been read, so both are unproven: the first team on either may meet a field, format or permission the check misreads.",
];

const needs = [
  "`az extension add --name azure-devops`",
  "The preflight check's `az` check ignores the tracker setting: it reports a missing `az` only when `origin` is on Azure DevOps, for opening pull requests, and never checks the extension or the sign-in.",
  "A personal access token alone is not enough: the check asks `az account show` who is signed in.",
  "The check compares its user name with the work item's Assigned To unique name, ignoring case, and skips a story assigned to anyone else.",
  "If every story comes back `skipped`, compare `az account show --query user.name` with the work item's Assigned To.",
  "Only the organization reaches `az`.",
  "Basic access or higher, with permission to read the story, its child tasks, and the Git repositories of the pull requests linked to it.",
  "Scrum and Basic use `Microsoft.VSTS.Scheduling.Effort`, and CMMI uses `Microsoft.VSTS.Scheduling.Size`.",
];

const failure = [
  "When `az` fails, the check prints `The story could not be read:` with the `az` command but not `az`'s own message.",
  "On macOS and Linux, an `az` that is not installed prints `spawnSync az ENOENT` instead.",
];

test('the runbook says only the GitHub reader has read a real story', () => {
  includesAll(read('skills/jarvis/RUNBOOK.md'), unproven);
});

test('the runbook says what Azure DevOps needs from the owner', () => {
  includesAll(read('skills/jarvis/RUNBOOK.md'), needs);
});

test('the runbook says what a failing az prints', () => {
  includesAll(read('skills/jarvis/RUNBOOK.md'), failure);
});

test('the tracker sentences sit in the runbook Readiness check section', () => {
  const runbook = read('skills/jarvis/RUNBOOK.md');
  const start = runbook.indexOf('## Readiness check');
  assert.ok(start >= 0, 'the runbook has no Readiness check section');
  const end = runbook.indexOf('\n## ', start);
  includesAll(runbook.slice(start, end < 0 ? undefined : end), [...unproven, ...needs, ...failure]);
});

test('the README points to the runbook for tracker proof without restating it', () => {
  const readme = read('README.md');
  includesAll(readme, ["The [factory runbook](skills/jarvis/RUNBOOK.md)'s Readiness check says which trackers have read a real story and what Azure DevOps needs from the owner."]);
  assert.ok(!readme.includes('only against a stand-in'), 'the README restates the runbook');
});

test('setup tells the owner an Azure DevOps or Linear check is unproven', () => {
  includesAll(read('skills/ai-sdlc-setup/SKILL.md'), ["For `azure-devops` or `linear`, tell the owner the check is unproven on that tracker; the factory runbook's Readiness check says why and what Azure DevOps needs from them."]);
});
