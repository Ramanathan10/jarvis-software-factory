import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HEAD, PR, ago, toPublished, writer } from '../e2e/merged-checks.mjs';
import { createScoutService } from '../e2e/scout-story.mjs';
import { readAzurePr, readGitHubPr, watchOnce } from '../mission-console/watcher.mjs';

const ID = 'CHECKS-2';
const ORG = 'https://dev.azure.com/org';
const AZURE = ORG + '/Proj/_git/repo/pullrequest/12';
const GUID = '0a1b2c3d-1111-2222-3333-444455556666';

function fixture(t, url = PR) {
  const directory = mkdtempSync(join(tmpdir(), 'merged-list-'));
  const service = createScoutService({ dbPath: join(directory, 'stories.sqlite') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  service.createStory({ story: ID, title: 'Story', detail: 'Brief.', branch: 'story/checks', worktree: directory, harness: 'Codex' });
  service.recordEvent({ story: ID, type: 'handoff', detail: 'Context pack ready.' });
  const record = (type, input) => writer(service.store, ID)(type, input);
  toPublished(record, url);
  const story = () => service.snapshot().find(item => item.id === ID);
  const recordMerge = () => {
    record('retro-start', { detail: 'Review lessons.' });
    record('merged', { detail: 'Merged at 1234abc.' });
  };
  const poll = async (readPr, warnings = []) => {
    await watchOnce(service.store, { readPr, warn: text => warnings.push(text) });
    return warnings;
  };
  const list = () => story().prObservation.checks ?? [];
  const followed = () => story().mergedChecks.checks.map(({ name, state }) => ({ name, state }));
  return { service, record, recordMerge, story, poll, list, followed };
}

const run = (name, conclusion, workflowName = 'CI') => ({
  name, workflowName, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion ?? '',
  detailsUrl: 'https://github.com/example/repo/actions/runs/1', startedAt: ago(10),
  ...(conclusion ? { completedAt: new Date().toISOString() } : {}),
});

const empty = { pageInfo: { hasNextPage: false }, nodes: [] };

function github(mergedAt) {
  const state = { rollup: [], merged: true, down: false, observation: undefined };
  const runner = async (file, args) => {
    if (state.down) throw new Error('gh is unreachable');
    const answer = args[0] === 'pr'
      ? { url: PR, state: state.merged ? 'MERGED' : 'OPEN', headRefOid: HEAD, statusCheckRollup: state.rollup, mergedAt: state.merged ? mergedAt : null }
      : { data: { repository: { pullRequest: { headRefOid: HEAD, createdAt: ago(60), latestOpinionatedReviews: empty, reviews: empty, reviewThreads: empty, comments: empty } } } };
    return { stdout: JSON.stringify(answer) };
  };
  state.read = async (url, signal, posted) => {
    state.observation = await readGitHubPr(url, signal, posted, { run: runner });
    return state.observation;
  };
  return state;
}

test('a merged check list drops running runs once the same-named followed check has failed', async t => {
  const f = fixture(t);
  f.recordMerge();
  const gh = github(ago(5));
  const seen = [];
  for (const rollup of [
    [run('test'), run('test')],
    [run('test', 'FAILURE'), run('test')],
    [run('test', 'FAILURE'), run('test', 'SUCCESS')],
  ]) {
    gh.rollup = rollup;
    assert.deepEqual(await f.poll(gh.read), []);
    seen.push({ list: f.list().map(item => item.result), followed: f.followed() });
  }
  const failed = [{ name: 'CI / test', state: 'failed' }];
  assert.deepEqual(seen.map(item => item.followed), [[{ name: 'CI / test', state: 'running' }], failed, failed]);
  assert.deepEqual(seen[0].list, ['running', 'running']);
  assert.deepEqual(seen[1].list, ['failed']);
  assert.equal(seen[2].list.includes('running'), false, 'after the last run finished: ' + seen[2].list);
  assert.equal(seen[2].list.includes('failed'), true);
});

test('a merged check list keeps its running runs while any followed check is still running', async t => {
  const f = fixture(t);
  f.recordMerge();
  const gh = github(ago(5));
  gh.rollup = [run('lint', 'FAILURE'), run('test')];
  await f.poll(gh.read);
  assert.deepEqual(f.list(), [{ name: 'lint', result: 'failed' }, { name: 'test', result: 'running' }]);
});

test('six hours after the merge, a failed last read leaves no running check in the list', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t);
  f.recordMerge();
  const gh = github(ago(5));
  const passed = Array.from({ length: 29 }, (_, n) => 'lint ' + String(n).padStart(2, '0'));
  gh.rollup = [...passed.map(name => run(name, 'SUCCESS')), run('test a'), run('test b')];
  await f.poll(gh.read);
  assert.equal(f.list().filter(item => item.result === 'running').length, 1);
  assert.equal(f.story().prObservation.moreChecks, 1);
  t.mock.timers.setTime(Date.now() + 6 * 3600000);
  gh.down = true;
  assert.equal((await f.poll(gh.read)).length, 1);
  assert.deepEqual(f.followed().filter(item => item.state !== 'passed'), [{ name: 'CI / test a', state: 'unknown' }, { name: 'CI / test b', state: 'unknown' }]);
  assert.deepEqual(f.list(), passed.map(name => ({ name, result: 'passed' })));
  assert.equal(f.story().prObservation.moreChecks, 1);
});

test('a merge never read in six hours leaves no check from before the merge as running', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t);
  const gh = github(ago(0));
  gh.merged = false;
  gh.rollup = [run('lint', 'SUCCESS'), run('test')];
  await f.poll(gh.read);
  assert.deepEqual(f.list().map(item => item.result), ['passed', 'running']);
  f.recordMerge();
  t.mock.timers.setTime(Date.now() + 6 * 3600000);
  gh.down = true;
  await f.poll(gh.read);
  assert.equal(f.story().mergedChecks.unreadable, true);
  assert.deepEqual(f.list(), [{ name: 'lint', result: 'passed' }]);
});

test('an Azure DevOps list from policy results drops running checks its build runs have finished', async t => {
  const f = fixture(t, AZURE);
  f.recordMerge();
  const policy = (type, displayName, status, context) => ({ status, context, configuration: { type: { displayName: type }, settings: { displayName }, isBlocking: true, isEnabled: true } });
  const runner = async (file, args) => {
    const said = args.join(' ');
    let answer;
    if (said.startsWith('repos pr show')) {
      answer = { pullRequestId: 12, status: 'completed', closedDate: ago(5), lastMergeSourceCommit: { commitId: HEAD }, reviewers: [], creationDate: ago(60),
        repository: { id: GUID, webUrl: ORG + '/Proj/_git/repo', project: { id: GUID } } };
    } else if (said.startsWith('repos pr policy list')) {
      answer = [policy('Build', 'Nightly', 'running', { buildId: 5 }), policy('Status', 'Scan', 'approved')];
    } else if (said.startsWith('devops invoke')) {
      answer = { value: [] };
    } else {
      answer = { status: 'completed', result: 'succeeded', finishTime: new Date().toISOString() };
    }
    return { stdout: JSON.stringify(answer) };
  };
  assert.deepEqual(await f.poll((url, signal, posted, { runs }) => readAzurePr(url, signal, posted, { run: runner, runs })), []);
  assert.deepEqual(f.followed(), [{ name: 'Nightly', state: 'passed' }]);
  assert.deepEqual(f.list(), [{ name: 'Scan', result: 'passed' }]);
});

test('a merge first seen with following already finished stores no running check and records nothing again', async t => {
  const f = fixture(t);
  const gh = github(ago(5));
  gh.rollup = [run('test', 'FAILURE'), run('test')];
  assert.deepEqual(await f.poll(gh.read), []);
  assert.deepEqual(f.followed(), [{ name: 'CI / test', state: 'failed' }]);
  assert.deepEqual(f.list(), [{ name: 'test', result: 'failed' }]);
  const { revision } = f.story();
  await f.poll(gh.read);
  assert.equal(f.story().revision, revision);
  assert.deepEqual(f.record('pr-observed', { url: PR, observation: gh.observation }), { unchanged: true });
  assert.deepEqual(f.list(), [{ name: 'test', result: 'failed' }]);
});
