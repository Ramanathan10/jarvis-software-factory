import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as storeModule from './store.mjs';
import * as watcherModule from './watcher.mjs';

const { FOLLOW_MS, InputError } = storeModule;
const { readAzurePr, summarizePr, watchOnce } = watcherModule;

const PR = 'https://github.com/example/repo/pull/9';
const LESSON = 'https://github.com/example/skills/pull/4';
const OTHER = 'https://github.com/example/skills/pull/5';
const HEAD = 'd'.repeat(40);
const ORG = 'https://dev.azure.com/org';
const AZURE = ORG + '/Proj/_git/repo/pullrequest/12';
const PROJECT = '0a1b2c3d-1111-2222-3333-444455556666';
const MERGED_AT = '2026-03-01T12:00:00.000Z';
const BEFORE = '2026-03-01T11:00:00.000Z';
const AFTER = '2026-03-01T13:00:00.000Z';

const summary = (statusCheckRollup, extra = {}) => summarizePr({ state: 'MERGED', headRefOid: HEAD, mergedAt: MERGED_AT, statusCheckRollup, ...extra });
const run = (name, conclusion, extra = {}) => ({ name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion ?? '', ...extra });

test('the failed check names of a GitHub read are sorted and cut to ten', () => {
  const names = ['l', 'c', 'a', 'k', 'b', 'j', 'd', 'i', 'e', 'h', 'f', 'g'];
  const found = summary(names.map(name => run(name, 'FAILURE')));
  assert.deepEqual(found.failures, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
  assert.equal(found.failedCount, 12);
});

test('only a merged GitHub read with a merge time carries the merge time and the checks', () => {
  const closed = summary([run('a', 'SUCCESS')]);
  assert.equal(closed.mergedAt, MERGED_AT);
  assert.equal('followed' in closed, true);
  for (const extra of [{ state: 'OPEN' }, { state: 'CLOSED' }, { mergedAt: null }]) {
    const found = summary([run('a', 'SUCCESS')], extra);
    assert.equal('mergedAt' in found, false, JSON.stringify(extra));
    assert.equal('followed' in found, false, JSON.stringify(extra));
  }
});

test('a merged GitHub read names, links and times each check run and commit status', () => {
  const found = summary([
    run('ubuntu', 'SUCCESS', { workflowName: 'Tests', detailsUrl: 'https://ci.example.com/1', completedAt: AFTER, startedAt: BEFORE }),
    run('windows', null, { workflowName: 'Tests', detailsUrl: 'https://ci.example.com/2', completedAt: '0001-01-01T00:00:00Z', startedAt: BEFORE }),
    { context: 'ci/external', state: 'FAILURE', targetUrl: 'https://ci.example.com/3', startedAt: AFTER },
    null,
  ]);
  assert.equal(found.mergedAt, MERGED_AT);
  assert.deepEqual(found.followed, [
    { name: 'Tests / ubuntu', url: 'https://ci.example.com/1', state: 'passed', endedAt: AFTER },
    { name: 'Tests / windows', url: 'https://ci.example.com/2', state: 'running', endedAt: undefined },
    { name: 'ci/external', url: 'https://ci.example.com/3', state: 'failed', endedAt: AFTER },
    { name: '', url: undefined, state: 'running', endedAt: undefined },
  ]);
});

function fakeStore(story, answer = () => ({})) {
  const events = [];
  return {
    events,
    watchTargets: () => [structuredClone({ id: 'WATCH-1', revision: 1, pr: PR, phase: 'merge', ...story })],
    record(event) {
      events.push(structuredClone(event));
      return answer(event, events.length);
    },
  };
}

async function watched(story, observation, answer) {
  const store = fakeStore(story, answer);
  const reads = [];
  const warnings = [];
  await watchOnce(store, {
    readPr: async (url, signal, posted, options) => {
      reads.push({ url, posted, options });
      if (observation instanceof Error) throw observation;
      return structuredClone(observation);
    },
    warn: text => warnings.push(text),
  });
  return { events: store.events, reads, warnings };
}

const merged = checks => ({ head: HEAD, status: 'merged', failedCount: 0, failures: [], mergedAt: MERGED_AT, followed: checks });
const running = (name, extra = {}) => ({ name, url: 'https://ci.example.com/run', state: 'running', ...extra });
const sent = async (checks, story = {}) => (await watched(story, merged(checks))).events[0].observation.followed;
const ciWarning = 'Hawkeye could not observe WATCH-1. Check GitHub CLI access to github.com and the next poll.';

test('a followed check name is trimmed, cut to 160 characters and never empty', async () => {
  const names = (await sent([
    running('   ' + 'a'.repeat(200)),
    running('b'.repeat(159) + ' tail'),
    running('  padded  '),
    running(undefined),
  ])).map(check => check.name);
  assert.deepEqual(names, ['a'.repeat(160), 'b'.repeat(159), 'padded', 'Unnamed check']);
});

test('only a link that starts with http or https is kept', async () => {
  const links = (await sent([
    running('plain', { url: 'http://ci.example.com/1' }),
    running('secure', { url: 'https://ci.example.com/2' }),
    running('script', { url: 'javascript:open("https://ci.example.com")' }),
    running('missing', { url: undefined }),
  ])).map(check => check.url);
  assert.deepEqual(links, ['http://ci.example.com/1', 'https://ci.example.com/2', '', '']);
});

test('a check that ended exactly at the merge, or has no end time and was not followed, is left out', async () => {
  const checks = await sent([
    { name: 'at the merge', url: '', state: 'failed', endedAt: MERGED_AT },
    { name: 'no end time', url: '', state: 'failed' },
    { name: 'old', url: '', state: 'failed', endedAt: BEFORE },
    { name: 'late', url: '', state: 'failed', endedAt: AFTER },
  ]);
  assert.deepEqual(checks, [{ name: 'late', url: '', state: 'failed' }]);
});

test('a followed check that finishes without an end time is still reported', async () => {
  const mergedChecks = { head: HEAD, mergedAt: new Date().toISOString(), read: true, checks: [running('gate')] };
  const checks = await sent([
    { name: 'gate', url: '', state: 'failed' },
    { name: 'never followed', url: '', state: 'failed' },
  ], { mergedChecks });
  assert.deepEqual(checks, [{ name: 'gate', url: '', state: 'failed' }]);
});

test('of two runs with one name and one state, the first link is kept', async () => {
  const checks = await sent([running('build', { url: 'https://ci.example.com/1' }), running('build', { url: 'https://ci.example.com/2' })]);
  assert.deepEqual(checks, [{ name: 'build', url: 'https://ci.example.com/1', state: 'running' }]);
});

test('a merged read without checks is recorded as it is and warns nobody', async () => {
  const observation = { head: HEAD, status: 'merged', failedCount: 0, failures: [] };
  const { events, warnings } = await watched({}, observation);
  assert.deepEqual(warnings, []);
  assert.deepEqual(events.map(event => [event.type, event.observation]), [['pr-observed', observation]]);
});

const open = { head: HEAD, status: 'passed', failedCount: 0, failures: [] };
const recorded = mergedAt => ({
  phase: 'retro', retro: { mergedAt }, mergedChecks: { head: HEAD, mergedAt, read: true, checks: [running('gate')] },
});

test('once the merge is recorded, a read that still shows the pull request open writes and warns nothing', async () => {
  const { events, warnings } = await watched(recorded(new Date().toISOString()), open);
  assert.deepEqual(events, []);
  assert.deepEqual(warnings, []);
});

test('past the limit, a read that still shows the pull request open asks the store to give up', async () => {
  const { events, warnings } = await watched(recorded(new Date(Date.now() - FOLLOW_MS - 60000).toISOString()), open);
  assert.deepEqual(events.map(event => [event.type, event.url, event.observation]), [['merged-checks', PR, undefined]]);
  assert.deepEqual(warnings, []);
});

test('a failed read gives up at the limit and not one millisecond before it', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(MERGED_AT) + FOLLOW_MS - 1 });
  const early = await watched(recorded(MERGED_AT), new Error('offline'));
  assert.deepEqual(early.events, []);
  assert.deepEqual(early.warnings, [ciWarning]);
  t.mock.timers.setTime(Date.parse(MERGED_AT) + FOLLOW_MS);
  const due = await watched(recorded(MERGED_AT), new Error('offline'));
  assert.deepEqual(due.events.map(event => event.type), ['merged-checks']);
});

test('a failed read of a pull request with no checks to follow writes nothing', async () => {
  const { events, warnings } = await watched({}, new Error('offline'));
  assert.deepEqual(events, []);
  assert.deepEqual(warnings, [ciWarning]);
});

test('giving up ignores a conflicting write and reports every other failure', async () => {
  const story = recorded(new Date(Date.now() - FOLLOW_MS - 60000).toISOString());
  const refuses = error => () => {
    throw error;
  };
  const { warnings } = await watched(story, new Error('offline'), refuses(new InputError('Story changed.', 409)));
  assert.deepEqual(warnings, [ciWarning]);
  const others = [new InputError('Bad event.'), Object.assign(new Error('disk full'), { status: 409 }), new Error('disk full')];
  for (const error of others) {
    await assert.rejects(watched(story, new Error('offline'), refuses(error)), thrown => thrown === error);
  }
});

test('the read is given only the pipeline runs still running, the replies already posted and the replies owed', async () => {
  const live = { id: '1', result: 'running', head: HEAD };
  const owed = [{ thread: 'thread-1' }, { thread: 'thread-2' }];
  const story = { pipelineRuns: [live, { id: '2', result: 'succeeded', head: HEAD }], prPosted: ['reply-1'] };
  const first = await watched(story, open);
  assert.deepEqual(first.reads, [{ url: PR, posted: ['reply-1'], options: { runs: [live], owed: [] } }]);
  const second = await watched({}, open);
  assert.deepEqual(second.reads, [{ url: PR, posted: [], options: { runs: [], owed: [] } }]);
  const third = await watched({ ...story, prOwed: owed }, open);
  assert.deepEqual(third.reads, [{ url: PR, posted: ['reply-1'], options: { runs: [live], owed } }]);
});

test('a story waiting on lesson pull requests reads each with its posted replies and not its own merged one', async () => {
  const story = {
    phase: 'lessons',
    retro: { mergedAt: MERGED_AT, lessonPrs: [{ url: LESSON, posted: ['reply-2'] }, { url: OTHER }] },
  };
  const { events, reads, warnings } = await watched(story, open, (event, count) => ({ revision: count + 1 }));
  assert.deepEqual(reads.map(read => [read.url, read.posted]), [[LESSON, ['reply-2']], [OTHER, []]]);
  assert.deepEqual(events.map(event => [event.type, event.url, event.revision]), [['pr-observed', LESSON, 1], ['pr-observed', OTHER, 2]]);
  assert.deepEqual(warnings, []);
});

test('a write that changes nothing leaves the revision for the next write', async () => {
  const story = { phase: 'lessons', retro: { mergedAt: MERGED_AT, lessonPrs: [{ url: LESSON }, { url: OTHER }] } };
  const { events } = await watched(story, open, () => ({ unchanged: true }));
  assert.deepEqual(events.map(event => event.revision), [1, 1]);
});

const BUILD_LINK = ORG + '/' + PROJECT + '/_build/results?buildId=';
const policy = (type, status, { settings, context, ...configuration } = {}) => ({
  status, context, completedDate: status === 'running' ? null : AFTER,
  configuration: { isBlocking: true, isEnabled: true, type: { displayName: type }, settings, ...configuration },
});

async function azureRead({ policies = [], builds = {}, runs, status = 'completed', closedDate = MERGED_AT } = {}) {
  const az = async (file, args) => {
    const line = args.join(' ');
    if (line.startsWith('repos pr show')) {
      return { stdout: JSON.stringify({ pullRequestId: 12, status, closedDate, creationDate: BEFORE, lastMergeSourceCommit: { commitId: HEAD }, reviewers: [],
        repository: { id: 'aabbccdd-7777-8888-9999-000011112222', webUrl: ORG + '/Proj/_git/repo', project: { id: PROJECT } } }) };
    }
    if (line.startsWith('repos pr policy list')) return { stdout: JSON.stringify(policies) };
    if (line.startsWith('devops invoke')) return { stdout: JSON.stringify({ value: [] }) };
    const id = args[args.indexOf('--id') + 1];
    assert.ok(line.startsWith('pipelines runs show') && builds[id], 'unexpected az call: ' + line);
    return { stdout: JSON.stringify(builds[id]) };
  };
  return readAzurePr(AZURE, undefined, [], { run: az, ...(runs ? { runs } : {}) });
}

const plainCheck = (name, state, endedAt) => ({ name, url: AZURE, state, endedAt });

test('only a completed Azure DevOps pull request with a close time carries the merge time and the checks', async () => {
  const closed = await azureRead({ policies: [policy('Status', 'approved')] });
  assert.equal(closed.mergedAt, MERGED_AT);
  assert.equal('followed' in closed, true);
  for (const options of [{ status: 'abandoned' }, { status: 'active' }, { closedDate: null }]) {
    const found = await azureRead({ policies: [policy('Status', 'approved')], ...options });
    assert.equal('mergedAt' in found, false, JSON.stringify(options));
    assert.equal('followed' in found, false, JSON.stringify(options));
  }
});

test('each Azure DevOps Status policy is named, linked and timed from the policy', async () => {
  const found = await azureRead({ policies: [
    null,
    policy('Status', 'approved', { settings: { displayName: 'Shown', statusName: 'internal' } }),
    policy('Status', 'rejected', { settings: { statusName: 'only-status' } }),
    policy('Status', 'broken'),
    policy('Status', 'running', { settings: { displayName: 'waiting' } }),
    policy('Status', 'approved', { isEnabled: false }),
    policy('Status', 'approved', { isBlocking: false }),
    policy('Comment requirements', 'approved'),
    policy('Status', 'approved', { context: { buildId: 5 }, settings: { displayName: 'with build id' } }),
  ] });
  assert.equal(found.mergedAt, MERGED_AT);
  assert.deepEqual(found.followed, [
    plainCheck('Shown', 'passed', AFTER),
    plainCheck('only-status', 'failed', AFTER),
    plainCheck('Status', 'failed', AFTER),
    plainCheck('waiting', 'running', undefined),
    plainCheck('with build id', 'passed', AFTER),
  ]);
});

test('an Azure DevOps Build policy without a numeric build id is read from the policy', async () => {
  const found = await azureRead({ policies: [
    policy('Build', 'approved', { settings: { displayName: 'none' } }),
    policy('Build', 'approved', { settings: { displayName: 'leading' }, context: { buildId: 'x5' } }),
    policy('Build', 'approved', { settings: { displayName: 'trailing' }, context: { buildId: '5x' } }),
  ] });
  assert.deepEqual(found.followed, ['none', 'leading', 'trailing'].map(name => plainCheck(name, 'passed', AFTER)));
});

test('an Azure DevOps build is named and linked from its policy, then its run, then its id', async () => {
  const web = id => ({ web: { href: ORG + '/web/' + id } });
  const done = { status: 'completed', result: 'succeeded', finishTime: AFTER };
  const found = await azureRead({
    policies: [
      policy('Build', 'running', { settings: { displayName: 'Validation' }, context: { buildId: 1 } }),
      policy('Build', 'running', { context: { buildId: 2 } }),
      policy('Build', 'running', { context: { buildId: 3 } }),
      policy('Build', 'running', { context: { buildId: 4 } }),
    ],
    builds: {
      1: { ...done, definition: { name: 'nightly' }, _links: web(1) },
      2: { ...done, definition: { name: 'nightly' }, _links: {} },
      3: { ...done },
      4: { status: 'inProgress', finishTime: null, _links: web(4) },
    },
  });
  assert.deepEqual(found.followed, [
    { name: 'Validation', url: ORG + '/web/1', state: 'passed', endedAt: AFTER },
    { name: 'nightly', url: BUILD_LINK + '2', state: 'passed', endedAt: AFTER },
    { name: 'Build 3', url: BUILD_LINK + '3', state: 'passed', endedAt: AFTER },
    { name: 'Build 4', url: ORG + '/web/4', state: 'running', endedAt: undefined },
  ]);
});

test('only a recorded pipeline run with a numeric id on the merged head is read', async () => {
  const found = await azureRead({
    runs: [
      { id: 'x91', head: HEAD, name: 'leading' },
      { id: '91x', head: HEAD, name: 'trailing' },
      { id: '92', head: 'e'.repeat(40), name: 'other head' },
      { id: '91', head: HEAD, name: 'Deploy check' },
    ],
    builds: { 91: { status: 'inProgress' } },
  });
  assert.deepEqual(found.followed, [{ name: 'Deploy check', url: BUILD_LINK + '91', state: 'running', endedAt: undefined }]);
});
