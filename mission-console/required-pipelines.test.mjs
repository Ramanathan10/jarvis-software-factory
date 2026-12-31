import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';

const AZURE = 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/12';
const GITHUB = 'https://github.com/o/r/pull/3';
const H1 = 'a'.repeat(40);
const H2 = 'b'.repeat(40);
const RUN_URL = 'https://dev.azure.com/org/Proj/_build/results?buildId=77';

const databases = new WeakMap();

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'required-pipelines-'));
  const stores = [];
  t.after(() => {
    stores.forEach(store => store.close());
    rmSync(directory, { recursive: true, force: true });
  });
  const store = openStore(join(directory, 'stories.db'));
  stores.push(store);
  databases.set(store, join(directory, 'stories.db'));
  return store;
}

function begin(store, story) {
  const created = store.record({ story, key: story + '-start', type: 'create', title: 'Implement ' + story, detail: 'Use an isolated branch.',
    branch: story, worktree: '/worktrees/' + story, harness: 'Codex' });
  store.record({ story, key: story + '-scout', type: 'handoff', revision: created.revision, detail: 'Context pack ready.' });
}

function writer(store, story) {
  return (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-' + revision, ...input });
  };
}

function toPublishing(record) {
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'npm test' });
  fromBuilding(record);
}

function fromBuilding(record) {
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'node --test' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Reviewed.' });
}

function publishing(t) {
  const store = fixture(t);
  begin(store, 'story');
  const record = writer(store, 'story');
  toPublishing(record);
  const read = () => store.snapshot().find(item => item.id === 'story');
  return { store, record, read };
}

function inCi(t, options = {}) {
  const url = options.url ?? AZURE;
  const requiredPipelines = 'requiredPipelines' in options ? options.requiredPipelines : ['Release'];
  const found = publishing(t);
  found.record('pr-opened', { url, ...(requiredPipelines ? { requiredPipelines } : {}) });
  return { ...found, url };
}

const observe = (record, url, head, status = 'no-checks', extra = {}) => record('pr-observed', {
  url,
  observation: { head, status, failedCount: status === 'failed' ? 1 : 0, failures: status === 'failed' ? ['Build'] : [], ...extra },
});

let counter = 0;
const run = (record, name, head, result = 'passed', extra = {}) => record('activity', {
  detail: name + ' ' + result + '.',
  run: { name, id: String(++counter), head, result, url: RUN_URL, ...extra },
});

const ready = (record, head) => record('pr-ready', { detail: 'Checks and review are clean.', ...(head ? { head } : {}) });
const refuses = pattern => error => pattern.test(error.message);
const refusesWith = (status, pattern) => error => error.status === status && pattern.test(error.message);

test('a passed run of the required pipeline on the observed head lets an Azure DevOps story with no policy checks leave ci', t => {
  const { record, read, url } = inCi(t);
  assert.deepEqual(read().requiredPipelines, ['Release']);
  observe(record, url, H1);
  run(record, 'Release', H1);
  ready(record, H1);
  assert.equal(read().phase, 'merge');
  assert.equal(read().readyHead, H1);
});

test('pr-ready on an Azure DevOps story with a required list is refused with the reason for each missing or bad run', t => {
  const { record, read, url } = inCi(t, { requiredPipelines: ['Release', 'Smoke'] });
  observe(record, url, H1);
  assert.throws(() => ready(record, H1), refusesWith(409, /^No run of Release on the observed head\.$/), 'no run at all');
  run(record, 'Release', H2);
  run(record, 'Smoke', H2);
  assert.throws(() => ready(record, H1), refuses(/^No run of Release on the observed head\.$/), 'a passed run on an earlier head only');
  run(record, 'Other', H1);
  assert.throws(() => ready(record, H1), refuses(/^No run of Release on the observed head\.$/), 'a passed run of a different name on the head');
  run(record, 'Release', H1, 'failed');
  assert.throws(() => ready(record, H1), refuses(/^CI failed: Release on the observed head\.$/), 'a failed run');
  run(record, 'Release', H1, 'running');
  assert.throws(() => ready(record, H1), refuses(/^Release is still running on the observed head\.$/), 'a running run');
  run(record, 'Release', H1, 'passed');
  assert.throws(() => ready(record, H1), refuses(/^No run of Smoke on the observed head\.$/), 'the second name is checked too, in list order');
  run(record, 'Smoke', H1, 'running');
  assert.throws(() => ready(record, H1), refuses(/^Smoke is still running on the observed head\.$/));
  assert.equal(read().phase, 'ci');
  assert.equal(read().readyHead, undefined);
  run(record, 'Smoke', H1, 'passed');
  ready(record, H1);
  assert.equal(read().phase, 'merge');
});

test('an Azure DevOps observation that failed or is running refuses pr-ready even when every required run passed', t => {
  const { record, read, url } = inCi(t);
  run(record, 'Release', H1);
  observe(record, url, H1, 'failed');
  assert.throws(() => ready(record, H1), refusesWith(409, /^CI failed on the observed head\.$/));
  observe(record, url, H1, 'running');
  assert.throws(() => ready(record, H1), refusesWith(409, /^Checks still running on the observed head\.$/));
  assert.equal(read().phase, 'ci');
  observe(record, url, H1, 'passed');
  ready(record, H1);
  assert.equal(read().phase, 'merge');
});

test('an Azure DevOps observation of passed or no-checks is accepted once every required name passed on the head', t => {
  for (const status of ['passed', 'no-checks']) {
    const { record, read, url } = inCi(t, { requiredPipelines: ['Release', 'Smoke'] });
    observe(record, url, H1, status);
    run(record, 'Release', H1);
    run(record, 'Smoke', H1);
    ready(record, H1);
    assert.equal(read().phase, 'merge', status);
  }
});

test('a run whose name matches but whose head differs does not count, and neither does one whose head matches but whose name differs', t => {
  const { record, read, url } = inCi(t);
  observe(record, url, H1);
  run(record, 'Release', H2);
  assert.throws(() => ready(record, H1), refuses(/^No run of Release on the observed head\.$/));
  run(record, 'release', H1);
  run(record, 'Release candidate', H1);
  run(record, 'Other', H1);
  assert.throws(() => ready(record, H1), refuses(/^No run of Release on the observed head\.$/));
  assert.equal(read().phase, 'ci');
  run(record, 'Release', H1);
  ready(record, H1);
  assert.equal(read().phase, 'merge');
});

test('the newest run of a name on a head decides: passed then failed refuses, failed then passed accepts', t => {
  const refused = inCi(t);
  observe(refused.record, refused.url, H1);
  run(refused.record, 'Release', H1, 'passed');
  run(refused.record, 'Release', H1, 'failed');
  assert.throws(() => ready(refused.record, H1), refuses(/^CI failed: Release on the observed head\.$/));
  assert.equal(refused.read().pipelineRuns.filter(item => item.name === 'Release' && item.head === H1).length, 1, 'a run of the same name and head is updated, not added');
  const accepted = inCi(t);
  observe(accepted.record, accepted.url, H1);
  run(accepted.record, 'Release', H1, 'failed');
  assert.throws(() => ready(accepted.record, H1), refuses(/^CI failed: Release on the observed head\.$/));
  run(accepted.record, 'Release', H1, 'passed');
  ready(accepted.record, H1);
  assert.equal(accepted.read().phase, 'merge');
});

test('with a required list and every run passed, a headless pr-ready, an unobserved head and a merged or closed PR are each refused', t => {
  const { record, read, url } = inCi(t);
  run(record, 'Release', H1);
  assert.throws(() => ready(record), refuses(/^Supply the head this readiness decision covers\.$/), 'no head and no observation');
  assert.throws(() => ready(record, H1), refusesWith(409, /^Hawkeye has not observed this pull request yet\.$/), 'a head and no observation');
  observe(record, url, H1);
  assert.throws(() => ready(record), refuses(/^Supply the head this readiness decision covers\.$/), 'no head with an observation');
  observe(record, url, H1, 'merged');
  assert.throws(() => ready(record, H1), refusesWith(409, /^PR merged on the observed head\.$/));
  observe(record, url, H1, 'closed');
  assert.throws(() => ready(record, H1), refusesWith(409, /^PR closed without merge on the observed head\.$/));
  assert.equal(read().phase, 'ci');
});

test('an Azure DevOps story with no required list is still refused on no-checks, even with a passed run recorded', t => {
  const { record, read, url } = inCi(t, { requiredPipelines: undefined });
  assert.equal(read().requiredPipelines, undefined);
  observe(record, url, H1);
  run(record, 'Release', H1);
  assert.throws(() => ready(record, H1), refusesWith(409, /^No checks reported on the observed head\.$/));
  assert.equal(read().phase, 'ci');
  observe(record, url, H1, 'passed');
  ready(record, H1);
  assert.equal(read().phase, 'merge');
});

test('a GitHub pull request refuses requiredPipelines, and a GitHub no-checks observation stays refused with a passed run recorded', t => {
  const refused = publishing(t);
  assert.throws(() => refused.record('pr-opened', { url: GITHUB, requiredPipelines: ['Release'] }),
    refuses(/^Required pipelines are checked only on Azure DevOps pull requests\.$/));
  assert.equal(refused.read().phase, 'publishing');
  assert.equal(refused.read().pr, undefined);
  assert.equal(refused.read().requiredPipelines, undefined);
  const { record, read, url } = inCi(t, { url: GITHUB, requiredPipelines: undefined });
  observe(record, url, H1);
  run(record, 'Release', H1);
  assert.throws(() => ready(record, H1), refusesWith(409, /^No checks reported on the observed head\.$/));
  assert.equal(read().phase, 'ci');
});

test('invalid requiredPipelines are refused and leave the story in publishing', t => {
  const { record, read } = publishing(t);
  const names = count => Array.from({ length: count }, (_, index) => 'Pipeline ' + index);
  for (const [label, requiredPipelines] of Object.entries({
    empty: [], 'eleven names': names(11), duplicate: ['Release', 'Release'], 'a non-string': ['Release', 7], 'an empty name': ['Release', ''],
    'a name over 160 characters': ['x'.repeat(161)], 'not a list': 'Release',
  })) {
    assert.throws(() => record('pr-opened', { url: AZURE, requiredPipelines }), refusesWith(400, /./), label);
    assert.equal(read().phase, 'publishing', label);
    assert.equal(read().requiredPipelines, undefined, label);
  }
  record('pr-opened', { url: AZURE, requiredPipelines: [...names(9), 'x'.repeat(160)] });
  assert.equal(read().requiredPipelines.length, 10, 'ten names of up to 160 characters are accepted');
});

test('invalid runs are refused and stored nowhere; a valid run sets the story pipeline link', t => {
  const { record, read } = inCi(t);
  const good = { name: 'Release', id: '9', head: H1, result: 'passed', url: RUN_URL };
  const bad = {
    'a missing name': { ...good, name: undefined },
    'an empty name': { ...good, name: '' },
    'a name over 160 characters': { ...good, name: 'x'.repeat(161) },
    'a missing id': { ...good, id: undefined },
    'an id that is not a string': { ...good, id: 9 },
    'an id over 100 characters': { ...good, id: '1'.repeat(101) },
    'a missing head': { ...good, head: undefined },
    'a short head': { ...good, head: 'abc1234' },
    'an uppercase head': { ...good, head: 'A'.repeat(40) },
    'an unknown result': { ...good, result: 'queued' },
    'a missing result': { ...good, result: undefined },
    'a missing url': { ...good, url: undefined },
    'an http url': { ...good, url: 'http://dev.azure.com/org/Proj/_build/results?buildId=77' },
    'a url over 500 characters': { ...good, url: 'https://dev.azure.com/' + 'x'.repeat(500) },
    'not an object': 'Release',
    'a whitespace-only name': { ...good, name: '   ' },
    'a name with a leading space': { ...good, name: ' Release' },
    'a name with a trailing space': { ...good, name: 'Release ' },
    'an unknown key': { ...good, extra: 'x' },
  };
  for (const [label, value] of Object.entries(bad)) {
    assert.throws(() => record('activity', { detail: 'Run.', run: value }), refusesWith(400, /^(Supply a valid pipeline run: name, id, head, result and url\.|Use an https pipeline run URL\.)$/), label);
    assert.equal(read().pipelineRuns ?? undefined, undefined, label);
  }
  assert.throws(() => record('activity', { detail: 'Run.', run: good, pipeline: RUN_URL }), refusesWith(400, /^Record a pipeline run as run or pipeline, not both\.$/), 'run with pipeline');
  assert.equal(read().pipeline, undefined);
  record('activity', { detail: 'Run.', run: good });
  assert.equal(read().pipeline, RUN_URL);
  assert.equal(read().pipelineRuns.length, 1);
  assert.deepEqual({ ...read().pipelineRuns[0], at: undefined }, { ...good, at: undefined });
  assert.equal(typeof read().pipelineRuns[0].at, 'string');
});

test('the story keeps the newest 50 runs, newest last', t => {
  const { record, read } = inCi(t);
  const head = index => index.toString(16).padStart(40, '0');
  for (let index = 1; index <= 51; index++) run(record, 'Release', head(index));
  const kept = read().pipelineRuns;
  assert.equal(kept.length, 50);
  assert.equal(kept[0].head, head(2));
  assert.equal(kept.at(-1).head, head(51));
});

test('re-recording an early run moves it to the end, so the cap keeps it', t => {
  const { record, read } = inCi(t);
  const head = index => index.toString(16).padStart(40, '0');
  for (let index = 1; index <= 50; index++) run(record, 'Release', head(index));
  run(record, 'Release', head(1));
  assert.equal(read().pipelineRuns.length, 50);
  assert.equal(read().pipelineRuns.at(-1).head, head(1));
  run(record, 'Release', head(51));
  const kept = read().pipelineRuns;
  assert.equal(kept.length, 50);
  assert.equal(kept.at(-2).head, head(1));
  assert.equal(kept.at(-1).head, head(51));
  assert.equal(kept[0].head, head(3));
});

test('runs and the required list survive a pr-recheck, a PR review, a return to build and a replan', t => {
  const { record, read, url } = inCi(t);
  observe(record, url, H1);
  run(record, 'Release', H1);
  ready(record, H1);
  record('pr-recheck', { detail: 'New review evidence.' });
  assert.equal(read().phase, 'ci');
  assert.deepEqual(read().requiredPipelines, ['Release']);
  assert.equal(read().pipelineRuns.length, 1);
  ready(record, H1);
  assert.equal(read().phase, 'merge', 'pr-recheck');
  record('pr-review-start', { detail: 'A reviewer commented.' });
  record('handoff', { detail: 'Answered the comment.' });
  assert.equal(read().phase, 'ci');
  ready(record, H1);
  assert.equal(read().phase, 'merge', 'the return from pr-review to ci');
  record('pr-recheck', { detail: 'Back to ci.' });
  record('return-to-build', { detail: 'Fix a finding.' });
  assert.equal(read().phase, 'building');
  assert.equal(read().prObservation, undefined, 'return-to-build clears the observation');
  assert.deepEqual(read().requiredPipelines, ['Release']);
  assert.equal(read().pipelineRuns.length, 1);
  fromBuilding(record);
  record('pr-opened', { url: AZURE });
  assert.equal(read().phase, 'ci');
  assert.throws(() => ready(record, H1), refusesWith(409, /^Hawkeye has not observed this pull request yet\.$/));
  observe(record, url, H1);
  ready(record, H1);
  assert.equal(read().phase, 'merge', 'the same head re-observed after return-to-build');
  record('pr-recheck', { detail: 'Replan.' });
  record('replan', { detail: 'Plan changed.' });
  assert.deepEqual(read().requiredPipelines, ['Release']);
  assert.equal(read().pipelineRuns.length, 1);
});

test('a new observed head is not satisfied by the earlier head\'s run, and the earlier run stays on the story', t => {
  const { record, read, url } = inCi(t);
  observe(record, url, H1);
  run(record, 'Release', H1);
  observe(record, url, H2);
  assert.throws(() => ready(record, H2), refuses(/^No run of Release on the observed head\.$/));
  assert.equal(read().pipelineRuns.length, 1);
  run(record, 'Release', H2);
  ready(record, H2);
  assert.equal(read().readyHead, H2);
});

test('a later pr-opened with a new list replaces it and one without keeps it', t => {
  const { record, read, url } = inCi(t);
  observe(record, url, H1);
  run(record, 'Release', H1);
  record('replan', { detail: 'Plan changed.' });
  toPublishing(record);
  record('pr-opened', { url, requiredPipelines: ['Smoke'] });
  assert.deepEqual(read().requiredPipelines, ['Smoke']);
  assert.throws(() => ready(record, H1), refuses(/^No run of Smoke on the observed head\.$/));
  record('replan', { detail: 'Plan changed again.' });
  toPublishing(record);
  record('pr-opened', { url });
  assert.deepEqual(read().requiredPipelines, ['Smoke']);
  assert.throws(() => ready(record, H1), refuses(/^No run of Smoke on the observed head\.$/));
  run(record, 'Smoke', H1);
  ready(record, H1);
  assert.equal(read().phase, 'merge');
});

const CREDENTIALS_MESSAGE = /^Leave credentials out of the pipeline run URL\.$/;
const RUN_MESSAGE = /^Supply a valid pipeline run: name, id, head, result and url\.$/;
const HTTPS_MESSAGE = /^Use an https pipeline run URL\.$/;

test('a run that is not an object is refused with the store refusal, not a TypeError', t => {
  const { record, read } = inCi(t);
  for (const [label, value] of [['null', null], ['a string', 'Release'], ['a number', 7]]) {
    assert.throws(() => record('activity', { detail: 'Run.', run: value }), refusesWith(400, RUN_MESSAGE), label);
    assert.equal(read().pipelineRuns, undefined, label);
  }
});

test('run name, id and url length limits are exact', t => {
  const { record, read } = inCi(t);
  const good = { name: 'Release', id: '9', head: H1, result: 'passed', url: RUN_URL };
  const send = run => record('activity', { detail: 'Run.', run });
  const url = length => 'https://dev.azure.com/' + 'x'.repeat(length - 'https://dev.azure.com/'.length);
  assert.throws(() => send({ ...good, name: '' }), refusesWith(400, RUN_MESSAGE), 'empty name');
  send({ ...good, name: 'R' });
  assert.equal(read().pipelineRuns.at(-1).name, 'R');
  send({ ...good, name: 'n'.repeat(160) });
  assert.equal(read().pipelineRuns.at(-1).name.length, 160);
  assert.throws(() => send({ ...good, name: 'n'.repeat(161) }), refusesWith(400, RUN_MESSAGE), '161-character name');
  assert.throws(() => send({ ...good, id: '' }), refusesWith(400, RUN_MESSAGE), 'empty id');
  send({ ...good, id: '1'.repeat(100) });
  assert.equal(read().pipelineRuns.at(-1).id.length, 100);
  assert.throws(() => send({ ...good, id: '1'.repeat(101) }), refusesWith(400, RUN_MESSAGE), '101-character id');
  send({ ...good, url: url(500) });
  assert.equal(read().pipelineRuns.at(-1).url.length, 500);
  assert.throws(() => send({ ...good, url: url(501) }), refusesWith(400, RUN_MESSAGE), '501-character url');
});

test('a run url that is not a URL is refused with the https message, not a TypeError', t => {
  const { record, read } = inCi(t);
  const good = { name: 'Release', id: '9', head: H1, result: 'passed', url: RUN_URL };
  for (const url of ['not a url', '', 'dev.azure.com/org']) {
    assert.throws(() => record('activity', { detail: 'Run.', run: { ...good, url } }), refusesWith(400, HTTPS_MESSAGE), url);
  }
  assert.equal(read().pipelineRuns, undefined);
});

test('a whitespace-only required pipeline name is refused', t => {
  const { record, read } = publishing(t);
  for (const requiredPipelines of [['   '], ['Release', '\t ']]) {
    assert.throws(() => record('pr-opened', { url: AZURE, requiredPipelines }), refusesWith(400, /^List 1 to 10 distinct required pipeline names/));
    assert.equal(read().phase, 'publishing');
  }
});

test('requiredPipelines on a pull request URL the store does not recognise is refused with the Azure DevOps message', t => {
  const { record, read } = publishing(t);
  assert.throws(() => record('pr-opened', { url: 'https://example.com/some/pull/request', requiredPipelines: ['Release'] }),
    refusesWith(400, /^Required pipelines are checked only on Azure DevOps pull requests\.$/));
  assert.equal(read().phase, 'publishing');
  assert.equal(read().requiredPipelines, undefined);
});

test('a run url with credentials is refused', t => {
  const { record, read } = inCi(t);
  const good = { name: 'Release', id: '9', head: H1, result: 'passed', url: RUN_URL };
  for (const url of ['https://user:secret@dev.azure.com/org/Proj/_build/results?buildId=77', 'https://user@dev.azure.com/org', 'https://:secret@dev.azure.com/org']) {
    assert.throws(() => record('activity', { detail: 'Run.', run: { ...good, url } }), refusesWith(400, CREDENTIALS_MESSAGE), url);
  }
  assert.equal(read().pipelineRuns, undefined);
});

test('required pipeline names with leading or trailing whitespace are refused', t => {
  const { record, read } = publishing(t);
  for (const requiredPipelines of [[' Release'], ['Release '], ['Smoke', '	Release']]) {
    assert.throws(() => record('pr-opened', { url: AZURE, requiredPipelines }), refusesWith(400, /^List 1 to 10 distinct required pipeline names/));
    assert.equal(read().phase, 'publishing');
  }
});

test('with the observation passed, a missing, failed or running required run still refuses pr-ready', t => {
  const { record, read, url } = inCi(t);
  observe(record, url, H1, 'passed');
  assert.throws(() => ready(record, H1), refusesWith(409, /^No run of Release on the observed head\.$/), 'no run');
  run(record, 'Release', H1, 'failed');
  assert.throws(() => ready(record, H1), refusesWith(409, /^CI failed: Release on the observed head\.$/), 'failed run');
  run(record, 'Release', H1, 'running');
  assert.throws(() => ready(record, H1), refusesWith(409, /^Release is still running on the observed head\.$/), 'running run');
  assert.equal(read().phase, 'ci');
  run(record, 'Release', H1, 'passed');
  ready(record, H1);
  assert.equal(read().phase, 'merge');
});

test('runs and the required list survive return-to-testing and merged', t => {
  const { record, read, url } = inCi(t);
  observe(record, url, H1);
  run(record, 'Release', H1);
  record('return-to-build', { detail: 'Fix a finding.' });
  record('return-to-testing', { detail: 'A test is invalid.' });
  assert.equal(read().phase, 'testing');
  assert.deepEqual(read().requiredPipelines, ['Release']);
  assert.equal(read().pipelineRuns.length, 1);
  const second = inCi(t);
  observe(second.record, second.url, H1);
  run(second.record, 'Release', H1);
  second.record('merged', { detail: 'Merged at 1234abc.' });
  assert.equal(second.read().phase, 'retro');
  assert.deepEqual(second.read().requiredPipelines, ['Release']);
  assert.equal(second.read().pipelineRuns.length, 1);
});

test('a first no-checks observation of an Azure DevOps story with required pipelines wakes Jarvis, and the same observation again changes nothing', t => {
  const { record, read, store, url } = inCi(t);
  const first = observe(record, url, H1);
  assert.equal(first.wake, true);
  assert.equal(store.pendingFor('story').find(event => event.seq === first.seq).type, 'pr-observed');
  assert.equal(read().prObservation.status, 'no-checks');
  assert.equal(read().phase, 'ci');
  const again = observe(record, url, H1);
  assert.equal(again.unchanged, true);
  assert.equal(again.wake, undefined);
});

test('a first no-checks observation wakes nobody when the story has no required pipelines', t => {
  const { record, read, url } = inCi(t, { requiredPipelines: undefined });
  assert.equal(read().requiredPipelines, undefined);
  const first = observe(record, url, H1);
  assert.equal(first.wake, false);
  assert.equal(read().prObservation.status, 'no-checks');
});

test('with required pipelines, no-checks then running on the same head wakes, as passed then running does', t => {
  const named = inCi(t);
  assert.equal(observe(named.record, named.url, H1, 'no-checks').wake, true);
  assert.equal(observe(named.record, named.url, H1, 'running').wake, true, 'no-checks then running');
  const plain = inCi(t);
  assert.equal(observe(plain.record, plain.url, H1, 'passed').wake, true);
  assert.equal(observe(plain.record, plain.url, H1, 'running').wake, true, 'passed then running');
});

test('with required pipelines, running then no-checks on the same head wakes', t => {
  const { record, url } = inCi(t);
  assert.equal(observe(record, url, H1, 'running').wake, false, 'first running');
  assert.equal(observe(record, url, H1, 'no-checks').wake, true, 'running then no-checks');
});

test('without required pipelines, no-checks then running on the same head wakes nobody', t => {
  const { record, url } = inCi(t, { requiredPipelines: undefined });
  assert.equal(observe(record, url, H1, 'no-checks').wake, false);
  assert.equal(observe(record, url, H1, 'running').wake, false);
});

test('a no-checks observation on a new head wakes after a first no-checks one on the old head', t => {
  const { record, url } = inCi(t);
  assert.equal(observe(record, url, H1, 'no-checks').wake, true);
  assert.equal(observe(record, url, H2, 'no-checks').wake, true, 'a new head');
});

test('a lesson PR no-checks observation wakes nobody, whatever the story required', t => {
  const { record, read, url } = inCi(t);
  const LESSON = 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/40';
  record('retro-start', { detail: 'Review lessons.' });
  record('merged', { detail: 'Merged at 1234abc.' });
  record('assign-worker', { session: 'retro-story' });
  const assignment = read().worker.id;
  record('lesson-pr', { url: LESSON, assignment });
  record('release-worker', { assignment, detail: 'Lesson PRs opened.' });
  record('handoff', { detail: 'Lessons are in ' + LESSON + '.' });
  assert.equal(read().phase, 'lessons');
  assert.deepEqual(read().requiredPipelines, ['Release']);
  const first = observe(record, LESSON, H1, 'no-checks');
  assert.equal(first.wake, false, 'first no-checks');
  assert.equal(observe(record, LESSON, H1, 'running').wake, false, 'then running');
  assert.equal(observe(record, LESSON, H1, 'no-checks').wake, false, 'then no-checks again');
  assert.equal(observe(record, LESSON, H2, 'no-checks').wake, false, 'a new head');
});

const LESSON_PR = 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/40';

function inLessons(t) {
  const found = inCi(t);
  const { record, read } = found;
  record('retro-start', { detail: 'Review lessons.' });
  record('merged', { detail: 'Merged at 1234abc.' });
  record('assign-worker', { session: 'retro-story' });
  const assignment = read().worker.id;
  record('lesson-pr', { url: LESSON_PR, assignment });
  record('release-worker', { assignment, detail: 'Lesson PRs opened.' });
  record('handoff', { detail: 'Lessons are in ' + LESSON_PR + '.' });
  assert.equal(read().phase, 'lessons');
  return found;
}

test('a story whose stored required list is empty wakes nobody on a first no-checks observation', t => {
  const { record, read, store, url } = inCi(t);
  const database = new DatabaseSync(databases.get(store));
  try {
    const row = database.prepare('SELECT state FROM stories WHERE id = ?').get('story');
    const state = { ...JSON.parse(row.state), requiredPipelines: [] };
    database.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(state), 'story');
  } finally {
    database.close();
  }
  assert.deepEqual(read().requiredPipelines, []);
  assert.equal(observe(record, url, H1, 'no-checks').wake, false);
});

for (const status of ['failed', 'merged', 'closed']) {
  test('a first ' + status + ' observation of a lesson pull request wakes', t => {
    const { record } = inLessons(t);
    assert.equal(observe(record, LESSON_PR, H1, status).wake, true);
  });
}

for (const status of ['passed', 'running', 'no-checks']) {
  test('a first ' + status + ' observation of a lesson pull request wakes nobody', t => {
    const { record } = inLessons(t);
    assert.equal(observe(record, LESSON_PR, H1, status).wake, false);
  });
}

for (const earlier of ['failed', 'closed']) {
  test('a running observation on the same head after a ' + earlier + ' one wakes', t => {
    const { record, url } = inCi(t);
    assert.equal(observe(record, url, H1, earlier).wake, true, 'first ' + earlier);
    assert.equal(observe(record, url, H1, 'running').wake, true, 'then running');
  });
}

test('a running observation on the same head after a running one wakes nobody', t => {
  const { record, url } = inCi(t);
  assert.equal(observe(record, url, H1, 'running').wake, false);
  assert.equal(observe(record, url, H1, 'running', { failures: [] }).unchanged, true);
});
