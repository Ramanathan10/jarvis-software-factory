import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { pullRequestUrl } from './pull-request-url.mjs';
import { FOLLOW_MS, followsChecks, InputError, MAX_EVENT_BYTES } from './store.mjs';

const run = promisify(execFile);
const completed = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const failed = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE']);
const resultOrder = ['failed', 'passed', 'running', 'skipped'];

function checkList(found) {
  if (!found.length) return {};
  const sorted = found.map(({ name, result }) => ({ name: name.slice(0, 100), result }))
    .sort((a, b) => resultOrder.indexOf(a.result) - resultOrder.indexOf(b.result) || a.name.localeCompare(b.name));
  return { checks: sorted.slice(0, 30), ...(sorted.length > 30 && { moreChecks: sorted.length - 30 }) };
}

export function githubPr(url) {
  const found = pullRequestUrl(url);
  return found?.kind === 'github' ? found.canonical : null;
}

export function summarizePr(data) {
  if (!['OPEN', 'MERGED', 'CLOSED'].includes(data?.state) ||
      typeof data.headRefOid !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(data.headRefOid) ||
      !Array.isArray(data.statusCheckRollup)) {
    throw new Error('GitHub returned an incomplete PR observation.');
  }
  const counts = { good: 0, failed: 0, pending: 0 };
  const names = new Set();
  const found = [];
  for (const check of data.statusCheckRollup) {
    const conclusion = check?.state ?? (check?.status === 'COMPLETED' ? check.conclusion : null);
    const name = String(check?.name ?? check?.context ?? '').trim();
    if (name) found.push({ name, result: failed.has(conclusion) ? 'failed' : conclusion === 'SKIPPED' ? 'skipped' : completed.has(conclusion) ? 'passed' : 'running' });
    if (failed.has(conclusion)) {
      counts.failed += 1;
      if (name) names.add(name.slice(0, 160));
    } else if (completed.has(conclusion)) {
      counts.good += 1;
    } else {
      counts.pending += 1;
    }
  }
  const status = data.state === 'MERGED' ? 'merged' :
    data.state === 'CLOSED' ? 'closed' :
    counts.failed > 0 ? 'failed' :
    counts.pending > 0 ? 'running' :
    counts.good > 0 ? 'passed' : 'no-checks';
  const merge = data.state !== 'OPEN' ? null :
    data.mergeable === 'CONFLICTING' || data.mergeStateStatus === 'DIRTY' ? 'conflicting' :
    data.mergeable === 'MERGEABLE' ? (data.mergeStateStatus === 'BEHIND' ? 'behind' : 'clean') : null;
  return { head: data.headRefOid.toLowerCase(), status, failedCount: counts.failed, failures: [...names].sort().slice(0, 10), ...checkList(found), ...(merge && { merge }),
    ...(status === 'merged' && data.mergedAt && { mergedAt: data.mergedAt, followed: data.statusCheckRollup.map(githubCheck) }) };
}

function githubCheck(check) {
  const conclusion = check?.state ?? (check?.status === 'COMPLETED' ? check.conclusion : null);
  const state = failed.has(conclusion) ? 'failed' : completed.has(conclusion) ? 'passed' : 'running';
  return { name: [check?.workflowName, check?.name ?? check?.context].filter(Boolean).join(' / '), url: check?.detailsUrl ?? check?.targetUrl,
    state, endedAt: state === 'running' ? undefined : check?.completedAt ?? check?.startedAt };
}

const severity = { failed: 0, running: 1, passed: 2 };

const buildOf = url => /[?&]buildId=(\d+)/.exec(url)?.[1];
const fromBuild = new WeakMap();
const built = (id, check) => (fromBuild.set(check, id), check);

function followedChecks({ followed, mergedAt }, stored) {
  const known = new Map(stored.map(check => [check.name, check.state]));
  const builds = new Map(stored.filter(check => buildOf(check.url)).map(check => [buildOf(check.url), check.name]));
  const named = new Map();
  for (const check of followed) {
    const name = builds.get(fromBuild.get(check)) ?? (String(check.name ?? '').trim().slice(0, 160).trim() || 'Unnamed check');
    if (check.unread && known.has(name) && known.get(name) !== 'running') continue;
    const ended = Date.parse(check.endedAt);
    if (check.state !== 'running' && !(ended > Date.parse(mergedAt)) && !(Number.isNaN(ended) && known.has(name))) continue;
    if (named.has(name) && severity[named.get(name).state] <= severity[check.state]) continue;
    const url = /^https?:\/\//.test(check.url) ? check.url.slice(0, 500) : '';
    named.set(name, { name, url, state: check.state });
  }
  return [...named.values()].sort((a, b) => severity[a.state] - severity[b.state]).slice(0, 30);
}

export function rebaseOf(checks, repository, canBeRebased) {
  const { mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed } = repository ?? {};
  if (!['clean', 'behind'].includes(checks.merge) ||
      [mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed, canBeRebased].some(flag => typeof flag !== 'boolean')) return {};
  if (!rebaseMergeAllowed || canBeRebased) return { rebase: 'clean' };
  if (squashMergeAllowed) return { rebase: 'conflicting', safe: 'squash' };
  return mergeCommitAllowed ? { rebase: 'conflicting', safe: 'merge' } : { merge: 'conflicting' };
}

const login = actor => actor?.login ?? 'ghost';
const isBot = actor => actor?.__typename === 'Bot' || login(actor).endsWith('[bot]');
const excerpt = text => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
const nodes = (connection, field) => {
  if (!Array.isArray(connection?.nodes)) throw new Error('GitHub returned incomplete ' + field + '.');
  return connection.nodes.filter(Boolean);
};

const answeredSince = (comments, since, at, mine) => comments.some((comment, index) => (since === undefined || Date.parse(at(comment)) > Date.parse(since)) && mine(comment, index));
const latest = times => times.filter(time => !Number.isNaN(Date.parse(time))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);

export function summarizeReview(data, { head, posted = [], owed = [] }) {
  if (!data || typeof data !== 'object' || typeof data.createdAt !== 'string') throw new Error('GitHub returned an incomplete review.');
  const opinions = nodes(data.latestOpinionatedReviews, 'opinions');
  const reviews = nodes(data.reviews, 'reviews');
  const threads = nodes(data.reviewThreads, 'threads');
  const comments = nodes(data.comments, 'comments');
  const ours = new Set(posted);
  const current = review => review.commit?.oid?.toLowerCase() === head;
  const approvals = opinions.filter(review => review.state === 'APPROVED' && current(review)).map(review => login(review.author));
  const changesRequested = opinions.filter(review => review.state === 'CHANGES_REQUESTED' && current(review)).map(review => login(review.author));
  const open = threads.filter(thread => !thread.isResolved);
  const items = [];
  for (const thread of open.filter(thread => !thread.isOutdated)) {
    const said = nodes(thread.comments, 'thread comments');
    const first = said[0];
    const last = said.at(-1);
    if (!last || ours.has(last.id)) continue;
    items.push({ key: thread.id + ':' + last.id, kind: 'thread', author: login(first.author), bot: isBot(first.author),
      path: thread.path ?? undefined, line: thread.line ?? undefined, excerpt: excerpt(first.body), url: last.url ?? first.url, at: last.createdAt });
  }
  for (const review of reviews) {
    if (!current(review) || ours.has(review.id) || !(review.state === 'CHANGES_REQUESTED' || review.body?.trim())) continue;
    items.push({ key: review.id, kind: 'review', author: login(review.author), bot: isBot(review.author), excerpt: excerpt(review.body), url: review.url, at: review.submittedAt });
  }
  for (const comment of comments) {
    if (ours.has(comment.id)) continue;
    items.push({ key: comment.id, kind: 'comment', author: login(comment.author), bot: isBot(comment.author), excerpt: excerpt(comment.body), url: comment.url, at: comment.createdAt });
  }
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const times = [data.createdAt, ...reviews.map(review => review.submittedAt), ...comments.map(comment => comment.createdAt),
    ...threads.flatMap(thread => nodes(thread.comments, 'thread comments').map(comment => comment.createdAt))];
  const allThreads = data.reviewThreads.pageInfo?.hasNextPage !== true;
  const answered = owed.filter(({ thread: id, since }) => {
    const thread = threads.find(item => item.id === id);
    if (!thread) return allThreads;
    const said = nodes(thread.comments, 'thread comments');
    return answeredSince(said, since, comment => comment.createdAt,
      comment => ours.has(comment.id) || (comment.viewerDidAuthor === true && said[0].viewerDidAuthor !== true));
  }).map(item => item.thread);
  return {
    ...(answered.length ? { answered } : {}),
    approvals: approvals.slice(0, 100), changesRequested: changesRequested.slice(0, 100),
    unresolved: open.filter(thread => !thread.isOutdated).length,
    earlier: open.filter(thread => thread.isOutdated).length +
      opinions.filter(review => review.state === 'CHANGES_REQUESTED' && !current(review)).length,
    items: items.slice(0, 10).map(({ at, ...item }) => JSON.parse(JSON.stringify(item))),
    keys: items.slice(0, 1000).map(item => item.key),
    moreThreads: data.reviewThreads.pageInfo?.hasNextPage === true,
    moreOpinions: data.latestOpinionatedReviews.pageInfo?.hasNextPage === true,
    more: items.length > 1000 || [data.reviews, data.reviewThreads, data.latestOpinionatedReviews, data.comments].some(connection => connection.pageInfo?.hasNextPage === true),
    lastActivityAt: latest(times),
  };
}

const reviewFields = {
  latestOpinionatedReviews: 'state submittedAt commit { oid } author { __typename login }',
  reviewThreads: 'id isResolved isOutdated path line comments(last: 100) { nodes { id body createdAt url viewerDidAuthor author { __typename login } } }',
};

const connectionField = field => field + '(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { ' + reviewFields[field] + ' } }';

const query = fields => `query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
    pullRequest(number: $number) {
      headRefOid
      ${fields}
    }
  }
}`;

export const reviewQuery = query(`createdAt canBeRebased
      ${connectionField('latestOpinionatedReviews')}
      ${connectionField('reviewThreads')}
      reviews(last: 100) { pageInfo { hasNextPage: hasPreviousPage } nodes { id state body submittedAt url commit { oid } author { __typename login } } }
      comments(last: 100) { pageInfo { hasNextPage: hasPreviousPage } nodes { id body createdAt url author { __typename login } } }`);

export const REVIEW_PAGES = 20;

async function completeReview(pull, readPage) {
  for (const field of Object.keys(reviewFields)) {
    const cursors = new Set();
    let page = pull[field];
    const all = [...nodes(page, field)];
    while (page.pageInfo?.hasNextPage !== false) {
      const { hasNextPage, endCursor } = page.pageInfo ?? {};
      if (hasNextPage !== true || typeof endCursor !== 'string' || !endCursor || cursors.has(endCursor) ||
          cursors.size === REVIEW_PAGES - 1) break;
      cursors.add(endCursor);
      try {
        const next = await readPage(query(connectionField(field)), endCursor);
        const continuation = next.pullRequest[field];
        all.push(...nodes(continuation, field));
        page = continuation;
      } catch {
        break;
      }
    }
    pull[field] = { nodes: all, pageInfo: { hasNextPage: page.pageInfo?.hasNextPage !== false } };
  }
}

export const PR_VIEW_FIELDS = 'url,state,headRefOid,statusCheckRollup,mergeable,mergeStateStatus,mergedAt';

function withheld(env, host) {
  if (host.toLowerCase() === process.env.GH_HOST?.toLowerCase()) return env;
  for (const name of enterpriseTokens) delete env[name];
  return env;
}

const enterpriseTokens = ['GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];

const readOptions = (signal, host) => ({
  cwd: fileURLToPath(new URL('.', import.meta.url)),
  signal, timeout: 15000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  env: withheld({ ...process.env, GH_PROMPT_DISABLED: '1' }, host),
});

export async function readGitHubPr(url, signal, posted = [], { run: runner = run, owed } = {}) {
  const found = pullRequestUrl(url);
  if (found?.kind !== 'github') throw new Error('Unsupported PR URL.');
  const options = readOptions(signal, found.host);
  const { stdout } = await runner('gh', ['pr', 'view', found.canonical, '--json', PR_VIEW_FIELDS], options);
  const data = JSON.parse(stdout);
  if (pullRequestUrl(data.url)?.key !== found.key) throw new Error('GitHub returned a different PR.');
  const checks = summarizePr(data);
  const [owner, name, , number] = new URL(found.canonical).pathname.split('/').filter(Boolean);
  const readPage = async (query, cursor) => {
    const answer = await runner('gh', ['api', 'graphql', '--hostname', found.host, '-f', 'query=' + query, '-f', 'owner=' + owner,
      '-f', 'name=' + name, '-F', 'number=' + number, ...(cursor ? ['-f', 'cursor=' + cursor] : [])], options);
    const { data, errors } = JSON.parse(answer.stdout);
    if (errors?.length || data?.repository?.pullRequest?.headRefOid !== checks.head) throw new Error('GitHub returned an incomplete review or the PR head changed.');
    return data.repository;
  };
  const repository = await readPage(reviewQuery);
  await completeReview(repository.pullRequest, readPage);
  const review = summarizeReview(repository.pullRequest, { head: checks.head, posted, owed });
  return { ...checks, ...rebaseOf(checks, repository, repository.pullRequest.canBeRebased), review };
}

const azSafe = /^[A-Za-z0-9._:/=-]+$/;
const azOrganization = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const guid = /^[0-9A-Fa-f-]{36}$/;
const azureChecks = new Set(['Build', 'Status']);
const azureFailed = new Set(['rejected', 'broken']);
const azureGood = new Set(['approved', 'notApplicable']);
const azureEnded = { completed: 'merged', abandoned: 'closed' };
const azureMerge = { conflicts: 'conflicting', succeeded: 'clean' };
const approving = new Set([10, 5]);
const objecting = new Set([-10, -5]);
const unresolvedThread = thread => thread?.isDeleted !== true && ['active', 'pending'].includes(thread?.status) && spoken(thread).length > 0;

export async function runAz(file, args, { platform = process.platform, exec = run, ...options } = {}) {
  const settings = { timeout: 15000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, ...options };
  if (platform !== 'win32') return exec(file, args, settings);
  const unsafe = args.find(argument => typeof argument !== 'string' || !azSafe.test(argument));
  if (unsafe !== undefined) throw new Error('Refused an az argument: ' + JSON.stringify(unsafe));
  return exec([file, ...args].join(' '), { ...settings, shell: true });
}

export function summarizeAzureChecks(data, policies) {
  const counts = { good: 0, failed: 0, pending: 0 };
  const names = new Set();
  const found = [];
  for (const policy of policies) {
    const name = policy?.configuration?.type?.displayName;
    if (!azureChecks.has(name) || policy.configuration.isEnabled === false) continue;
    found.push({ name: String(policy.configuration.settings?.displayName || policy.context?.buildDefinitionName || policy.configuration.settings?.statusName || name),
      result: azureFailed.has(policy.status) ? 'failed' : policy.status === 'approved' ? 'passed' : policy.status === 'notApplicable' ? 'skipped' : 'running' });
    if (policy.configuration.isBlocking === false) continue;
    if (azureFailed.has(policy.status)) {
      counts.failed += 1;
      names.add(name);
    } else if (azureGood.has(policy.status)) {
      counts.good += 1;
    } else {
      counts.pending += 1;
    }
  }
  const merge = data.status !== 'active' ? null : azureMerge[data.mergeStatus] ?? null;
  return {
    head: data.lastMergeSourceCommit.commitId.toLowerCase(),
    status: azureEnded[data.status] ?? (counts.failed > 0 ? 'failed' : counts.pending > 0 ? 'running' : counts.good > 0 ? 'passed' : 'no-checks'),
    failedCount: counts.failed, failures: [...names].sort().slice(0, 10),
    ...checkList(found),
    ...(merge && { merge }),
  };
}

const fit = (value, max) => String(value).slice(0, max);
const azureName = person => fit((person?.isContainer === true ? person.displayName : undefined) ?? person?.uniqueName ?? person?.displayName ?? 'ghost', 100);
const spoken = thread => (Array.isArray(thread?.comments) ? thread.comments : []).filter(comment => comment && comment.commentType !== 'system' && comment.isDeleted !== true);
const stamp = comment => String(comment.lastUpdatedDate ?? comment.publishedDate);

export function summarizeAzureReview(data, threads, { canonical, posted = [], owed = [], account }) {
  const ours = new Set(posted);
  const reviewers = Array.isArray(data.reviewers) ? data.reviewers : [];
  const open = threads.filter(unresolvedThread);
  const items = [];
  for (const thread of open) {
    const kept = thread.comments.filter(comment => comment?.isDeleted !== true);
    const first = kept[0];
    const last = kept.at(-1);
    const key = thread.id + '/' + last.id;
    if (ours.has(key)) continue;
    const file = thread.threadContext?.filePath;
    items.push({
      key: fit(key, 200), kind: file ? 'thread' : 'comment', author: azureName(first.author), bot: !/^[^@\s]+@[^@\s]+$/.test(String(first.author?.uniqueName ?? '')),
      path: file === undefined || file === null ? undefined : fit(file, 500), line: file ? thread.threadContext.rightFileStart?.line : undefined,
      excerpt: excerpt(first.content), url: fit(canonical + '?discussionId=' + thread.id, 500), at: stamp(last),
    });
  }
  items.sort((a, b) => b.at.localeCompare(a.at));
  const times = [data.creationDate, ...threads.flatMap(thread => spoken(thread).flatMap(comment => [comment.publishedDate, comment.lastUpdatedDate]))];
  const owner = account?.toLowerCase();
  const byOwner = comment => String(comment.author?.uniqueName ?? '').toLowerCase() === owner;
  const answered = owed.filter(({ thread: id, since }) => {
    const thread = threads.find(item => String(item?.id) === id);
    if (!thread || thread.isDeleted === true) return true;
    const said = spoken(thread);
    return answeredSince(said, since, comment => comment.publishedDate,
      comment => ours.has(thread.id + '/' + comment.id) || (byOwner(comment) && !byOwner(said[0])));
  }).map(item => item.thread);
  return {
    ...(answered.length ? { answered } : {}),
    approvals: reviewers.filter(reviewer => approving.has(reviewer.vote)).map(azureName).slice(0, 100),
    changesRequested: reviewers.filter(reviewer => objecting.has(reviewer.vote)).map(azureName).slice(0, 100),
    unresolved: open.length,
    earlier: 0,
    items: items.slice(0, 10).map(({ at, ...item }) => JSON.parse(JSON.stringify(item))),
    keys: items.map(item => item.key).slice(0, 1000),
    moreThreads: false, moreOpinions: false, more: items.length > 1000,
    lastActivityAt: latest(times),
  };
}

const azureState = status => (azureFailed.has(status) ? 'failed' : azureGood.has(status) ? 'passed' : 'running');

async function azureMergedChecks({ data, policies, runs, az, canonical, organization, project }) {
  const head = data.lastMergeSourceCommit.commitId.toLowerCase();
  const checks = [];
  const builds = new Map();
  const ended = new Map();
  for (const policy of policies) {
    const { type, settings, isBlocking, isEnabled } = policy?.configuration ?? {};
    if (!azureChecks.has(type?.displayName) || isBlocking === false || isEnabled === false) continue;
    const name = settings?.displayName ?? settings?.statusName;
    const id = String(policy.context?.buildId ?? '');
    const state = azureState(policy.status);
    const endedAt = state === 'running' ? undefined : policy.completedDate;
    if (type.displayName === 'Build' && /^\d+$/.test(id)) {
      builds.set(id, name);
      if (Date.parse(endedAt) <= Date.parse(data.closedDate)) ended.set(id, { state, endedAt });
    } else checks.push({ name: name ?? type.displayName, url: canonical, state, endedAt });
  }
  for (const run of runs) if (run.head === head && /^\d+$/.test(run.id) && !builds.has(run.id)) builds.set(run.id, run.name);
  for (const [id, name] of builds) {
    const link = organization + '/' + project + '/_build/results?buildId=' + id;
    let build;
    try {
      build = await az(['pipelines', 'runs', 'show', '--id', id, '--project', project]);
    } catch {
      checks.push(built(id, { name: name ?? 'Build ' + id, url: link, ...(ended.get(id) ?? { state: 'running', unread: true }) }));
      continue;
    }
    checks.push(built(id, {
      name: name ?? build.definition?.name ?? 'Build ' + id,
      url: build._links?.web?.href ?? link,
      state: build.status !== 'completed' ? 'running' : build.result === 'succeeded' ? 'passed' : 'failed',
      endedAt: build.finishTime ?? undefined,
    }));
  }
  return { mergedAt: data.closedDate, followed: checks };
}

export async function readAzurePr(url, signal, posted = [], { run: runner = runAz, runs = [], owed = [] } = {}) {
  const found = pullRequestUrl(url);
  if (found?.kind !== 'azure-devops') throw new Error('Unsupported PR URL.');
  if (!azOrganization.test(found.org)) throw new Error('Refused an Azure DevOps organization.');
  const organization = found.host === 'dev.azure.com' ? 'https://dev.azure.com/' + found.org : 'https://' + found.host;
  const options = { cwd: fileURLToPath(new URL('.', import.meta.url)), signal };
  const az = async args => JSON.parse((await runner('az', [...args, '--org', organization, '-o', 'json'], options)).stdout);
  const data = await az(['repos', 'pr', 'show', '--id', found.id]);
  if (pullRequestUrl(data?.repository?.webUrl + '/pullrequest/' + data?.pullRequestId)?.key !== found.key) {
    throw new Error('Azure DevOps returned a different PR.');
  }
  const commit = data.lastMergeSourceCommit?.commitId;
  if (!['active', ...Object.keys(azureEnded)].includes(data.status) || typeof commit !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commit)) {
    throw new Error('Azure DevOps returned an incomplete PR observation.');
  }
  const repository = data.repository.id;
  const project = data.repository.project?.id;
  if (!guid.test(repository) || !guid.test(project)) throw new Error('Azure DevOps returned an incomplete PR observation.');
  const policies = await az(['repos', 'pr', 'policy', 'list', '--id', found.id]);
  const threads = await az(['devops', 'invoke', '--area', 'git', '--resource', 'pullRequestThreads', '--route-parameters',
    'project=' + project, 'repositoryId=' + repository, 'pullRequestId=' + found.id, '--api-version', '7.1']);
  if (!Array.isArray(policies) || !Array.isArray(threads?.value)) throw new Error('Azure DevOps returned an incomplete PR observation.');
  const followed = data.status === 'completed' && data.closedDate
    ? await azureMergedChecks({ data, policies, runs, az, canonical: found.canonical, organization, project }) : {};
  let account;
  if (owed.length) {
    try {
      account = JSON.parse((await runner('az', ['account', 'show', '-o', 'json'], options)).stdout)?.user?.name;
    } catch {}
  }
  return { ...summarizeAzureChecks(data, policies), ...followed, review: summarizeAzureReview(data, threads.value, { canonical: found.canonical, posted, owed, account }) };
}

const readers = { github: readGitHubPr, 'azure-devops': readAzurePr };
const warnings = {
  github: (story, found) => 'Hawkeye could not observe ' + story + '. Check GitHub CLI access to ' + found.host + ' and the next poll.',
  'azure-devops': story => 'Hawkeye could not observe ' + story + '. Check Azure CLI access (az extension add --name azure-devops, then az login) and the next poll.',
};

export const readPullRequest = (url, signal, posted, options) => readers[pullRequestUrl(url)?.kind](url, signal, posted, options);

function fitReview(event) {
  const { review } = event.observation;
  if (!review || Buffer.byteLength(JSON.stringify(event)) <= MAX_EVENT_BYTES) return event;
  const kept = { ...review, more: true, keys: [], items: [] };
  const fitted = { ...event, observation: { ...event.observation, review: kept } };
  let remaining = MAX_EVENT_BYTES - Buffer.byteLength(JSON.stringify(fitted));
  function append(list, value) {
    const size = Buffer.byteLength(JSON.stringify(value)) + (list.length ? 1 : 0);
    if (size > remaining) return false;
    remaining -= size;
    list.push(value);
    return true;
  }
  for (const key of review.keys) {
    if (!append(kept.keys, key)) break;
    const item = review.items[kept.items.length];
    if (item?.key === key) append(kept.items, item);
  }
  return fitted;
}

export async function watchOnce(store, { readPr = readPullRequest, signal, warn = console.error } = {}) {
  const changed = [];
  for (const story of store.watchTargets()) {
    let revision = story.revision;
    const following = followsChecks(story.mergedChecks);
    const own = { url: story.pr, posted: story.prPosted ?? [], owed: story.prOwed, follow: following, skip: !following && story.prObservation?.status === 'merged' };
    const targets = story.phase === 'lessons' ? story.retro.lessonPrs.map(item => ({ url: item.url, posted: item.posted ?? [], lesson: true })) : [];
    if (following || story.phase !== 'lessons') targets.push(own);
    for (const target of targets) {
      if (signal?.aborted) break;
      const found = pullRequestUrl(target.url);
      if (!(found?.kind in readers) || target.skip) continue;
      const recorded = !target.lesson && Boolean(story.retro?.mergedAt);
      const record = (type, observation) => {
        const event = { key: randomUUID(), type, story: story.id, revision, url: target.url, observation };
        const fitted = observation ? fitReview(event) : event;
        const result = store.record(fitted);
        revision = result.revision ?? revision;
        return { ...result, observation: fitted.observation };
      };
      const giveUp = () => {
        if (!target.follow || Date.now() - Date.parse(story.mergedChecks.mergedAt) < FOLLOW_MS) return;
        try {
          record('merged-checks');
        } catch (error) {
          if (!(error instanceof InputError && error.status === 409)) throw error;
        }
      };
      try {
        const runs = story.pipelineRuns?.filter(run => run.result === 'running') ?? [];
        let observation = await readPr(target.url, signal, target.posted, { runs, owed: target.owed ?? [] });
        if (signal?.aborted) break;
        if (observation.followed) {
          observation = { ...observation, followed: followedChecks(observation, story.mergedChecks?.checks ?? []) };
        }
        if (recorded && observation.status !== 'merged') {
          giveUp();
          continue;
        }
        if (observation.review?.moreThreads || observation.review?.moreOpinions) {
          warn('The review on ' + story.id + ' has unread threads or opinions. Readiness is blocked until a complete poll succeeds.');
        }
        const { head, status, mergedAt, followed, checks, moreChecks } = observation;
        const result = recorded ? record('merged-checks', { head, status, mergedAt, followed, checks, moreChecks }) : record('pr-observed', observation);
        if (result.wake) changed.push({ story: story.id, seq: result.seq, ...(target.lesson ? { url: target.url } : {}), ...result.observation, ...(result.feedback ? { feedback: true } : {}), ...(result.conflict ? { conflict: true } : {}) });
      } catch (error) {
        if (signal?.aborted) break;
        if (error instanceof InputError && error.status === 409) continue;
        warn(warnings[found.kind](story.id, found));
        giveUp();
      }
    }
    if (signal?.aborted) break;
  }
  return changed;
}

export async function waitForWake(store, story, seconds) {
  const deadline = performance.now() + seconds * 1000;
  while (true) {
    const pending = store.pendingFor(story);
    if (pending.length || performance.now() >= deadline) return pending;
    await delay(Math.min(1000, Math.max(0, deadline - performance.now())));
  }
}

const forWorker = new Set(['answer', 'approve', 'plan-feedback', 'comparison-choice', 'request-cleanup']);

export async function waitForAny(store, { after, seconds, pollMs = 1000 }) {
  const from = after ?? Math.max(0, ...store.pending().map(event => event.seq));
  const deadline = performance.now() + seconds * 1000;
  while (true) {
    const news = store.pending().filter(event => event.seq > from && (!forWorker.has(event.type) || !store.hasWorker(event.story)));
    if (news.length || performance.now() >= deadline) return news;
    await delay(Math.min(pollMs, Math.max(0, deadline - performance.now())));
  }
}

export async function watch(store, seconds, signal, emit = console.log) {
  while (!signal.aborted) {
    const wakes = await watchOnce(store, { signal });
    for (const wake of wakes) emit(JSON.stringify(wake));
    if (!signal.aborted) await delay(seconds * 1000, undefined, { signal });
  }
}
