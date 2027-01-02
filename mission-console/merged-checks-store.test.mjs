import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import { HEAD, PR, check, merged, toPublished, writer } from '../e2e/merged-checks.mjs';
import * as storeModule from './store.mjs';

// Read as namespaces so this file also loads on the base commit, where some names do not exist.
const { FOLLOW_MS, backgroundEvents, unseenFailures } = storeModule;

const ID = 'CHECKS-2';
const OTHER = 'e'.repeat(40);
const SHORT = HEAD.slice(0, 12);
const START = Date.parse('2026-03-01T12:00:00.000Z');
const AT = new Date(START - 60000).toISOString();

function fixture(t, { url = PR, publish = true } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: START });
  const directory = mkdtempSync(join(tmpdir(), 'merged-checks-store-'));
  const store = openStore(join(directory, 'stories.db'));
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  store.record({ story: ID, key: ID + '-start', type: 'create', title: 'Story', detail: 'Brief.', branch: 'story/checks', worktree: '/worktrees/checks', harness: 'Codex' });
  const record = (type, input) => writer(store, ID)(type, input);
  if (publish) {
    record('handoff', { detail: 'Context pack ready.' });
    toPublished(record, url);
  }
  const story = () => store.handover(ID).story;
  const events = () => store.history(ID).sort((a, b) => a.seq - b.seq);
  return {
    store, record, story, events,
    last: () => events().at(-1),
    follow: (checks, { mergedAt = AT, head = HEAD, url: target = url } = {}) =>
      record('merged-checks', { url: target, observation: merged(checks, mergedAt, head) }),
    observe: observation => record('pr-observed', { url, observation }),
    states: () => story().mergedChecks.checks.map(item => item.name + '=' + item.state),
  };
}

const observation = (status, extra = {}) => ({ head: HEAD, status, failedCount: 0, failures: [], ...extra });
const review = (extra = {}) => ({ approvals: [], changesRequested: [], unresolved: 0, earlier: 0, more: false, keys: [], items: [], ...extra });
const after = t => t.mock.timers.setTime(Date.parse(AT) + FOLLOW_MS);

test('the background events are exactly merged-checks and checks-seen', () => {
  assert.deepEqual([...backgroundEvents], ['merged-checks', 'checks-seen']);
});

test('unseen failures are the failed checks nobody has seen', () => {
  assert.deepEqual(unseenFailures(undefined), []);
  assert.deepEqual(unseenFailures({ checks: [
    { name: 'new', state: 'failed' }, { name: 'old', state: 'failed', seen: true },
    { name: 'running', state: 'running' }, { name: 'passed', state: 'passed' },
  ] }), [{ name: 'new', state: 'failed' }]);
});

test('a merge of a pull request on an unknown host follows nothing', t => {
  const url = 'https://example.com/change/1';
  const f = fixture(t, { url });
  assert.deepEqual(f.follow([check('a', 'running')]), { unchanged: true });
  f.record('merged', { detail: 'Merged at 1234abc.' });
  assert.equal(f.story().mergedChecks, undefined);
  assert.equal(f.last().detail, 'Merged at 1234abc.');
});

test('a merged event before any read starts an unread follow and adds nothing to the merge evidence', t => {
  const f = fixture(t);
  f.record('merged', { detail: 'Merged at 1234abc.' });
  assert.deepEqual(f.story().mergedChecks, { mergedAt: new Date(START).toISOString(), read: false, checks: [] });
  assert.equal(f.last().detail, 'Merged at 1234abc.');
});

test('a merged event after a read lists only the running checks after the merge evidence', t => {
  const f = fixture(t);
  f.follow([check('a', 'running'), check('b', 'passed'), check('c', 'running')]);
  f.record('merged', { detail: 'Merged at 1234abc.' });
  assert.equal(f.last().detail, 'Merged at 1234abc. Checks still running on ' + SHORT + ': a, c.');
});

for (const [name, checks, said] of [
  ['running, failed and unknown checks', [['a', 'running'], ['b', 'failed'], ['c', 'passed'], ['d', 'running'], ['e', 'failed']], 'Checks still running on ' + SHORT + ': a, d · Checks failed: b, e'],
  ['only passed checks', [['a', 'passed']], 'All followed checks passed'],
  ['no checks', [], 'No checks to follow'],
]) {
  test('the event after a merged read of ' + name + ' says so exactly', t => {
    const f = fixture(t);
    f.follow(checks.map(([label, state]) => check(label, state)));
    assert.equal(f.last().detail, 'Hawkeye · After the merge · ' + SHORT + ' · ' + said);
  });
}

test('at the six hour limit running checks become unknown and the event names them', t => {
  const f = fixture(t);
  f.follow([check('a', 'running'), check('b', 'running'), check('c', 'failed')]);
  after(t);
  f.record('merged-checks', { url: PR });
  assert.equal(f.last().detail, 'Hawkeye · After the merge · ' + SHORT + ' · Checks failed: c · Checks unknown: a, b');
  assert.equal(f.story().mergedChecks.unreadable, undefined);
});

test('an unread merge is reported as unreadable at the limit', t => {
  const f = fixture(t);
  f.record('merged', { detail: 'Merged at 1234abc.' });
  t.mock.timers.setTime(START + FOLLOW_MS);
  f.record('merged-checks', { url: PR });
  assert.equal(f.last().detail, 'Hawkeye · After the merge · The merge could not be read');
  assert.equal(f.story().mergedChecks.unreadable, true);
  assert.equal(f.story().mergedChecks.read, true);
});

test('a missing observation is refused before the limit and when no merge is recorded', t => {
  const f = fixture(t);
  const refusal = { message: 'Supply the observed merge.', status: 409 };
  assert.throws(() => f.record('merged-checks', { url: PR }), refusal);
  f.follow([check('a', 'running')]);
  t.mock.timers.setTime(Date.parse(AT) + FOLLOW_MS - 1);
  assert.throws(() => f.record('merged-checks', { url: PR }), refusal);
});

test('a malformed merge head or time is refused', t => {
  const f = fixture(t);
  for (const bad of [
    { head: 'abc' }, { mergedAt: 'yesterday' }, { mergedAt: 2020 }, { mergedAt: '2026-01-01T00:00:00.000000000000000000000000Z' },
  ]) {
    assert.throws(() => f.record('merged-checks', { url: PR, observation: { ...merged([], AT), ...bad } }),
      { message: 'Supply the observed merge.' }, JSON.stringify(bad));
  }
  assert.equal(f.story().mergedChecks, undefined);
});

test('invalid merged checks are refused', t => {
  const f = fixture(t);
  const good = { name: 'a', url: '', state: 'passed' };
  for (const checks of [
    null, {}, { length: 0 }, Array.from({ length: 31 }, (_, n) => ({ ...good, name: 'n' + n })), [null],
    [{ ...good, name: ' ' }], [{ ...good, name: 'x'.repeat(161) }], [{ ...good, name: 5 }],
    [{ ...good, url: 5 }], [{ ...good, url: 'https://example.com/' + 'x'.repeat(500) }], [{ ...good, url: 'ftp://example.com' }],
    [{ ...good, url: 'see https://example.com' }], [{ ...good, state: 'unknown' }], [good, { ...good, state: 'queued' }],
  ]) {
    assert.throws(() => f.record('merged-checks', { url: PR, observation: { ...merged([], AT), followed: checks } }),
      { message: 'Supply valid merged checks.' }, JSON.stringify(checks));
  }
});

test('thirty checks with empty, http and https links are accepted and stored without extra fields', t => {
  const f = fixture(t);
  const links = ['', 'http://ci.example.com/1', 'https://ci.example.com/2'];
  const checks = Array.from({ length: 30 }, (_, n) => ({ name: 'n' + n, url: links[n % 3], state: 'running' }));
  f.record('merged-checks', { url: PR, observation: { ...merged([], AT), followed: checks.map(item => ({ ...item, id: 'x' })) } });
  assert.deepEqual(f.story().mergedChecks.checks, checks);
  assert.deepEqual(f.follow([...checks.slice(0, 29), check('late', 'running')]), { unchanged: true });
});

test('a finished follow ignores later reads', t => {
  const f = fixture(t);
  f.follow([check('a', 'passed')]);
  const revision = f.story().revision;
  assert.deepEqual(f.follow([check('a', 'failed')]), { unchanged: true });
  assert.equal(f.story().revision, revision);
});

test('a read of another head leaves a followed merge alone', t => {
  const f = fixture(t);
  f.follow([check('a', 'running')]);
  assert.deepEqual(f.follow([check('a', 'failed')], { head: OTHER }), { unchanged: true });
  assert.deepEqual(f.states(), ['a=running']);
});

test('a new running check joins a partly finished follow, and a new finished check does not', t => {
  const f = fixture(t);
  f.follow([check('a', 'running'), check('b', 'passed')]);
  f.follow([check('c', 'running'), check('d', 'passed')]);
  assert.deepEqual(f.states(), ['a=running', 'b=passed', 'c=running']);
});

test('a changed link is recorded and an unchanged failure stays seen', t => {
  const f = fixture(t);
  f.follow([check('a', 'running'), check('b', 'failed')]);
  f.record('checks-seen');
  f.follow([{ ...check('a', 'running'), url: 'https://example.com/rerun' }, check('b', 'failed')]);
  const [a, b] = f.story().mergedChecks.checks;
  assert.equal(a.url, 'https://example.com/rerun');
  assert.equal(b.seen, true);
});

test('seeing failures marks each unseen one and names them exactly', t => {
  const f = fixture(t);
  f.follow([check('a', 'failed'), check('b', 'passed'), check('c', 'failed')]);
  f.record('checks-seen');
  assert.equal(f.last().detail, 'Failed checks seen: a, c');
  assert.deepEqual(f.story().mergedChecks.checks.map(item => item.seen), [true, undefined, true]);
  assert.throws(() => f.record('checks-seen'), { message: 'There is no unseen failed check.', status: 409 });
});

test('seeing failures is refused on a story awaiting cleanup', t => {
  const f = fixture(t);
  f.follow([check('a', 'failed')]);
  f.record('request-cleanup');
  assert.throws(() => f.record('checks-seen'), { message: 'Story is awaiting cleanup.', status: 409 });
});

test('a merged-checks write is refused for another URL, a story with no pull request, or a read that is not merged', t => {
  const f = fixture(t);
  const gone = { message: 'The registered PR is no longer being watched.', status: 409 };
  assert.throws(() => f.follow([], { url: PR + '0' }), gone);
  assert.throws(() => f.record('merged-checks', { url: PR, observation: observation('passed') }), { message: 'Only a merged read follows checks.' });
});

test('a merged-checks write is refused before any pull request is registered', t => {
  const f = fixture(t, { publish: false });
  assert.throws(() => f.record('merged-checks', {}), { message: 'The registered PR is no longer being watched.', status: 409 });
});

test('the first merged read records the merge observation and a later one refreshes its check list', t => {
  const f = fixture(t);
  f.follow([check('a', 'running')]);
  const first = f.story().prObservation;
  assert.deepEqual(first, { head: HEAD, status: 'merged', failedCount: 0, failures: [], at: new Date(START).toISOString() });
  t.mock.timers.setTime(START + 60000);
  const roster = { checks: [{ name: 'a', result: 'passed' }], moreChecks: 2 };
  f.record('merged-checks', { url: PR, observation: { ...merged([check('a', 'passed')], AT), ...roster } });
  assert.deepEqual(f.story().prObservation, { ...first, ...roster, at: new Date(START + 60000).toISOString() });
});

test('a merged read keeps the review already observed', t => {
  const f = fixture(t);
  f.observe(observation('running', { review: review({ approvals: ['sam'] }) }));
  const seen = f.story().prObservation.review;
  f.follow([]);
  assert.equal(f.story().prObservation.status, 'merged');
  assert.deepEqual(f.story().prObservation.review, seen);
});

test('a merge first observed without checks takes the head of the followed read when it differs', t => {
  const f = fixture(t);
  f.observe(observation('merged', { head: OTHER }));
  f.follow([]);
  assert.equal(f.story().prObservation.head, HEAD);
});

test('the review is read on the first merged observation and not on later ones', t => {
  const f = fixture(t);
  f.observe(observation('merged', { review: review({ approvals: ['sam'] }) }));
  assert.deepEqual(f.story().prObservation.review.approvals, ['sam']);
  assert.deepEqual(f.observe(observation('merged', { review: review({ approvals: ['kim'], keys: ['k1'] }) })), { unchanged: true });
  assert.deepEqual(f.story().prObservation.review.approvals, ['sam']);
});

test('a read that is not merged after a merged one is observed as usual', t => {
  const f = fixture(t);
  f.observe(observation('merged'));
  f.observe(observation('running'));
  assert.equal(f.story().prObservation.status, 'running');
  f.observe(observation('merged'));
  assert.throws(() => f.record('pr-observed', { url: PR }), { message: 'Supply the observed PR head.' });
});

test('a pull request that is not merged starts no follow', t => {
  const f = fixture(t);
  f.observe({ ...merged([check('a', 'running')], AT), status: 'running' });
  assert.equal(f.story().mergedChecks, undefined);
});

test('a merged observation that only changes a followed check is saved and says what still runs', t => {
  const f = fixture(t);
  f.observe(merged([check('a', 'running'), check('b', 'running')], AT));
  assert.equal(f.last().detail, 'Hawkeye · PR merged · ' + SHORT + ' · Checks still running on ' + SHORT + ': a, b');
  f.observe(merged([check('a', 'passed'), check('b', 'running')], AT));
  assert.deepEqual(f.states(), ['a=passed', 'b=running']);
  assert.equal(f.last().detail, 'Hawkeye · PR merged · ' + SHORT + ' · Checks still running on ' + SHORT + ': b');
  f.observe(merged([check('b', 'passed')], AT));
  assert.equal(f.last().detail, 'Hawkeye · PR merged · ' + SHORT);
});

test('an observation that follows nothing says nothing about checks still running', t => {
  const f = fixture(t);
  f.follow([check('a', 'running')]);
  f.observe(observation('closed'));
  assert.equal(f.last().detail, 'Hawkeye · PR closed without merge · ' + SHORT);
});

test('background events name no worker while assigning and releasing one does', t => {
  const f = fixture(t);
  f.record('assign-worker', { session: 'session-one' });
  const worker = f.story().worker;
  assert.deepEqual(f.last().worker, worker);
  f.follow([check('a', 'failed'), check('b', 'running')]);
  assert.equal(Object.hasOwn(f.last(), 'worker'), false);
  f.record('checks-seen');
  assert.equal(Object.hasOwn(f.last(), 'worker'), false);
  f.record('release-worker', { assignment: worker.id, detail: 'Done.' });
  assert.deepEqual(f.last().worker, worker);
});
