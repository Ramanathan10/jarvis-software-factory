import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as watcher from './watcher.mjs';

const HEAD = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const PR = 'https://github.com/acme/widgets/pull/7';
const user = login => ({ __typename: 'User', login });
const bot = login => ({ __typename: 'Bot', login });
const at = minutes => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();

function comment(id, author, minutes, body = 'Please rename this helper.') {
  return { id, author, body, createdAt: at(minutes), url: PR + '#' + id };
}

function thread(id, comments, { outdated = false, resolved = false, path = 'src/widget.mjs', line = 12 } = {}) {
  return { id, isResolved: resolved, isOutdated: outdated, path, line, comments: { nodes: comments } };
}

function pullRequest({ opinions = [], reviews = [], threads = [], comments = [], more = false } = {}) {
  return {
    createdAt: at(0),
    latestOpinionatedReviews: { pageInfo: { hasNextPage: false }, nodes: opinions },
    reviews: { pageInfo: { hasNextPage: false }, nodes: reviews },
    reviewThreads: { pageInfo: { hasNextPage: more }, nodes: threads },
    comments: { pageInfo: { hasNextPage: false }, nodes: comments },
  };
}

function summarize(data, options = {}) {
  assert.equal(typeof watcher.summarizeReview, 'function', 'watcher.mjs does not export summarizeReview(pullRequest, { head, posted })');
  return watcher.summarizeReview(data, { head: HEAD, posted: [], ...options });
}

const opinion = (login, state, oid, minutes) => ({ state, submittedAt: at(minutes), commit: { oid }, author: user(login) });

const mixed = () => pullRequest({
  opinions: [
    opinion('reviewer-a', 'APPROVED', HEAD, 30),
    opinion('reviewer-b', 'CHANGES_REQUESTED', HEAD, 31),
    opinion('reviewer-c', 'CHANGES_REQUESTED', OLD, 5),
  ],
  reviews: [
    { id: 'PRR_b1', state: 'COMMENTED', body: 'A few naming nits below.', submittedAt: at(32), url: PR + '#r1', commit: { oid: HEAD }, author: user('reviewer-b') },
    { id: 'PRR_a1', state: 'APPROVED', body: '', submittedAt: at(30), url: PR + '#r2', commit: { oid: HEAD }, author: user('reviewer-a') },
  ],
  threads: [
    thread('PRRT_current', [comment('PRRC_1', bot('review-bot'), 20, 'Possible null dereference here.')]),
    thread('PRRT_outdated', [comment('PRRC_2', user('reviewer-c'), 6)], { outdated: true }),
    thread('PRRT_resolved', [comment('PRRC_3', user('reviewer-b'), 7)], { resolved: true }),
  ],
  comments: [
    comment('IC_human', user('reviewer-d'), 40, 'Could this ship behind a flag?'),
    comment('IC_bot', user('helper[bot]'), 41, 'Coverage dropped by 0.2%.'),
  ],
});

test('Hawkeye reduces a PR review to approvals, change requests, current threads and earlier-head feedback', () => {
  const review = summarize(mixed());
  assert.deepEqual(review.approvals, ['reviewer-a']);
  assert.deepEqual(review.changesRequested, ['reviewer-b'], 'a change request on an earlier head is not a current one');
  assert.equal(review.unresolved, 1, 'only the unresolved thread that is not outdated is current');
  assert.equal(review.earlier, 2, 'the outdated thread and the change request on the earlier head are earlier-head feedback');
  assert.equal(review.more, false);
  assert.equal(review.lastActivityAt, at(41));
});

test('each current feedback item is labeled bot or human and carries its place and an excerpt', () => {
  const review = summarize(mixed());
  const byAuthor = Object.fromEntries(review.items.map(item => [item.author, item]));
  assert.deepEqual(Object.keys(byAuthor).sort(), ['helper[bot]', 'review-bot', 'reviewer-b', 'reviewer-d'],
    'items are the current thread, the review with a body and both conversation comments; not the outdated or resolved thread or the empty approval');
  assert.deepEqual([byAuthor['review-bot'].kind, byAuthor['review-bot'].bot, byAuthor['review-bot'].path, byAuthor['review-bot'].line],
    ['thread', true, 'src/widget.mjs', 12]);
  assert.deepEqual([byAuthor['reviewer-b'].kind, byAuthor['reviewer-b'].bot], ['review', false]);
  assert.deepEqual([byAuthor['reviewer-d'].kind, byAuthor['reviewer-d'].bot], ['comment', false]);
  assert.equal(byAuthor['helper[bot]'].bot, true, 'a login ending [bot] marks a bot');
  assert.equal(byAuthor['review-bot'].excerpt, 'Possible null dereference here.');
  for (const item of review.items) {
    assert.equal(typeof item.key, 'string');
    assert.ok(item.url.startsWith(PR), 'item ' + item.key + ' links to the PR');
  }
  assert.deepEqual(review.items.map(item => item.author), ['helper[bot]', 'reviewer-d', 'reviewer-b', 'review-bot'], 'items are newest first');
  assert.deepEqual([...review.keys].sort(), review.items.map(item => item.key).sort(), 'keys hold every current item, and only those');
});

test('a change request stays standing when the same reviewer later leaves a comment-only review', () => {
  const data = mixed();
  data.reviews.nodes.push({ id: 'PRR_b2', state: 'COMMENTED', body: 'Also, one more thing.', submittedAt: at(50), url: PR + '#r3', commit: { oid: HEAD }, author: user('reviewer-b') });
  assert.deepEqual(summarize(data).changesRequested, ['reviewer-b']);
});

test('a reply in an existing thread is new feedback, and nothing else changes key', () => {
  const before = summarize(mixed());
  const data = mixed();
  data.reviewThreads.nodes[0].comments.nodes.push(comment('PRRC_4', user('reviewer-b'), 45, 'Still seeing this on the latest head.'));
  const after = summarize(data);
  const added = after.keys.filter(key => !before.keys.includes(key));
  const dropped = before.keys.filter(key => !after.keys.includes(key));
  assert.equal(added.length, 1, 'the thread with a new reply gets a new key');
  assert.equal(dropped.length, 1, 'the old key of that thread is replaced');
  assert.equal(after.items.find(item => item.key === added[0]).kind, 'thread');
  assert.equal(after.lastActivityAt, at(45));
});

test('comments the worker posted are not feedback, nor is a thread whose last comment the worker posted', () => {
  const data = mixed();
  data.reviewThreads.nodes[0].comments.nodes.push(comment('PRRC_ours', user('reviewer-d'), 46, 'Fixed in the next commit.'));
  data.comments.nodes.push(comment('IC_ours', user('reviewer-d'), 47, 'Thanks, replied in the threads.'));
  const review = summarize(data, { posted: ['PRRC_ours', 'IC_ours'] });
  assert.ok(!review.items.some(item => item.kind === 'thread'), 'the thread the worker answered last is not new feedback');
  assert.ok(!review.items.some(item => item.excerpt.includes('replied in the threads')), 'the worker\'s own conversation comment is skipped');
  assert.ok(review.items.some(item => item.author === 'reviewer-d' && item.kind === 'comment'), 'the owner\'s own GitHub comment still counts');
});

test('a comment-only review on an earlier head is not current feedback', () => {
  const data = mixed();
  data.reviews.nodes[0].commit.oid = OLD;
  const review = summarize(data);
  assert.ok(!review.items.some(item => item.kind === 'review'));
});

test('the wake evidence is capped at 10 items with short excerpts, while the keys stay complete and the observation small', () => {
  const long = 'x'.repeat(5000);
  const threads = Array.from({ length: 100 }, (_, n) => thread('PRRT_kwDOAbCdEf4' + String(n).padStart(6, '0'),
    [comment('PRRC_kwDOAbCdEf4' + String(n).padStart(8, '0'), user('reviewer-' + n), n, long)]));
  const comments = Array.from({ length: 100 }, (_, n) => comment('IC_kwDOAbCdEf4' + String(n).padStart(8, '0'), bot('bot-' + n), 200 + n, long));
  const review = summarize(pullRequest({ threads, comments, more: true }));
  assert.equal(review.items.length, 10);
  assert.ok(review.items.every(item => item.excerpt.length <= 200), 'excerpts are at most 200 characters');
  assert.equal(review.keys.length, 200, 'the full key set is kept for the wake comparison');
  assert.equal(review.items[0].author, 'bot-99', 'the newest item comes first');
  assert.equal(review.more, true, 'the observation says when more threads or comments exist');
  const event = { observation: { head: HEAD, status: 'running', failedCount: 0, failures: [], review } };
  assert.ok(Buffer.byteLength(JSON.stringify(event)) < 24 * 1024, 'the observation stays well under the 32 KiB event cap');
});

test('an incomplete GitHub answer is a read failure, not an empty review', () => {
  assert.equal(typeof watcher.summarizeReview, 'function', 'watcher.mjs does not export summarizeReview(pullRequest, { head, posted })');
  assert.throws(() => watcher.summarizeReview(null, { head: HEAD, posted: [] }), error => !(error instanceof assert.AssertionError));
  const data = mixed();
  delete data.reviewThreads;
  assert.throws(() => watcher.summarizeReview(data, { head: HEAD, posted: [] }), error => !(error instanceof assert.AssertionError));
});

test('an approval on the current head that has a comment is feedback; an empty approval or one on an earlier head is not', () => {
  const review = summarize(pullRequest({ reviews: [
    { id: 'PRR_said', state: 'APPROVED', body: 'Looks good, but drop the debug log.', submittedAt: at(50), url: PR + '#r3', commit: { oid: HEAD }, author: user('reviewer-a') },
    { id: 'PRR_empty', state: 'APPROVED', body: '  ', submittedAt: at(51), url: PR + '#r4', commit: { oid: HEAD }, author: user('reviewer-b') },
    { id: 'PRR_old', state: 'APPROVED', body: 'Fine on the old head.', submittedAt: at(52), url: PR + '#r5', commit: { oid: OLD }, author: user('reviewer-c') },
  ] }));
  assert.deepEqual(review.keys, ['PRR_said']);
  assert.deepEqual([review.items[0].kind, review.items[0].author, review.items[0].excerpt], ['review', 'reviewer-a', 'Looks good, but drop the debug log.']);
});

const green = [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const mergeOf = (extra, state = 'OPEN') => watcher.summarizePr({ state, headRefOid: HEAD, statusCheckRollup: green, ...extra }).merge;

test('Hawkeye reads a conflicting PR as conflicting, from either GitHub field', () => {
  assert.equal(mergeOf({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }), 'conflicting');
  assert.equal(mergeOf({ mergeable: 'CONFLICTING' }), 'conflicting');
  assert.equal(mergeOf({ mergeStateStatus: 'DIRTY' }), 'conflicting');
  assert.equal(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'DIRTY' }), 'conflicting');
});

test('Hawkeye reads a mergeable PR behind its base as behind and any other mergeable PR as clean', () => {
  assert.equal(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' }), 'behind');
  for (const state of ['CLEAN', 'BLOCKED', 'UNSTABLE', 'HAS_HOOKS', 'DRAFT', 'UNKNOWN', undefined, null]) {
    assert.equal(mergeOf({ mergeable: 'MERGEABLE', mergeStateStatus: state }), 'clean', 'MERGEABLE with ' + state);
  }
});

test('Hawkeye leaves merge out when GitHub has not computed it, or answers nothing, null or something unknown', () => {
  for (const extra of [{}, { mergeable: 'UNKNOWN' }, { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }, { mergeable: null, mergeStateStatus: null },
    { mergeable: 'SOMETHING_NEW' }, { mergeable: 7 }, { mergeStateStatus: 'BEHIND' }]) {
    const summary = watcher.summarizePr({ state: 'OPEN', headRefOid: HEAD, statusCheckRollup: green, ...extra });
    assert.ok(!('merge' in summary), 'merge for ' + JSON.stringify(extra) + ' was ' + summary.merge);
  }
});

test('Hawkeye reports no merge answer for a merged or closed PR', () => {
  for (const state of ['MERGED', 'CLOSED']) {
    assert.ok(!('merge' in watcher.summarizePr({ state, headRefOid: HEAD, statusCheckRollup: green, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })), state);
  }
});

test('the merge answer does not change the check status, failures or head Hawkeye reports', () => {
  const summary = watcher.summarizePr({ state: 'OPEN', headRefOid: HEAD.toUpperCase(), statusCheckRollup: green, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' });
  const { moreChecks, ...rest } = summary;
  assert.deepEqual(rest, { head: HEAD, status: 'passed', failedCount: 0, failures: [], checks: [{ name: 'Tests', result: 'passed' }], merge: 'conflicting' });
});

test('the production gh pr view asks for mergeable and mergeStateStatus', () => {
  const fields = watcher.PR_VIEW_FIELDS.split(',');
  assert.ok(fields.includes('mergeable') && fields.includes('mergeStateStatus'));
});

const rebaseAnswer = (checks, repository, canBeRebased) => {
  assert.equal(typeof watcher.rebaseOf, 'function', 'watcher.mjs does not export rebaseOf');
  return watcher.rebaseOf(checks, repository, canBeRebased);
};
const summaryOf = (extra, state = 'OPEN') => watcher.summarizePr({ state, headRefOid: HEAD, statusCheckRollup: green, ...extra });
const allows = (mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed) => ({ mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed });
const mergeable = { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' };
const behindBase = { mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' };

test('a PR that cannot be rebased names Squash and merge first, then a merge commit', () => {
  for (const extra of [mergeable, behindBase]) {
    assert.deepEqual(rebaseAnswer(summaryOf(extra), allows(false, true, true), false), { rebase: 'conflicting', safe: 'squash' });
    assert.deepEqual(rebaseAnswer(summaryOf(extra), allows(true, true, true), false), { rebase: 'conflicting', safe: 'squash' });
    assert.deepEqual(rebaseAnswer(summaryOf(extra), allows(true, false, true), false), { rebase: 'conflicting', safe: 'merge' });
  }
});

test('where Rebase and merge is the only method, a PR that cannot be rebased is a merge conflict', () => {
  assert.deepEqual(rebaseAnswer(summaryOf(mergeable), allows(false, false, true), false), { merge: 'conflicting' });
});

test('a rebaseable PR, or a repository without Rebase and merge, answers rebase clean', () => {
  assert.deepEqual(rebaseAnswer(summaryOf(mergeable), allows(false, true, true), true), { rebase: 'clean' });
  assert.deepEqual(rebaseAnswer(summaryOf(mergeable), allows(false, false, true), true), { rebase: 'clean' });
  assert.deepEqual(rebaseAnswer(summaryOf(mergeable), allows(true, true, false), false), { rebase: 'clean' });
});

test('canBeRebased is ignored on a merged, closed, conflicting or uncomputed PR', () => {
  const repository = allows(false, true, true);
  for (const checks of [summaryOf(mergeable, 'MERGED'), summaryOf(mergeable, 'CLOSED'), summaryOf({ mergeable: 'UNKNOWN' }), summaryOf({ mergeable: 'CONFLICTING' })]) {
    assert.deepEqual(rebaseAnswer(checks, repository, false), {}, checks.status + ' ' + checks.merge);
  }
});

test('a missing repository flag or canBeRebased gives no answer', () => {
  const checks = summaryOf(mergeable);
  for (const name of ['mergeCommitAllowed', 'squashMergeAllowed', 'rebaseMergeAllowed']) {
    const repository = allows(false, true, true);
    delete repository[name];
    assert.deepEqual(rebaseAnswer(checks, repository, false), {}, 'without ' + name);
  }
  for (const canBeRebased of [undefined, null]) assert.deepEqual(rebaseAnswer(checks, allows(false, true, true), canBeRebased), {}, String(canBeRebased));
});

function pagedRead(pages) {
  const run = async (file, args) => {
    if (args[0] === 'pr') return { stdout: JSON.stringify({ url: PR, state: 'OPEN', headRefOid: HEAD, statusCheckRollup: [] }) };
    const cursor = args.find(arg => arg.startsWith('cursor='))?.slice(7) ?? 'first';
    const page = pages[cursor];
    assert.ok(page, 'unexpected cursor ' + cursor);
    const query = args.find(arg => arg.startsWith('query='));
    for (const field of ['latestOpinionatedReviews', 'reviewThreads']) {
      if (!page[field]) continue;
      assert.ok(query.includes(field + '(first: 100, after: $cursor)'), field);
      assert.match(query, /hasNextPage endCursor/);
    }
    return { stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: HEAD, ...page } } } }) };
  };
  return watcher.readGitHubPr(PR, undefined, [], { run });
}

for (const blocked of [false, true]) {
  test('GitHub reads both cursors to the end with a ' + (blocked ? 'blocked' : 'clear') + ' second page', async () => {
    const first = pullRequest({
      opinions: Array.from({ length: 100 }, (_, n) => opinion('user-' + n, 'APPROVED', HEAD, 1)),
      threads: Array.from({ length: 100 }, (_, n) => thread('resolved-' + n, [], { resolved: true })),
    });
    first.latestOpinionatedReviews.pageInfo = { hasNextPage: true, endCursor: 'opinions' };
    first.reviewThreads.pageInfo = { hasNextPage: true, endCursor: 'threads' };
    first.comments.pageInfo.hasNextPage = true;
    const pageInfo = { hasNextPage: false };
    const { review } = await pagedRead({
      first,
      opinions: { latestOpinionatedReviews: { pageInfo, nodes: [opinion('owner', blocked ? 'CHANGES_REQUESTED' : 'APPROVED', HEAD, 2)] } },
      threads: { reviewThreads: { pageInfo, nodes: [thread('later', [comment('comment', user('owner'), 3)], { resolved: !blocked })] } },
    });
    assert.deepEqual(review.changesRequested, blocked ? ['owner'] : []);
    assert.equal(review.approvals.length, 100);
    assert.equal(review.unresolved, blocked ? 1 : 0);
    assert.deepEqual(review.keys, blocked ? ['later:comment'] : []);
    assert.equal(review.moreThreads, false);
    assert.equal(review.moreOpinions, false);
    assert.equal(review.more, true);
  });
}

test('a bad cursor or a head change mid-read cannot produce clear evidence', async () => {
  const first = pullRequest();
  first.reviewThreads.pageInfo.hasNextPage = true;
  assert.equal((await pagedRead({ first })).review.moreThreads, true);
  first.reviewThreads.pageInfo.endCursor = 'page';
  assert.equal((await pagedRead({ first, page: { reviewThreads: first.reviewThreads } })).review.moreThreads, true);
  assert.equal((await pagedRead({ first, page: { reviewThreads: first.reviewThreads, headRefOid: OLD } })).review.moreThreads, true);
});

for (const [field, flag, last, read] of [
  ['reviewThreads', 'moreThreads', thread('last', [comment('comment', user('owner'), 3)]), review => review.unresolved === 1],
  ['latestOpinionatedReviews', 'moreOpinions', opinion('owner', 'CHANGES_REQUESTED', HEAD, 2), review => review.changesRequested.length === 1],
]) {
  test('GitHub stops at the page limit on ' + field + ' and reports the rest as unread', async () => {
    const first = pullRequest();
    const pages = { first };
    first[field].pageInfo = { hasNextPage: true, endCursor: 'page-1' };
    for (let page = 1; page < watcher.REVIEW_PAGES; page++) {
      pages['page-' + page] = { [field]: { pageInfo: { hasNextPage: true, endCursor: 'page-' + (page + 1) }, nodes: [] } };
    }
    pages['page-' + (watcher.REVIEW_PAGES - 1)][field].nodes.push(last);
    const { review } = await pagedRead(pages);
    assert.ok(read(review), 'the last page inside the limit is read');
    assert.equal(review[flag], true);
    assert.equal(review.more, true);
    assert.equal(review[flag === 'moreThreads' ? 'moreOpinions' : 'moreThreads'], false);
  });
}

const SINCE = at(20);
const viewer = (id, minutes) => ({ ...comment(id, user('publisher'), minutes), viewerDidAuthor: true });
const other = (id, minutes) => ({ ...comment(id, user('reviewer'), minutes), viewerDidAuthor: false });
const owed = (id, since = SINCE) => ({ thread: id, author: 'reviewer', path: 'src/widget.mjs', line: 12, since });
const answered = (threads, entries, options = {}, more = false) =>
  summarize(pullRequest({ threads, more }), { owed: entries, ...options }).answered ?? [];

for (const [name, state] of [['outdated', { outdated: true }], ['current', {}], ['resolved', { resolved: true }]]) {
  test('REPLY-33: a posted reply newer than the send-back answers an owed ' + name + ' thread', () => {
    const threads = [thread('PRRT_a', [other('C1', 10), viewer('C2', 30)], state)];
    assert.deepEqual(answered(threads, [owed('PRRT_a')], { posted: ['C2'] }), ['PRRT_a']);
  });
}

test('REPLY-33: a posted reply from before the send-back does not answer the thread', () => {
  const threads = [thread('PRRT_a', [other('C1', 10), viewer('C2', 15)])];
  assert.deepEqual(answered(threads, [owed('PRRT_a')], { posted: ['C2'] }), []);
  assert.deepEqual(answered(threads, [owed('PRRT_a', at(15))], { posted: ['C2'] }), []);
});

test('REPLY-33: with no send-back time any posted reply counts', () => {
  const threads = [thread('PRRT_a', [other('C1', 10), viewer('C2', 15)])];
  assert.deepEqual(answered(threads, [{ thread: 'PRRT_a' }], { posted: ['C2'] }), ['PRRT_a']);
});

test('REPLY-33: several owed threads are answered one by one', () => {
  const threads = [
    thread('PRRT_a', [other('A1', 10), viewer('A2', 30)], { outdated: true }),
    thread('PRRT_b', [other('B1', 10)], { outdated: true }),
    thread('PRRT_c', [other('C1', 10), other('C2', 30)]),
    thread('PRRT_d', [other('D1', 10), viewer('D2', 30)]),
  ];
  assert.deepEqual(answered(threads, ['PRRT_a', 'PRRT_b', 'PRRT_c', 'PRRT_d'].map(id => owed(id)), { posted: ['A2', 'D2'] }), ['PRRT_a', 'PRRT_d']);
});

test('REPLY-33: the owner answering on the pull request settles a thread someone else opened, and not one the owner opened', () => {
  assert.deepEqual(answered([thread('PRRT_a', [other('C1', 10), viewer('C2', 30)])], [owed('PRRT_a')]), ['PRRT_a']);
  assert.deepEqual(answered([thread('PRRT_a', [other('C1', 10), viewer('C2', 15)])], [owed('PRRT_a')]), []);
  assert.deepEqual(answered([thread('PRRT_a', [viewer('C1', 10), viewer('C2', 30)])], [owed('PRRT_a')]), []);
});

test('REPLY-33: a deleted thread owes nothing, but only once every page of threads was read', () => {
  assert.deepEqual(answered([], [owed('PRRT_gone')]), ['PRRT_gone']);
  assert.deepEqual(answered([], [owed('PRRT_gone')], {}, true), []);
});

test('REPLY-33: a GitHub read asks who wrote each comment and reports the owed threads answered', async () => {
  const data = pullRequest({ threads: [thread('PRRT_a', [other('C1', 10), viewer('C2', 30)], { outdated: true })] });
  const queries = [];
  const run = async (file, args) => {
    if (args[0] === 'pr') return { stdout: JSON.stringify({ url: PR, state: 'OPEN', headRefOid: HEAD, statusCheckRollup: [] }) };
    queries.push(args.find(arg => arg.startsWith('query=')));
    return { stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: HEAD, ...data } } } }) };
  };
  const { review } = await watcher.readGitHubPr(PR, undefined, [], { run, owed: [owed('PRRT_a')] });
  assert.deepEqual(review.answered, ['PRRT_a']);
  assert.match(queries[0], /viewerDidAuthor/);
});

test('REPLY-33: a review read with nothing owed reports nothing answered', () => {
  const read = watcher.summarizeReview(pullRequest({ threads: [] }), { head: HEAD });
  assert.equal('answered' in read, false);
});

test('REPLY-33: a resolved or outdated thread without its comments is reported as incomplete thread comments', () => {
  for (const state of [{ resolved: true }, { outdated: true }]) {
    const { comments, ...unread } = thread('PRRT_a', [], state);
    assert.throws(() => summarize(pullRequest({ threads: [unread] })), { message: 'GitHub returned incomplete thread comments.' }, JSON.stringify(state));
  }
});

test('REPLY-33: a thread list without page information is read as complete', () => {
  const data = pullRequest();
  delete data.reviewThreads.pageInfo;
  assert.deepEqual(summarize(data, { owed: [owed('PRRT_gone')] }).answered, ['PRRT_gone']);
});

const stamped = (entry, createdAt) => ({ ...entry, createdAt });

test('REPLY-33: a reply is newer than the send-back by its time, not by how the time is written', () => {
  for (const [since, replied, expected] of [
    ['2027-01-01T12:00:00Z', '2027-01-01T12:00:00.123Z', ['PRRT_a']],
    ['2027-01-01T12:00:00.500Z', '2027-01-01T12:00:00Z', []],
    ['2027-01-01T12:00:00Z', '2027-01-01T13:00:00+02:00', []],
  ]) {
    const threads = [thread('PRRT_a', [other('C1', 10), stamped(viewer('C2', 30), replied)])];
    assert.deepEqual(answered(threads, [owed('PRRT_a', since)], { posted: ['C2'] }), expected, replied + ' after ' + since);
  }
});

test('REPLY-33: with a send-back time a GitHub reply without a readable date does not count', () => {
  for (const replied of [undefined, null, '', 'soon']) {
    const threads = [thread('PRRT_a', [other('C1', 10), stamped(viewer('C2', 30), replied)])];
    assert.deepEqual(answered(threads, [owed('PRRT_a')], { posted: ['C2'] }), [], String(replied));
    assert.deepEqual(answered(threads, [{ thread: 'PRRT_a' }], { posted: ['C2'] }), ['PRRT_a'], 'no send-back time: ' + replied);
  }
});

test('REPLY-33: the last GitHub activity is the latest time, kept as the host wrote it', () => {
  for (const [times, latest] of [
    [['2027-01-01T12:00:00Z', '2027-01-01T12:00:00.123Z'], '2027-01-01T12:00:00.123Z'],
    [['2027-01-01T13:30:00+01:00', '2027-01-01T12:45:00Z'], '2027-01-01T12:45:00Z'],
    [['2027-01-01T12:00:00Z', 'soon'], '2027-01-01T12:00:00Z'],
  ]) {
    const comments = times.map((time, index) => stamped(comment('IC_' + index, user('reviewer'), 1), time));
    assert.equal(summarize(pullRequest({ comments })).lastActivityAt, latest, times.join(' then '));
  }
});

const run = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion });
const checksOf = statusCheckRollup => watcher.summarizePr({ state: 'OPEN', headRefOid: HEAD, statusCheckRollup });

test('Hawkeye records every GitHub check by name with its result, failed first', () => {
  const rollup = [run('Tests (windows)', 'SUCCESS'), run('Tests (linux)', 'SUCCESS'), run('Docs', 'SKIPPED'), run('Deploy', null, 'IN_PROGRESS'),
    { context: 'license/cla', state: 'SUCCESS' }, run('Lint', 'FAILURE')];
  const found = checksOf(rollup).checks;
  assert.deepEqual(found?.[0], { name: 'Lint', result: 'failed' });
  assert.deepEqual(Object.fromEntries(found.map(check => [check.name, check.result])),
    { Lint: 'failed', 'Tests (windows)': 'passed', 'Tests (linux)': 'passed', Docs: 'skipped', Deploy: 'running', 'license/cla': 'passed' });
  assert.deepEqual(found.filter(check => check.result === 'passed').map(check => check.name), ['license/cla', 'Tests (linux)', 'Tests (windows)'].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(checksOf([...rollup].reverse()).checks, found);
});

test('a long check list keeps 30 checks, never dropping a failure, and counts the rest', () => {
  const rollup = [...Array.from({ length: 35 }, (_, n) => run('a' + String(n).padStart(2, '0'), 'SUCCESS')), run('z failed', 'FAILURE'), run('n'.repeat(160), 'FAILURE')];
  const summary = checksOf(rollup);
  assert.equal(summary.checks?.length, 30);
  assert.equal(summary.moreChecks, 7);
  assert.deepEqual(summary.checks.slice(0, 2).map(check => check.result), ['failed', 'failed']);
  assert.ok(summary.checks.every(check => check.name.length <= 100));
  assert.equal(summary.failedCount, 2);
});

test('skipped checks sort last, and a full list of 30 counts no extra checks', () => {
  const summary = checksOf([run('a skipped', 'SKIPPED'), run('b running', null, 'IN_PROGRESS'), run('c passed', 'SUCCESS'), run('d failed', 'FAILURE')]);
  assert.deepEqual(summary.checks.map(check => check.result), ['failed', 'passed', 'running', 'skipped']);
  const full = checksOf(Array.from({ length: 30 }, (_, n) => run('check ' + n, 'SUCCESS')));
  assert.equal(full.checks.length, 30);
  assert.ok(!('moreChecks' in full));
});

test('a check with no name is not listed, and names are trimmed', () => {
  assert.ok(!('checks' in checksOf([])));
  const nameless = checksOf([null, run(undefined, 'FAILURE'), run('   ', 'FAILURE')]);
  assert.ok(!('checks' in nameless));
  assert.deepEqual(nameless.failures, []);
  assert.equal(nameless.failedCount, 2);
  assert.deepEqual(checksOf([run('  Lint  ', 'FAILURE')]).checks, [{ name: 'Lint', result: 'failed' }]);
});

test('the failure list holds the first ten failed names in order, each at most 160 characters', () => {
  const names = Array.from({ length: 12 }, (_, n) => 'failed ' + String(n).padStart(2, '0'));
  assert.deepEqual(checksOf([...names].reverse().map(name => run(name, 'FAILURE'))).failures, names.slice(0, 10));
  assert.deepEqual(checksOf([run('n'.repeat(200), 'FAILURE')]).failures, ['n'.repeat(160)]);
});

test('Azure DevOps lists its failed policy types in name order', () => {
  const policy = type => ({ status: 'rejected', configuration: { type: { displayName: type } } });
  const data = { status: 'active', lastMergeSourceCommit: { commitId: HEAD } };
  assert.deepEqual(watcher.summarizeAzureChecks(data, [policy('Status'), policy('Build')]).failures, ['Build', 'Status']);
});
