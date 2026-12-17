import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => {
  const url = new URL(path, root);
  return existsSync(url) ? readFileSync(url, 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ') : '';
};
const missing = (path, ...phrases) => phrases.filter(phrase => !read(path).includes(phrase));

test('ADOPIPE-1 criterion 12: the pull-request skill says how a required pipeline run is recorded and what pr-ready needs', () => {
  assert.deepEqual(missing('skills/pull-request/SKILL.md',
    'On Azure DevOps, record `requiredPipelines` (the profile\'s required pipeline names) on `pr-opened`, and record each run as `activity` with `run`: its `name`, run `id`, `head` (the commit it built), `result` and `url`.',
    'With a required list, `pr-ready` needs a passed run of each on the observed head; Build and Status policies may pass or be absent, never fail or run.',
    'Hawkeye does not observe these runs, so nothing wakes anyone when one finishes',
    'when `pr-ready` is refused for "No run of" a pipeline, the CI worker looks for a run of it on the observed head and queues one on the story branch only when none exists',
    'for "is still running", it watches the run in its turn',
    'either way it records the run and sends `pr-ready` again',
    'A CI worker that cannot wait out the run releases with the refusal and run link in its detail.',
    '"CI failed: <name>" is a failed check.',
    'Off Azure DevOps, keep recording each required run with `activity` and `pipeline`: its run URL.'), []);
});

test('ADOPIPE-1 criterion 12: Publishing step 7 says pr-opened carries requiredPipelines on Azure DevOps', () => {
  assert.deepEqual(missing('skills/pull-request/SKILL.md',
    'On Azure DevOps `pr-opened` also carries `requiredPipelines`, the profile\'s required pipeline names, as the required-pipeline paragraph above says; without them the store counts only blocking, enabled Build and Status policies, so `pr-ready` can pass before the required pipeline has run, or is refused for no checks when no policy reports.'), []);
});

test('ADOPIPE-1 criterion 12: the Jarvis phase table sends a refused pr-ready to a CI worker that finds or watches the run', () => {
  const text = read('skills/jarvis/SKILL.md');
  assert.deepEqual(missing('skills/jarvis/SKILL.md',
    '`activity` with `run` for a required pipeline run (with `pipeline` off Azure DevOps)',
    'when it is refused for "No run of" or "is still running", or a CI worker releases with either, staff a Hawkeye CI worker to find (queuing only when none exists) or watch that run on the observed head, record it and send `pr-ready` again (the `pull-request` skill\'s required-pipeline paragraph)'), []);
  assert.ok(!text.includes('`activity` with `pipeline` for a required pipeline run'), 'the old row text is still there');
});

test('ADOPIPE-1 criterion 12: background Jarvis handles a pr-ready refused for a missing or running required run', () => {
  assert.deepEqual(missing('skills/jarvis/BACKGROUND.md',
    'A `pr-ready` refused for "No run of" or "is still running" a required pipeline, or a CI worker\'s release with either in its detail: staff a Hawkeye CI worker to find (queuing only when none exists) or watch that run on the observed head, record it and send `pr-ready` again, as the `pull-request` skill\'s required-pipeline paragraph says.'), []);
});

test('ADOPIPE-1 criterion 12: the runbook says the CI worker watches and records each run, and the store counts the recorded runs', () => {
  const text = read('skills/jarvis/RUNBOOK.md');
  assert.deepEqual(missing('skills/jarvis/RUNBOOK.md',
    'The CI worker watches each run and records it as the `pull-request` skill\'s required-pipeline paragraph says; on Azure DevOps Hawkeye sees only blocking, enabled Build and Status policies, and the store counts the recorded runs.'), []);
  assert.ok(!text.includes('Hawkeye watches the run for the PR and reports the result and link to Jarvis.'), 'the old sentence is still there');
  assert.ok(!text.includes('includes `pipeline: <run URL>`'), 'the old activity sentence is still there');
});

test('ADOPIPE-1 criterion 12: the console README documents the required list, the run field and the Azure DevOps readiness rule', () => {
  assert.deepEqual(missing('mission-console/README.md',
    'where only blocking, enabled Build and Status policies count as checks; a required pipeline outside policy counts through the runs the worker records (`pr-opened` `requiredPipelines`, `activity` `run`)'), []);
  const rows = readFileSync(new URL('mission-console/README.md', root), 'utf8').split('\n');
  const row = start => rows.find(line => line.startsWith(start)) ?? '';
  assert.ok(row('| `activity`').includes('`run`'), 'the activity row does not document run');
  assert.ok(row('| `pr-opened`').includes('`requiredPipelines`'), 'the pr-opened row does not document requiredPipelines');
  const ready = row('| `pr-ready`');
  assert.ok(/Azure DevOps/.test(ready) && ready.includes('requiredPipelines'), 'the pr-ready row does not carry the Azure DevOps rule');
  for (const text of ['"No run of <name> on the observed head."', '"CI failed: <name> on the observed head."', '"<name> is still running on the observed head."']) {
    assert.ok(ready.includes(text), 'the pr-ready row lacks ' + text);
  }
});

test('ADOPIPE-1 criterion 12: the lifecycle skill and the e2e README name what they cover', () => {
  assert.deepEqual(missing('.agents/skills/verify-story-lifecycle/SKILL.md',
    '(an Azure DevOps story with a required list, which the model does not generate, is covered by the store tests)'), []);
  assert.ok(read('e2e/README.md').includes('azure-required-run-on-ready-pr'), 'the e2e README has no row for the scenario');
});

test('ADOPIPE-1 criterion 12: the ai-sdlc gate line and the schema description stay as they are', () => {
  assert.deepEqual(missing('skills/ai-sdlc/SKILL.md', 'The pull request is reported ready only after its required pipelines succeed on the current head.'), []);
  assert.deepEqual(missing('skills/ai-sdlc-setup/assets/profile.schema.json',
    '"description": "CI pipelines that must succeed on the pull request head before it is reported ready."'), []);
});

test('ADOCI-1: the pull-request skill says a changed no-checks observation wakes Jarvis, who sends pr-ready, and how a PR build matches the head', () => {
  assert.deepEqual(missing('skills/pull-request/SKILL.md',
    'Hawkeye does not observe these runs, so nothing wakes anyone when one finishes: a changed observation with no checks wakes Jarvis, who sends `pr-ready` with the observed head; when `pr-ready` is refused for "No run of" a pipeline,',
    'A build the PR triggered reports the PR\'s merge commit as its source; match it to the observed head by the PR source commit in its trigger information (`pr.sourceSha`), and record that commit as `head`.'), []);
});

test('ADOCI-1: the Jarvis phase table sends pr-ready on a no-checks observation of a story with required pipelines', () => {
  assert.deepEqual(missing('skills/jarvis/SKILL.md',
    'while a watcher runs, wait for its first observation, then supply that head; on a story with required pipelines, an observation with no checks wakes you as a passed one does: when no CI worker is assigned, send `pr-ready` with that head, and a refusal for "No run of" staffs the CI worker as below.'), []);
});

test('ADOCI-1: background Jarvis sends pr-ready on a pr-observed reading no checks when the story has required pipelines', () => {
  assert.deepEqual(missing('skills/jarvis/BACKGROUND.md',
    'A `pr-observed` in ci reading no checks on a story with required pipelines and no CI worker: send `pr-ready` with the observed head, as the phase table says;'), []);
});

test('ADOCI-1: the console README says a no-checks observation wakes Jarvis when the story has required pipelines', () => {
  assert.deepEqual(missing('mission-console/README.md',
    'With required pipelines on the story, a `no-checks` observation wakes Jarvis as a `passed` one does.'), []);
});

test('ADOCI-1: the e2e README has a row for the scenario that wakes Jarvis on a no-checks observation', () => {
  assert.ok(read('e2e/README.md').includes('azure-required-run-wakes-jarvis'), 'the e2e README has no row for the scenario');
});
