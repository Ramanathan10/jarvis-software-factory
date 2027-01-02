import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import * as storeModule from './store.mjs';
import { HEAD, PR, ago, check, closeMerged, merged, runLink, toPublished, writer } from '../e2e/merged-checks.mjs';
import * as watcherModule from './watcher.mjs';

// Read as namespaces so this file also loads on the base commit, where some names do not exist.
const { followsChecks, unseenFailures } = storeModule;
const { readAzurePr, readGitHubPr, watchOnce } = watcherModule;

const ID = 'CHECKS-1';
const HOUR = 60;

function fixture(t, { url = PR } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'merged-checks-'));
  const path = join(directory, 'stories.db');
  let store = openStore(path);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  store.record({ story: ID, key: ID + '-start', type: 'create', title: 'Story', detail: 'Brief.', branch: 'story/checks', worktree: '/worktrees/checks', harness: 'Codex' });
  const first = writer(store, ID);
  first('handoff', { detail: 'Context pack ready.' });
  toPublished(first, url);
  const record = (type, input) => writer(store, ID)(type, input);
  const story = () => store.handover(ID).story;
  const history = () => store.history(ID).sort((a, b) => a.seq - b.seq);
  const reads = [];
  const poll = async observation => {
    const warnings = [];
    const changes = await watchOnce(store, {
      readPr: async target => {
        reads.push(target);
        if (observation instanceof Error) throw observation;
        return structuredClone(observation);
      },
      warn: text => warnings.push(text),
    });
    return { changes, warnings };
  };
  const reopen = () => {
    store.close();
    store = openStore(path);
  };
  return {
    record, story, history, poll, reads, reopen,
    get store() { return store; },
    checks: () => story().mergedChecks?.checks ?? [],
    state: name => story().mergedChecks?.checks.find(item => item.name === name)?.state,
    followed: () => followsChecks(story().mergedChecks),
    watched: () => store.watchTargets().some(item => item.id === ID),
  };
}

const running = (mergedAt = ago(5)) => merged([check('Tests / ubuntu', 'running'), check('Tests / windows', 'running')], mergedAt);
const results = (windows, ubuntu, mergedAt) => merged([check('Tests / ubuntu', ubuntu, ago(1)), check('Tests / windows', windows, ago(1))], mergedAt);
const states = f => Object.fromEntries(f.checks().map(item => [item.name, item.state]));

function assertNames(detail) {
  assert.ok(detail.includes('Tests / ubuntu'), detail);
  assert.ok(detail.includes('Tests / windows'), detail);
  assert.ok(detail.includes(HEAD.slice(0, 12)), detail);
}

async function closedRunning(t, mergedAt) {
  const f = fixture(t);
  f.record('retro-start', { detail: 'Review lessons.' });
  await f.poll(running(mergedAt));
  f.record('merged', { detail: 'Merged at 1234abc.' });
  f.record('handoff', { detail: 'Lessons recorded.' });
  assert.equal(f.story().phase, 'closed');
  return f;
}

test('a merge with checks running records an event naming each running check and the head', async t => {
  const f = fixture(t);
  await f.poll(running());
  const seen = f.history().find(event => event.type === 'pr-observed');
  assertNames(seen.detail);
  assert.equal(f.story().mergedChecks.head, HEAD);
  assert.deepEqual(states(f), { 'Tests / ubuntu': 'running', 'Tests / windows': 'running' });
  assert.equal(f.checks()[0].url.startsWith('https://github.com/example/repo/actions/runs/'), true);
});

test('a merged event recorded after the merge was read names the running checks and the head', async t => {
  const f = fixture(t);
  await f.poll(running());
  f.record('merged', { detail: 'Merged at 1234abc.' });
  const event = f.history().findLast(item => item.type === 'merged');
  assert.match(event.detail, /Merged at 1234abc\./);
  assertNames(event.detail);
});

test('when Jarvis records the merge first, the next read names the running checks and records the merge as observed', async t => {
  const f = fixture(t);
  f.record('merged', { detail: 'Merged at 1234abc.' });
  assert.ok(f.watched());
  const before = f.history().length;
  await f.poll(running());
  const added = f.history().slice(before);
  assert.equal(added.length, 1, JSON.stringify(added.map(event => event.type)));
  assertNames(added[0].detail);
  assert.equal(f.story().prObservation.status, 'merged');
  assert.equal(f.story().prObservation.head, HEAD);
});

test('checks that later pass are recorded after a restart and on a closed story, and reads then stop', async t => {
  const f = await closedRunning(t);
  assert.ok(f.watched(), 'a closed story with running checks is still read');
  f.reopen();
  const pending = f.store.pending().length;
  const { changes } = await f.poll(results('passed', 'passed'));
  assert.deepEqual(states(f), { 'Tests / ubuntu': 'passed', 'Tests / windows': 'passed' });
  assert.equal(f.story().phase, 'closed');
  assert.deepEqual(changes, [], 'a passing result wakes nobody');
  assert.equal(f.store.pending().length, pending, 'a passing result creates no pending event');
  assert.equal(f.watched(), false);
  const read = f.reads.length;
  await f.poll(results('passed', 'passed'));
  assert.equal(f.reads.length, read);
});

test('checks that later fail are recorded with their run link after a restart, without reopening the story', async t => {
  const f = await closedRunning(t);
  f.reopen();
  const pending = f.store.pending().length;
  const { changes } = await f.poll(merged([check('Tests / ubuntu', 'running'), check('Tests / windows', 'failed', ago(1))]));
  assert.deepEqual(states(f), { 'Tests / ubuntu': 'running', 'Tests / windows': 'failed' });
  assert.equal(f.checks().find(item => item.name === 'Tests / windows').url, runLink('Tests / windows'));
  assert.equal(f.story().phase, 'closed');
  assert.deepEqual(changes, []);
  assert.equal(f.store.pending().length, pending);
  assert.ok(f.watched(), 'the other check is still followed');
});

test('a read that changes no state, link or set of checks writes nothing', async t => {
  const f = await closedRunning(t);
  const revision = f.story().revision;
  await f.poll(running(f.story().mergedChecks.mergedAt));
  assert.equal(f.story().revision, revision);
  assert.equal(f.reads.length, 2);
});

test('a new unfinished check joins while others run, and nothing is written once all have finished', async t => {
  const f = await closedRunning(t);
  await f.poll(merged([check('Tests / ubuntu', 'running'), check('Tests / windows', 'running'), check('Greptile Review', 'running')]));
  assert.equal(f.state('Greptile Review'), 'running');
  await f.poll(merged([check('Tests / ubuntu', 'passed', ago(1)), check('Tests / windows', 'passed', ago(1)), check('Greptile Review', 'passed', ago(1))]));
  assert.equal(f.state('Greptile Review'), 'passed');
  const revision = f.story().revision;
  await f.poll(merged([check('Late', 'failed', ago(1))]));
  assert.equal(f.story().revision, revision);
  assert.equal(f.state('Late'), undefined);
});

test('a check that finished after the merge but before the first read is reported, and one that failed before the merge is not', async t => {
  const f = fixture(t);
  await f.poll(merged([check('before', 'failed', ago(30)), check('passed before', 'passed', ago(30)), check('after', 'failed', ago(2))], ago(10)));
  assert.deepEqual(states(f), { after: 'failed' });
});

test('a merge with no check unfinished follows nothing and is not read again', async t => {
  const f = fixture(t);
  await f.poll(merged([check('Tests', 'passed', ago(30))], ago(10)));
  assert.deepEqual(f.checks(), []);
  assert.ok(f.story().mergedChecks, 'the merge is marked as read');
  const detail = f.history().findLast(event => event.type === 'pr-observed').detail;
  assert.equal(detail.includes('Tests'), false, detail);
  await f.poll(merged([], ago(10)));
  assert.equal(f.reads.length, 1);
});

for (const [name, last] of [['still reads running', 'running'], ['fails', 'error']]) {
  test('six hours after the merge a check whose last read ' + name + ' is unknown and reads stop', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const f = await closedRunning(t);
    const mergedAt = f.story().mergedChecks.mergedAt;
    t.mock.timers.setTime(Date.parse(mergedAt) + (6 * HOUR - 1) * 60000);
    await f.poll(new Error('offline'));
    assert.equal(f.state('Tests / windows'), 'running', 'still followed before the limit');
    t.mock.timers.setTime(Date.parse(mergedAt) + (6 * HOUR + 1) * 60000);
    f.reopen();
    await f.poll(last === 'error' ? new Error('offline') : running(mergedAt));
    assert.deepEqual(states(f), { 'Tests / ubuntu': 'unknown', 'Tests / windows': 'unknown' });
    assert.equal(f.watched(), false);
    const read = f.reads.length;
    await f.poll(running(mergedAt));
    assert.equal(f.reads.length, read);
  });
}

test('the one read after the limit records a result that has arrived', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = await closedRunning(t);
  const mergedAt = f.story().mergedChecks.mergedAt;
  t.mock.timers.setTime(Date.parse(mergedAt) + 7 * HOUR * 60000);
  await f.poll(merged([check('Tests / ubuntu', 'running'), check('Tests / windows', 'failed', ago(60))], mergedAt));
  assert.deepEqual(states(f), { 'Tests / ubuntu': 'unknown', 'Tests / windows': 'failed' });
  assert.equal(f.watched(), false);
});

test('a merge first read days late still reports the failure', async t => {
  const f = fixture(t);
  closeMerged(f.record);
  assert.ok(f.watched());
  await f.poll(merged([check('Tests', 'failed', ago(47 * HOUR))], ago(48 * HOUR)));
  assert.equal(f.state('Tests'), 'failed');
  assert.equal(f.watched(), false);
});

test('an unread merge past the limit stops being read when the read fails', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t);
  closeMerged(f.record);
  t.mock.timers.setTime(Date.now() + 7 * HOUR * 60000);
  await f.poll(new Error('offline'));
  assert.equal(f.watched(), false);
  assert.equal(f.reads.length, 1);
});

test('checks-seen is accepted on a closed story, keeps its phase and is never pending', async t => {
  const f = await closedRunning(t);
  await f.poll(results('failed', 'passed'));
  const pending = f.store.pending().length;
  f.record('checks-seen');
  assert.equal(f.story().phase, 'closed');
  assert.equal(f.store.pending().length, pending);
  assert.equal(f.state('Tests / windows'), 'failed');
});

const rollup = (name, conclusion, extra = {}) => ({
  __typename: 'CheckRun', workflowName: 'Tests', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion ?? '',
  startedAt: ago(40), completedAt: conclusion ? ago(1) : '0001-01-01T00:00:00Z', detailsUrl: 'https://github.com/example/repo/actions/runs/1/job/' + encodeURIComponent(name), ...extra,
});

const gh = (statusCheckRollup, mergedAt) => async (file, args) => ({
  stdout: JSON.stringify(args[0] === 'pr'
    ? { url: PR, state: 'MERGED', headRefOid: HEAD, mergedAt, statusCheckRollup }
    : { data: { repository: { pullRequest: {
      headRefOid: HEAD, createdAt: ago(60),
      latestOpinionatedReviews: { pageInfo: { hasNextPage: false }, nodes: [] }, reviews: { pageInfo: { hasNextPage: false }, nodes: [] },
      reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { pageInfo: { hasNextPage: false }, nodes: [] },
    } } } }),
});

async function githubRead(f, statusCheckRollup, mergedAt = ago(10)) {
  const calls = [];
  const run = gh(statusCheckRollup, mergedAt);
  await watchOnce(f.store, {
    readPr: (url, signal, posted, options) => readGitHubPr(url, signal, posted, { ...options, run: async (file, args) => { calls.push(args); return run(file, args); } }),
    warn: text => assert.fail(text),
  });
  return calls;
}

test('a GitHub merged read follows the unfinished check runs and commit statuses, named and linked', async t => {
  const f = fixture(t);
  const calls = await githubRead(f, [
    rollup('windows', null),
    rollup('ubuntu', 'SUCCESS'),
    rollup('macos', 'CANCELLED'),
    rollup('early', 'FAILURE', { completedAt: ago(30) }),
    { __typename: 'StatusContext', context: 'ci/external', state: 'PENDING', targetUrl: 'https://ci.example.com/run/5', startedAt: ago(20) },
  ]);
  assert.ok(calls[0][calls[0].indexOf('--json') + 1].split(',').includes('mergedAt'));
  const found = part => f.checks().find(item => item.name.includes(part));
  assert.equal(f.checks().length, 4, JSON.stringify(f.checks()));
  assert.equal(found('windows').state, 'running');
  assert.match(found('windows').name, /Tests/);
  assert.equal(found('windows').url, 'https://github.com/example/repo/actions/runs/1/job/windows');
  assert.equal(found('ubuntu').state, 'passed');
  assert.equal(found('macos').state, 'failed');
  assert.equal(found('ci/external').state, 'running');
  assert.equal(found('ci/external').url, 'https://ci.example.com/run/5');
  assert.equal(found('early'), undefined);
});

test('runs sharing a workflow and check name collapse to the worst state and its link', async t => {
  const f = fixture(t);
  const link = n => ({ detailsUrl: 'https://github.com/example/repo/actions/runs/' + n });
  await githubRead(f, [
    rollup('build', 'SUCCESS', link(1)), rollup('build', 'FAILURE', link(2)), rollup('build', null, link(3)),
    rollup('lint', 'SUCCESS', link(4)), rollup('lint', null, link(5)),
    rollup('lint', null, { workflowName: 'Nightly', ...link(6) }),
  ]);
  assert.equal(f.checks().length, 3, JSON.stringify(f.checks()));
  const build = f.checks().find(item => item.name.includes('build'));
  assert.equal(build.state, 'failed');
  assert.equal(build.url, link(2).detailsUrl);
  const lint = f.checks().find(item => item.name.includes('lint') && item.name.includes('Tests'));
  assert.equal(lint.state, 'running');
  assert.equal(lint.url, link(5).detailsUrl);
});

for (const failing of ['Linux', 'Windows']) {
  test('GitHub jobs sharing one buildId keep their own names and results when ' + failing + ' fails', async t => {
    const f = fixture(t);
    const link = job => ORG + '/Proj/_build/results?buildId=500&view=logs&jobId=' + job;
    const job = (name, conclusion) => rollup(name, conclusion, { workflowName: '', detailsUrl: link(name) });
    const results = () => f.checks().map(item => [item.name, item.state, item.url]).sort();
    const mergedAt = ago(10);
    await githubRead(f, [job('Linux', null), job('Windows', null)], mergedAt);
    assert.deepEqual(results(), [['Linux', 'running', link('Linux')], ['Windows', 'running', link('Windows')]]);
    const state = name => (name === failing ? 'failed' : 'passed');
    await githubRead(f, ['Linux', 'Windows'].map(name => job(name, name === failing ? 'FAILURE' : 'SUCCESS')), mergedAt);
    assert.deepEqual(results(), [['Linux', state('Linux'), link('Linux')], ['Windows', state('Windows'), link('Windows')]]);
    assert.deepEqual(unseenFailures(f.story().mergedChecks).map(item => item.name), [failing]);
  });
}

test('at most 30 checks are followed,failed first, with links of at most 500 characters', async t => {
  const f = fixture(t);
  const long = name => ({ detailsUrl: 'https://github.com/example/repo/actions/runs/' + name + '?q=' + 'x'.repeat(2000) });
  const many = [
    ...Array.from({ length: 40 }, (_, n) => rollup('running-' + n, null, long('r' + n))),
    ...Array.from({ length: 5 }, (_, n) => rollup('failed-' + n, 'FAILURE', long('f' + n))),
  ];
  await githubRead(f, many);
  assert.equal(f.checks().length, 30);
  assert.equal(f.checks().filter(item => item.state === 'failed').length, 5);
  assert.ok(f.checks().every(item => item.url.length <= 500), 'a link is longer than 500 characters');
});

const ORG = 'https://dev.azure.com/org';
const AZURE = ORG + '/Proj/_git/repo/pullrequest/12';
const PROJECT = '0a1b2c3d-1111-2222-3333-444455556666';
const buildLink = id => ORG + '/Proj/_build/results?buildId=' + id;

const buildPolicy = (buildId, status, name = 'Build validation') => ({
  status, context: { buildId }, completedDate: status === 'running' || status === 'queued' ? null : ago(1),
  configuration: { isBlocking: true, isEnabled: true, type: { displayName: 'Build' }, settings: { displayName: name } },
});
const statusPolicy = (status, extra = {}) => ({
  status, completedDate: status === 'running' ? null : ago(1),
  configuration: { isBlocking: true, isEnabled: true, type: { displayName: 'Status' }, settings: { displayName: 'external-gate', statusName: 'external-gate' }, ...extra },
});
const build = (id, status, result, name = 'nightly') => ({
  id, status, result, finishTime: status === 'completed' ? ago(1) : null, definition: { name },
  url: ORG + '/Proj/_apis/build/Builds/' + id, _links: { web: { href: buildLink(id) } },
});

function azureRunner({ policies = [], builds = {}, mergedAt = ago(10) }, calls = []) {
  return async (file, args) => {
    calls.push(args);
    const line = args.join(' ');
    if (line.startsWith('repos pr show')) {
      return { stdout: JSON.stringify({ pullRequestId: 12, status: 'completed', closedDate: mergedAt, creationDate: ago(60), lastMergeSourceCommit: { commitId: HEAD }, reviewers: [],
        repository: { id: 'aabbccdd-7777-8888-9999-000011112222', name: 'repo', webUrl: ORG + '/Proj/_git/repo', project: { id: PROJECT, name: 'Proj' } } }) };
    }
    if (line.startsWith('repos pr policy list')) return { stdout: JSON.stringify(policies) };
    if (line.startsWith('devops invoke')) return { stdout: JSON.stringify({ value: [] }) };
    if (line.startsWith('pipelines runs show')) {
      const id = args[args.indexOf('--id') + 1];
      assert.ok(builds[id], 'unexpected build ' + id);
      if (builds[id] instanceof Error) throw builds[id];
      return { stdout: JSON.stringify(builds[id]) };
    }
    throw new Error('unexpected az call: ' + line);
  };
}

async function azureRead(f, options = {}) {
  const calls = [];
  const run = azureRunner(options, calls);
  await watchOnce(f.store, {
    readPr: (url, signal, posted, options) => readAzurePr(url, signal, posted, { ...options, run }),
    warn: text => assert.fail(text),
  });
  return calls;
}

test('an Azure DevOps merged read takes each build from its run, not its policy, and reports the result later', async t => {
  const f = fixture(t, { url: AZURE });
  closeMerged(f.record);
  const policies = [buildPolicy(77, 'approved'), statusPolicy('running'), statusPolicy('rejected', { isBlocking: false })];
  const calls = await azureRead(f, { policies, builds: { 77: build(77, 'inProgress', null) } });
  const show = calls.find(args => args.join(' ').startsWith('pipelines runs show'));
  assert.ok(show, 'the build was not read');
  assert.equal(show[show.indexOf('--org') + 1], ORG);
  assert.equal(show[show.indexOf('--project') + 1], PROJECT);
  assert.equal(f.checks().length, 2, JSON.stringify(f.checks()));
  assert.deepEqual(f.checks().map(item => item.state), ['running', 'running']);
  const built = f.checks().find(item => item.url.includes('77'));
  assert.ok(built, JSON.stringify(f.checks()));
  f.reopen();
  await azureRead(f, { policies: [buildPolicy(77, 'approved'), statusPolicy('approved')], builds: { 77: build(77, 'completed', 'failed') } });
  assert.deepEqual(f.checks().map(item => item.state).sort(), ['failed', 'passed']);
  assert.equal(f.checks().find(item => item.url.includes('77')).state, 'failed');
  assert.equal(f.watched(), false);
});

for (const [result, state] of [['succeeded', 'passed'], ['failed', 'failed'], ['canceled', 'failed'], ['partiallySucceeded', 'failed']]) {
  test('an Azure DevOps build that ends ' + result + ' reads as ' + state, async t => {
    const f = fixture(t, { url: AZURE });
    await azureRead(f, { policies: [buildPolicy(77, 'running')], builds: { 77: build(77, 'inProgress', null) } });
    f.record('merged', { detail: 'Merged at 1234abc.' });
    await azureRead(f, { policies: [buildPolicy(77, 'running')], builds: { 77: build(77, 'completed', result) } });
    assert.deepEqual(f.checks().map(item => item.state), [state]);
  });
}

test('an Azure DevOps pipeline run recorded as running on the merged head is followed', async t => {
  const f = fixture(t, { url: AZURE });
  f.record('activity', { detail: 'Pipeline started.', run: { name: 'Deploy check', id: '91', head: HEAD, result: 'running', url: buildLink(91) } });
  f.record('activity', { detail: 'Old head.', run: { name: 'Other', id: '92', head: 'e'.repeat(40), result: 'running', url: buildLink(92) } });
  await azureRead(f, { builds: { 91: build(91, 'inProgress', null, 'Deploy check') } });
  assert.deepEqual(f.checks().map(item => item.state), ['running']);
  f.record('merged', { detail: 'Merged at 1234abc.' });
  assert.match(f.checks()[0].url, /91/);
  await azureRead(f, { builds: { 91: build(91, 'completed', 'failed', 'Deploy check') } });
  assert.deepEqual(f.checks().map(item => item.state), ['failed']);
});

function failedShow(id, { timedOut = false } = {}) {
  const cmd = 'az pipelines runs show --id ' + id + ' --project ' + PROJECT + ' --org ' + ORG + ' -o json';
  const stderr = timedOut ? '' : 'ERROR: TF400813: The user is not authorized to access this resource.\r\n';
  return Object.assign(new Error('Command failed: ' + cmd + '\n' + stderr),
    { cmd, stdout: '', stderr, code: timedOut ? null : 1, killed: timedOut, signal: timedOut ? 'SIGTERM' : null });
}

const resultsLink = id => ORG + '/' + PROJECT + '/_build/results?buildId=' + id;
const unnamed = policy => ({ ...policy, configuration: { ...policy.configuration, settings: {} } });
const deployRun = { name: 'Deploy check', id: '91', head: HEAD, result: 'running', url: buildLink(91) };
const readDirect = (options, runs = []) => readAzurePr(AZURE, undefined, [], { run: azureRunner(options), runs });
const shown = checks => checks.map(({ name, url, state }) => ({ name, url, state }));

for (const [shape, timedOut] of [['is refused', false], ['times out', true]]) {
  test('an Azure DevOps build read that ' + shape + ' leaves the pull request read as merged, with the check unread', async () => {
    const found = await readDirect({
      policies: [buildPolicy(77, 'running')],
      builds: { 77: failedShow(77, { timedOut }), 91: failedShow(91, { timedOut }) },
    }, [deployRun]);
    assert.equal(found.status, 'merged');
    assert.deepEqual(shown(found.followed), [
      { name: 'Build validation', url: resultsLink(77), state: 'running' },
      { name: 'Deploy check', url: resultsLink(91), state: 'running' },
    ]);
  });
}

test('a failed Azure DevOps build read does not hide the other builds', async () => {
  const found = await readDirect({
    policies: [buildPolicy(77, 'running'), buildPolicy(78, 'running', 'Second')],
    builds: { 77: failedShow(77), 78: build(78, 'completed', 'failed') },
  });
  assert.deepEqual(found.followed.map(item => [item.name, item.state]), [['Build validation', 'running'], ['Second', 'failed']]);
});

test('an unread Azure DevOps build with no name anywhere but its id is named Build and the id', async () => {
  const found = await readDirect({ policies: [unnamed(buildPolicy(77, 'queued'))], builds: { 77: failedShow(77) } });
  assert.deepEqual(shown(found.followed), [{ name: 'Build 77', url: resultsLink(77), state: 'running' }]);
});

for (const [status, state] of [['approved', 'passed'], ['rejected', 'failed'], ['broken', 'failed']]) {
  test('an unread Azure DevOps build whose policy ended ' + status + ' before the merge takes the policy result and is not followed', async t => {
    const completedDate = ago(30);
    const options = { policies: [{ ...buildPolicy(77, status), completedDate }], builds: { 77: failedShow(77) } };
    const found = await readDirect(options);
    assert.equal(found.status, 'merged');
    assert.deepEqual(found.followed.map(item => [item.state, item.endedAt]), [[state, completedDate]]);
    const f = fixture(t, { url: AZURE });
    await azureRead(f, options);
    assert.equal(f.story().prObservation.status, 'merged');
    assert.deepEqual(f.checks(), []);
    assert.equal(f.story().mergedChecks.read, true);
    assert.equal(f.followed(), false);
  });
}

test('an unread Azure DevOps build whose policy ended after the merge is followed as running', async t => {
  const f = fixture(t, { url: AZURE });
  await azureRead(f, { policies: [buildPolicy(77, 'rejected')], builds: { 77: failedShow(77) } });
  assert.deepEqual(shown(f.checks()), [{ name: 'Build validation', url: resultsLink(77), state: 'running' }]);
  assert.ok(f.followed());
});

for (const [path, id, options, seed] of [
  ['build policy', 77, { policies: [buildPolicy(77, 'running')] }, () => {}],
  ['recorded pipeline run', 91, {}, f => f.record('activity', { detail: 'Pipeline started.', run: deployRun })],
]) {
  test('a ' + path + ' whose build can never be read stays followed for six hours and then reads unknown', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const f = fixture(t, { url: AZURE });
    seed(f);
    const mergedAt = ago(5);
    const read = () => azureRead(f, { ...options, mergedAt, builds: { [id]: failedShow(id) } });
    await read();
    f.record('merged', { detail: 'Merged at 1234abc.' });
    t.mock.timers.setTime(Date.parse(mergedAt) + (6 * HOUR - 1) * 60000);
    await read();
    assert.deepEqual(f.checks().map(item => item.state), ['running']);
    assert.ok(f.followed());
    t.mock.timers.setTime(Date.parse(mergedAt) + (6 * HOUR + 1) * 60000);
    f.reopen();
    await read();
    assert.deepEqual(f.checks().map(item => item.state), ['unknown']);
    assert.equal(f.followed(), false);
  });

  test('a ' + path + ' read after a failed read records the failure', async t => {
    const f = fixture(t, { url: AZURE });
    seed(f);
    await azureRead(f, { ...options, builds: { [id]: failedShow(id) } });
    f.record('merged', { detail: 'Merged at 1234abc.' });
    f.reopen();
    await azureRead(f, { ...options, builds: { [id]: build(id, 'completed', 'failed') } });
    assert.deepEqual(f.checks().map(item => item.state), ['failed']);
    assert.equal(unseenFailures(f.story().mergedChecks).length, 1);
    assert.equal(f.followed(), false);
  });
}

test('a check first named by its build id keeps that name when a later read finds the definition name', async t => {
  const f = fixture(t, { url: AZURE });
  const policies = [unnamed(buildPolicy(77, 'running'))];
  await azureRead(f, { policies, builds: { 77: failedShow(77) } });
  f.record('merged', { detail: 'Merged at 1234abc.' });
  f.reopen();
  await azureRead(f, { policies, builds: { 77: build(77, 'completed', 'failed') } });
  assert.deepEqual(f.checks().map(item => [item.name, item.state]), [['Build 77', 'failed']]);
  assert.deepEqual(unseenFailures(f.story().mergedChecks).map(item => item.name), ['Build 77']);
  assert.equal(f.followed(), false);
});

test('a check first named by its build definition stays one check when a later read of it fails', async t => {
  const f = fixture(t, { url: AZURE });
  const policies = [unnamed(buildPolicy(77, 'running'))];
  await azureRead(f, { policies, builds: { 77: build(77, 'inProgress', null) } });
  f.record('merged', { detail: 'Merged at 1234abc.' });
  await azureRead(f, { policies, builds: { 77: failedShow(77) } });
  assert.deepEqual(f.checks().map(item => [item.name, item.state]), [['nightly', 'running']]);
  f.reopen();
  await azureRead(f, { policies, builds: { 77: build(77, 'completed', 'failed') } });
  assert.deepEqual(f.checks().map(item => [item.name, item.state]), [['nightly', 'failed']]);
});

for (const [path, id, extra, seed, name] of [
  ['build policy', 77, [buildPolicy(77, 'running')], () => {}, 'Build validation'],
  ['build policy without a name', 77, [unnamed(buildPolicy(77, 'running'))], () => {}, 'nightly'],
  ['recorded pipeline run', 91, [], f => f.record('activity', { detail: 'Pipeline started.', run: deployRun }), 'Deploy check'],
]) {
  for (const [result, state] of [['failed', 'failed'], ['succeeded', 'passed']]) {
    test('a failed read of a ' + path + ' already recorded ' + state + ' leaves that result', async t => {
      const f = fixture(t, { url: AZURE });
      seed(f);
      const policies = [...extra, statusPolicy('running')];
      await azureRead(f, { policies, builds: { [id]: build(id, 'completed', result) } });
      f.record('merged', { detail: 'Merged at 1234abc.' });
      if (state === 'failed') f.record('checks-seen');
      f.reopen();
      await azureRead(f, { policies, builds: { [id]: failedShow(id) } });
      assert.deepEqual(f.checks().map(item => [item.name, item.state]).sort(), [[name, state], ['external-gate', 'running']].sort());
      assert.deepEqual(unseenFailures(f.story().mergedChecks), []);
    });
  }
}

test('followed builds whose ids share a first digit keep their own names and results', async t => {
  const f = fixture(t, { url: AZURE });
  const policies = [buildPolicy(77, 'running', 'First'), buildPolicy(78, 'running', 'Second')];
  await azureRead(f, { policies, builds: { 77: build(77, 'inProgress', null), 78: build(78, 'inProgress', null) } });
  f.record('merged', { detail: 'Merged at 1234abc.' });
  await azureRead(f, { policies, builds: { 77: build(77, 'completed', 'failed'), 78: build(78, 'completed', 'succeeded') } });
  assert.deepEqual(f.checks().map(item => [item.name, item.state, item.url]).sort(),
    [['First', 'failed', buildLink(77)], ['Second', 'passed', buildLink(78)]]);
});

test('a running check stays running when its build cannot be read and a same-named build passed', async t => {
  const f = fixture(t, { url: AZURE });
  const policies = [buildPolicy(77, 'running'), buildPolicy(78, 'running')];
  await azureRead(f, { policies, builds: { 77: build(77, 'inProgress', null), 78: build(78, 'inProgress', null) } });
  f.record('merged', { detail: 'Merged at 1234abc.' });
  await azureRead(f, { policies, builds: { 77: failedShow(77), 78: build(78, 'completed', 'succeeded') } });
  assert.deepEqual(f.checks().map(item => [item.name, item.state]), [['Build validation', 'running']]);
  assert.ok(f.followed());
});

test('an unread Azure DevOps build whose policy ended at the merge time takes the policy result and is not followed', async t => {
  const mergedAt = ago(10);
  const options = { mergedAt, policies: [{ ...buildPolicy(77, 'rejected'), completedDate: mergedAt }], builds: { 77: failedShow(77) } };
  const found = await readDirect(options);
  assert.deepEqual(found.followed.map(item => [item.state, item.endedAt]), [['failed', mergedAt]]);
  const f = fixture(t, { url: AZURE });
  await azureRead(f, options);
  assert.equal(f.story().mergedChecks.read, true);
  assert.deepEqual(f.checks(), []);
  assert.equal(f.followed(), false);
});
