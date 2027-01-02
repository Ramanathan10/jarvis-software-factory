import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';
import { watchOnce } from './watcher.mjs';

const MAIN = 'https://github.com/example/repo/pull/9';
const LESSON = 'https://github.com/example/repo/pull/20';
const OTHER = 'https://github.com/example/other/pull/3';
const HEAD = 'a'.repeat(40);

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'lesson-pr-'));
  const stores = [];
  t.after(() => {
    stores.forEach(store => store.close());
    rmSync(directory, { recursive: true, force: true });
  });
  const store = openStore(join(directory, 'stories.db'));
  stores.push(store);
  return store;
}

function begin(store, story) {
  const created = store.record({
    story, key: story + '-start', type: 'create', title: 'Implement ' + story,
    detail: 'Use an isolated branch.', branch: 'branch-' + story, worktree: '/worktrees/' + story, harness: 'Codex',
  });
  store.record({ story, key: story + '-scout', type: 'handoff', revision: created.revision, detail: 'Context pack ready.' });
}

function writer(store, story) {
  return (type, input = {}) => {
    const { revision } = store.snapshot().find(item => item.id === story);
    return store.record({ story, type, revision, key: story + '-' + revision, ...input });
  };
}

const storyOf = (store, story) => store.snapshot().find(item => item.id === story);

function toRetro(store, story) {
  begin(store, story);
  const record = writer(store, story);
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  record('handoff', { detail: 'Tests ready.' });
  record('handoff', { detail: 'Valid red.', command: 'npm test' });
  record('handoff', { detail: 'Verified green.', command: 'npm test' });
  record('handoff', { detail: 'Gates passed.', command: 'npm run lint' });
  record('handoff', { detail: 'No survivors.', command: 'npx stryker run' });
  record('handoff', { detail: 'Review passed.' });
  record('pr-opened', { url: MAIN });
  record('retro-start', { detail: 'Review lessons.' });
  return record;
}

function mergedRetro(store, story) {
  const record = toRetro(store, story);
  store.ack(record('pr-observed', { url: MAIN, observation: { head: HEAD, status: 'merged', failedCount: 0, failures: [], mergedAt: new Date().toISOString(), followed: [] } }).seq);
  record('merged', { detail: 'Merged at 1234abc.' });
  return record;
}

function withWorker(store, story, record) {
  record('assign-worker', { session: 'retro-' + story });
  return storyOf(store, story).worker.id;
}

function lessons(store, story, urls = [LESSON]) {
  const record = mergedRetro(store, story);
  const assignment = withWorker(store, story, record);
  for (const url of urls) record('lesson-pr', { url, assignment });
  record('release-worker', { assignment, detail: 'Lesson PRs opened.' });
  record('handoff', { detail: 'Lessons are in ' + urls.join(', ') + '.' });
  return record;
}

const review = (keys = []) => ({
  approvals: [], changesRequested: [], unresolved: keys.length, earlier: 0,
  items: keys.map(key => ({ key, kind: 'comment', author: 'reviewer-a', bot: false, excerpt: 'Please rename this.', url: LESSON + '#' + key })),
  keys, more: false, lastActivityAt: '2026-01-01T12:00:00.000Z',
});

const seen = (status = 'running', extra = {}) => ({ head: HEAD, status, failedCount: 0, failures: [], ...extra });
const observe = (url, observation) => ({ url, observation });
const entry = (store, story, url = LESSON) => storyOf(store, story).retro.lessonPrs.find(item => item.url === url);
const refused = status => error => error.status === status && !/Unknown event type/.test(error.message);
const known = error => error.status >= 400 && !/Unknown event type/.test(error.message);

test('a merged retro that recorded a lesson PR moves to lessons on its closing handoff, with the list kept', t => {
  const store = fixture(t);
  lessons(store, 'wait');
  const waiting = storyOf(store, 'wait');
  assert.equal(waiting.phase, 'lessons');
  assert.equal(waiting.retro.lessonPrs.length, 1);
  assert.equal(waiting.retro.lessonPrs[0].url, LESSON);
  assert.match(waiting.retro.detail, /Lessons are in/);
  assert.ok(!waiting.retro.completedAt, 'the retro is not complete while a lesson PR waits');
});

test('a merged retro with no lesson PR still closes on its closing handoff', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'plain');
  record('handoff', { detail: 'No lessons for a repository.' });
  const closed = storyOf(store, 'plain');
  assert.equal(closed.phase, 'closed');
  assert.ok(closed.retro.completedAt);
});

test('a lesson PR entry records its URL, the story\'s worktree and branch by default, and the time', t => {
  const store = fixture(t);
  lessons(store, 'fields');
  const [recorded] = storyOf(store, 'fields').retro.lessonPrs;
  assert.deepEqual([recorded.url, recorded.worktree, recorded.branch], [LESSON, '/worktrees/fields', 'branch-fields']);
  assert.ok(Date.parse(recorded.at) > 0);
});

test('a lesson PR may carry its own worktree and branch, and a second PR in another repository joins the list', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'own');
  const assignment = withWorker(store, 'own', record);
  record('lesson-pr', { url: LESSON, assignment });
  record('lesson-pr', { url: OTHER, assignment, worktree: 'C:/repos/other-worktrees/retro', branch: 'retro/own-lessons' });
  const [first, second] = storyOf(store, 'own').retro.lessonPrs;
  assert.deepEqual([first.worktree, first.branch], ['/worktrees/own', 'branch-own']);
  assert.deepEqual([second.url, second.worktree, second.branch], [OTHER, 'C:/repos/other-worktrees/retro', 'retro/own-lessons']);
});

test('the lesson URL is stored in its canonical form', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'canon');
  const assignment = withWorker(store, 'canon', record);
  record('lesson-pr', { url: 'https://GitHub.com/example/repo/pull/20/files', assignment });
  assert.equal(storyOf(store, 'canon').retro.lessonPrs[0].url, LESSON);
});

test('recording a lesson PR wakes Jarvis with the event', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'wakes');
  const assignment = withWorker(store, 'wakes', record);
  const result = record('lesson-pr', { url: LESSON, assignment });
  const news = store.pendingFor('wakes').find(event => event.seq === result.seq);
  assert.ok(news, 'the lesson-pr event is pending for Jarvis');
  assert.equal(news.type, 'lesson-pr');
});

test('lesson-pr is refused in a retro whose PR is still open', t => {
  const store = fixture(t);
  const record = toRetro(store, 'open');
  const assignment = withWorker(store, 'open', record);
  assert.throws(() => record('lesson-pr', { url: LESSON, assignment }), refused(409));
  assert.equal(storyOf(store, 'open').retro.lessonPrs, undefined);
});

test('lesson-pr is refused for the story\'s own PR in any spelling, for an unparsable URL, and for a URL already recorded', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'refuse');
  const assignment = withWorker(store, 'refuse', record);
  for (const url of [MAIN, MAIN + '/files', 'https://GITHUB.COM/example/repo/pull/9', 'not a url', 'https://example.com/']) {
    assert.throws(() => record('lesson-pr', { url, assignment }), known, url);
  }
  record('lesson-pr', { url: LESSON, assignment });
  for (const url of [LESSON, LESSON + '/files', 'https://GITHUB.COM/example/repo/pull/20']) {
    assert.throws(() => record('lesson-pr', { url, assignment }), refused(409), url);
  }
  assert.equal(storyOf(store, 'refuse').retro.lessonPrs.length, 1);
});

test('lesson-pr from a stale assignment is refused', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'stale');
  const old = withWorker(store, 'stale', record);
  record('release-worker', { assignment: old, detail: 'Crashed.' });
  record('assign-worker', { session: 'retro-again' });
  assert.throws(() => record('lesson-pr', { url: LESSON, assignment: old }), refused(409));
  assert.equal(storyOf(store, 'stale').retro.lessonPrs, undefined);
});

test('lesson-pr is refused in every phase except a merged retro and lessons', t => {
  const store = fixture(t);
  const accepted = mergedRetro(store, 'accepted');
  accepted('lesson-pr', { url: LESSON, by: 'jarvis' });
  assert.equal(storyOf(store, 'accepted').retro.lessonPrs.length, 1, 'a merged retro takes it');
  begin(store, 'early');
  const early = writer(store, 'early');
  assert.throws(() => early('lesson-pr', { url: LESSON }), known, 'planning');
  const record = toRetro(store, 'ci-like');
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'ci-like').phase, 'ci');
  assert.throws(() => record('lesson-pr', { url: LESSON }), known, 'ci');
  const done = mergedRetro(store, 'done');
  done('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'done').phase, 'closed');
  assert.throws(() => done('lesson-pr', { url: LESSON }), known, 'closed');
});

test('Jarvis may record a lesson PR in a merged retro with no worker assigned', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'missed');
  record('lesson-pr', { url: LESSON, by: 'jarvis' });
  assert.equal(storyOf(store, 'missed').retro.lessonPrs[0].url, LESSON);
});

test('a lesson PR recorded in lessons joins the list and keeps the story waiting', t => {
  const store = fixture(t);
  const record = lessons(store, 'more');
  record('lesson-pr', { url: OTHER, by: 'jarvis' });
  const waiting = storyOf(store, 'more');
  assert.equal(waiting.phase, 'lessons');
  assert.deepEqual(waiting.retro.lessonPrs.map(item => item.url), [LESSON, OTHER]);
});

const openNamed = error => error.message.replace(/^Lesson PRs still open: /, '').replace(/\.$/, '').split(', ');
const sameList = (left, right) => left.length === right.length && left.every((item, index) => item === right[index]);

test('the closing handoff in lessons is refused while any lesson PR is open, and names the open ones', t => {
  const store = fixture(t);
  const record = lessons(store, 'open-ones', [LESSON, OTHER]);
  assert.throws(() => record('handoff', { detail: 'All merged.' }), error => error.status === 409 && sameList(openNamed(error), [LESSON, OTHER]));
  record('pr-observed', observe(LESSON, seen('merged')));
  assert.throws(() => record('handoff', { detail: 'One merged.' }), error => error.status === 409 && sameList(openNamed(error), [OTHER]));
  assert.equal(storyOf(store, 'open-ones').phase, 'lessons');
});

test('the closing handoff in lessons closes the story once every lesson PR shows merged or closed', t => {
  const store = fixture(t);
  const record = lessons(store, 'finish', [LESSON, OTHER]);
  record('pr-observed', observe(LESSON, seen('merged')));
  record('pr-observed', observe(OTHER, seen('closed')));
  record('handoff', { detail: 'Both lesson PRs are done.' });
  const closed = storyOf(store, 'finish');
  assert.equal(closed.phase, 'closed');
  assert.equal(closed.retro.lessonPrs.length, 2, 'the list stays for the record');
  assert.match(JSON.stringify(closed.retro), /Both lesson PRs are done\./);
  assert.ok(Date.parse(closed.retro.completedAt) > 0);
});

test('the closing handoff in lessons is refused while a worker is assigned or a question is open', t => {
  const store = fixture(t);
  const record = lessons(store, 'busy');
  record('pr-observed', observe(LESSON, seen('merged')));
  const assignment = withWorker(store, 'busy', record);
  assert.throws(() => record('handoff', { detail: 'Done.' }), refused(409));
  record('release-worker', { assignment, detail: 'Idle.' });
  record('question', { question: 'keep', prompt: 'Keep waiting?', options: ['Close', 'Wait'], recommended: 0, by: 'jarvis' });
  assert.throws(() => record('handoff', { detail: 'Done.' }), refused(409));
  assert.equal(storyOf(store, 'busy').phase, 'lessons');
});

test('merged is refused in lessons, so the recorded merge cannot close the story through the retro', t => {
  const store = fixture(t);
  const record = lessons(store, 'again');
  assert.throws(() => record('merged', { detail: 'Merged again.' }), error => error.status === 409 && /already recorded/.test(error.message));
  assert.equal(storyOf(store, 'again').phase, 'lessons');
});

test('a lesson PR observation is stored on its list entry and never on the main PR\'s fields', t => {
  const store = fixture(t);
  const record = lessons(store, 'entry');
  const before = JSON.stringify(storyOf(store, 'entry').prObservation ?? null);
  record('pr-observed', observe(LESSON, seen('failed', { failedCount: 1, failures: ['Tests'] })));
  const story = storyOf(store, 'entry');
  assert.equal(entry(store, 'entry').observation.status, 'failed');
  assert.deepEqual(entry(store, 'entry').observation.failures, ['Tests']);
  assert.equal(JSON.stringify(story.prObservation ?? null), before, 'the main PR observation is untouched');
  assert.deepEqual(story.prSeen ?? [], []);
  assert.deepEqual(story.prPosted ?? [], []);
});

test('the wake carries the lesson PR\'s URL and its own observation, not the main PR\'s', t => {
  const store = fixture(t);
  const record = lessons(store, 'carry');
  const result = record('pr-observed', observe(LESSON, seen('failed', { failedCount: 1, failures: ['Tests'] })));
  assert.equal(result.wake, true);
  const news = store.pendingFor('carry').find(event => event.seq === result.seq);
  assert.equal(news.url, LESSON);
  assert.equal(news.observation.status, 'failed');
  assert.deepEqual(news.observation.failures, ['Tests']);
});

test('a failed check, fresh feedback, a new conflict, a merge and a closure each wake Jarvis; quiet checks and repeats do not', t => {
  const store = fixture(t);
  const record = lessons(store, 'wake', [LESSON, OTHER]);
  assert.equal(record('pr-observed', observe(LESSON, seen('running'))).wake, false, 'first running observation');
  assert.equal(record('pr-observed', observe(LESSON, seen('passed'))).wake, false, 'passing checks');
  assert.ok(record('pr-observed', observe(LESSON, seen('passed'))).unchanged, 'an identical observation records nothing');
  const feedback = record('pr-observed', observe(LESSON, seen('passed', { review: review(['IC_1']) })));
  assert.equal(feedback.wake, true, 'a fresh comment');
  assert.equal(store.pendingFor('wake').find(event => event.seq === feedback.seq).feedback, true);
  assert.equal(record('pr-observed', observe(LESSON, seen('passed', { review: review(['IC_1']) }))).unchanged ?? false, true, 'the same comment is not fresh again');
  assert.equal(record('pr-observed', observe(LESSON, seen('passed', { review: review(['IC_1', 'IC_2']) }))).wake, true, 'a second comment');
  const conflict = record('pr-observed', observe(LESSON, seen('passed', { merge: 'conflicting', review: review(['IC_1', 'IC_2']) })));
  assert.equal(conflict.wake, true, 'a new conflict');
  assert.equal(store.pendingFor('wake').find(event => event.seq === conflict.seq).conflict, true);
  assert.equal(record('pr-observed', observe(LESSON, seen('failed', { failedCount: 1, failures: ['Tests'], merge: 'conflicting', review: review(['IC_1', 'IC_2']) }))).wake, true, 'a failed check');
  assert.equal(record('pr-observed', observe(OTHER, seen('closed'))).wake, true, 'a closure');
  assert.equal(record('pr-observed', observe(LESSON, seen('merged'))).wake, true, 'a merge');
  assert.equal(storyOf(store, 'wake').phase, 'lessons', 'no observation changes the phase');
});

test('two lesson PRs keep separate observations and separate seen review keys', t => {
  const store = fixture(t);
  const record = lessons(store, 'pair', [LESSON, OTHER]);
  record('pr-observed', observe(LESSON, seen('passed', { review: review(['IC_1']) })));
  const other = record('pr-observed', observe(OTHER, seen('passed', { review: review(['IC_1']) })));
  assert.equal(other.wake, true, 'the same key on another PR is still new there');
  assert.deepEqual([entry(store, 'pair').observation.status, entry(store, 'pair', OTHER).observation.status], ['passed', 'passed']);
  assert.deepEqual(entry(store, 'pair').seen, ['IC_1']);
  assert.deepEqual(entry(store, 'pair', OTHER).seen, ['IC_1']);
});

test('a lesson PR the story does not list is refused', t => {
  const store = fixture(t);
  const record = lessons(store, 'unlisted');
  assert.throws(() => record('pr-observed', observe(OTHER, seen('merged'))), refused(409));
});

test('a lesson PR observation outside lessons is refused with 409', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'early-obs');
  const assignment = withWorker(store, 'early-obs', record);
  record('lesson-pr', { url: LESSON, assignment });
  assert.throws(() => record('pr-observed', observe(LESSON, seen('merged'))), refused(409));
});

test('a reply the worker posted on a lesson PR is reported with activity and never wakes Jarvis', t => {
  const store = fixture(t);
  const record = lessons(store, 'reply');
  record('pr-observed', observe(LESSON, seen('passed', { review: review(['IC_1']) })));
  const assignment = withWorker(store, 'reply', record);
  record('activity', { detail: 'Replied to the comment.', assignment, posted: ['IC_2'], url: LESSON });
  assert.deepEqual(entry(store, 'reply').posted, ['IC_2']);
  assert.deepEqual(storyOf(store, 'reply').prPosted ?? [], [], 'the main PR\'s posted list is not touched');
  const quiet = record('pr-observed', observe(LESSON, seen('passed', { review: review(['IC_1']) })));
  assert.ok(quiet.unchanged || quiet.wake === false);
});

test('a reply posted on a recorded lesson PR is accepted in a merged retro before the handoff', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'early-reply');
  const assignment = withWorker(store, 'early-reply', record);
  record('lesson-pr', { url: LESSON, assignment });
  record('activity', { detail: 'Replied to the comment.', assignment, posted: ['IC_3'], url: LESSON });
  assert.deepEqual(entry(store, 'early-reply').posted, ['IC_3']);
  assert.throws(() => record('activity', { detail: 'Replied.', assignment, posted: ['IC_4'], url: OTHER }), refused(409));
});

test('a posted reply on a merged retro with no lesson PR recorded is refused 409', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'no-lesson-yet');
  const assignment = withWorker(store, 'no-lesson-yet', record);
  assert.throws(() => record('activity', { detail: 'Replied.', assignment, posted: ['IC_5'], url: LESSON }), refused(409));
});

test('lesson-pr with no by and no assignment is refused when no worker is assigned', t => {
  const store = fixture(t);
  const record = mergedRetro(store, 'anon');
  assert.throws(() => record('lesson-pr', { url: LESSON }), refused(409));
  assert.equal(storyOf(store, 'anon').retro.lessonPrs, undefined);
});

test('the watcher is told to read a lessons story, and not a closed one', t => {
  const store = fixture(t);
  lessons(store, 'targets');
  assert.ok(store.watchTargets().some(story => story.id === 'targets' && story.phase === 'lessons'));
  const record = writer(store, 'targets');
  record('pr-observed', observe(LESSON, seen('merged')));
  record('handoff', { detail: 'Done.' });
  assert.ok(!store.watchTargets().some(story => story.id === 'targets'));
});

test('the lesson list survives every route that stays in lessons', t => {
  const store = fixture(t);
  const record = lessons(store, 'keeps', [LESSON, OTHER]);
  const keep = () => storyOf(store, 'keeps').retro.lessonPrs.map(item => item.url);
  const assignment = withWorker(store, 'keeps', record);
  assert.deepEqual(keep(), [LESSON, OTHER], 'assign-worker');
  record('question', { question: 'q1', prompt: 'Keep waiting?', options: ['Close', 'Wait'], recommended: 0, assignment });
  record('answer', { question: 'q1', answer: 1 });
  assert.deepEqual(keep(), [LESSON, OTHER], 'question and answer');
  record('release-worker', { assignment, detail: 'Idle.' });
  assert.deepEqual(keep(), [LESSON, OTHER], 'release-worker');
  record('blocked', { detail: 'Stuck.' });
  record('resume', { detail: 'Carry on.' });
  const story = storyOf(store, 'keeps');
  assert.deepEqual([story.phase, keep()], ['lessons', [LESSON, OTHER]], 'blocked and resume');
});

test('replan, retro-start, pr-review-start, diagram-start, return-to-build and cleanup of the merged route are refused in lessons', t => {
  const store = fixture(t);
  const record = lessons(store, 'locked');
  for (const type of ['replan', 'retro-start', 'pr-review-start', 'diagram-start', 'return-to-build']) {
    assert.throws(() => record(type, { detail: 'Try ' + type + '.' }), error => error.status === 409, type);
  }
  const story = storyOf(store, 'locked');
  assert.deepEqual([story.phase, story.retro.lessonPrs.length], ['lessons', 1]);
});

test('a lessons story takes a worker, a worker question and an owner answer like any worker phase', t => {
  const store = fixture(t);
  const record = lessons(store, 'staffed');
  const assignment = withWorker(store, 'staffed', record);
  record('question', { question: 'reply', prompt: 'Reply to the comment?', options: ['Yes', 'No'], recommended: 0, assignment });
  record('answer', { question: 'reply', answer: 0 });
  assert.equal(storyOf(store, 'staffed').questions.at(-1).answer, 'Yes');
  record('release-worker', { assignment, detail: 'Replied.' });
  assert.equal(storyOf(store, 'staffed').worker, undefined);
});

test('an open-PR retro refuses lesson-pr and still returns to its phase on the closing handoff', t => {
  const store = fixture(t);
  const record = toRetro(store, 'unchanged');
  assert.throws(() => record('lesson-pr', { url: LESSON, by: 'jarvis' }), refused(409));
  record('handoff', { detail: 'Lessons.' });
  assert.equal(storyOf(store, 'unchanged').phase, 'ci');
});

test('the watcher reads each lesson PR of a lessons story, closed ones included, and not the main PR', async t => {
  const store = fixture(t);
  const record = lessons(store, 'poll', [LESSON, OTHER]);
  record('pr-observed', observe(OTHER, seen('closed')));
  const reads = [];
  await watchOnce(store, { readPr: async (url, signal, posted) => { reads.push([url, posted]); return seen('running'); }, warn: () => {} });
  assert.deepEqual(reads.map(([url]) => url).sort(), [LESSON, OTHER].sort());
  assert.ok(!reads.some(([url]) => url === MAIN), 'the merged main PR is not read');
});

test('each lesson PR is read with its own posted comment IDs', async t => {
  const store = fixture(t);
  const record = lessons(store, 'posted', [LESSON, OTHER]);
  const assignment = withWorker(store, 'posted', record);
  record('activity', { detail: 'Replied.', assignment, posted: ['IC_9'], url: LESSON });
  const reads = new Map();
  await watchOnce(store, { readPr: async (url, signal, posted) => { reads.set(url, posted); return seen('running'); }, warn: () => {} });
  assert.deepEqual(reads.get(LESSON), ['IC_9']);
  assert.deepEqual(reads.get(OTHER), []);
});

test('two lesson PRs that change in one poll each record their own waking observation', async t => {
  const store = fixture(t);
  lessons(store, 'both', [LESSON, OTHER]);
  const changes = await watchOnce(store, { readPr: async url => (url === LESSON ? seen('merged') : seen('failed', { failedCount: 1, failures: ['Tests'] })), warn: () => {} });
  assert.equal(changes.length, 2, 'neither record is lost to a stale revision');
  assert.equal(entry(store, 'both').observation.status, 'merged');
  assert.equal(entry(store, 'both', OTHER).observation.status, 'failed');
  const woken = store.pendingFor('both').filter(event => event.type === 'pr-observed');
  assert.deepEqual(woken.map(event => event.url).sort(), [LESSON, OTHER].sort());
});

test('a lesson PR whose read fails is skipped with a warning and the others are still recorded', async t => {
  const store = fixture(t);
  lessons(store, 'partial', [LESSON, OTHER]);
  const warnings = [];
  const changes = await watchOnce(store, { readPr: async url => { if (url === LESSON) throw new Error('offline'); return seen('merged'); }, warn: message => warnings.push(message) });
  assert.equal(changes.length, 1);
  assert.equal(warnings.length, 1);
  assert.equal(entry(store, 'partial', OTHER).observation.status, 'merged');
});

test('a closed lesson PR keeps being read, so a reopen and merge are seen', async t => {
  const store = fixture(t);
  const record = lessons(store, 'reopen');
  record('pr-observed', observe(LESSON, seen('closed')));
  const changes = await watchOnce(store, { readPr: async () => seen('merged'), warn: () => {} });
  assert.equal(changes.length, 1);
  assert.equal(entry(store, 'reopen').observation.status, 'merged');
});

test('a lesson PR with a fresh review key or a new conflict is returned by watchOnce with feedback or conflict set and its url', async t => {
  const store = fixture(t);
  lessons(store, 'named');
  const reads = [seen('passed'), seen('passed', { review: review(['IC_1']) }), seen('passed', { merge: 'conflicting', review: review(['IC_1']) })];
  const readPr = async () => reads.shift();
  await watchOnce(store, { readPr, warn: () => {} });
  const [feedback] = await watchOnce(store, { readPr, warn: () => {} });
  assert.equal(feedback.url, LESSON);
  assert.equal(feedback.feedback, true);
  assert.equal('conflict' in feedback, false);
  const [conflict] = await watchOnce(store, { readPr, warn: () => {} });
  assert.equal(conflict.url, LESSON);
  assert.equal(conflict.conflict, true);
  assert.equal('feedback' in conflict, false);
});

test('a lesson PR wake that stores neither flag has no feedback or conflict key', async t => {
  const store = fixture(t);
  lessons(store, 'plain-wake');
  const [failed] = await watchOnce(store, { readPr: async () => seen('failed', { failedCount: 1, failures: ['Tests'] }), warn: () => {} });
  assert.equal(failed.status, 'failed');
  assert.equal('feedback' in failed, false);
  assert.equal('conflict' in failed, false);
});
