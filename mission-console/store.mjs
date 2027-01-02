import { workflow, checkEvidence } from './workflow.mjs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute } from 'node:path';
import { documentTypes, mediaTypes } from './media.mjs';
import { pullRequestUrl } from './pull-request-url.mjs';
import { harnessKey, phases, roles } from './roles.mjs';

export const MAX_EVENT_BYTES = 32768;
export const workerPhases = new Set(['scout', 'planning', 'testing', 'red', 'building', 'gates', 'mutation', 'review', 'comparison', 'diagram', 'publishing', 'ci', 'retro', 'lessons', 'pr-review']);
const transitions = {
  scout: 'planning',
  testing: 'red',
  red: 'building',
  building: 'gates',
  gates: 'mutation',
  mutation: 'review',
  review: 'comparison-choice',
  comparison: 'publishing',
};
export const workerEvents = {
  scout: ['handoff'],
  planning: ['draft-plan', 'question', 'plan'],
  testing: ['handoff'],
  red: ['handoff'],
  building: ['handoff', 'return-to-testing'],
  gates: ['handoff', 'return-to-build', 'return-to-testing'],
  mutation: ['handoff', 'return-to-testing'],
  review: ['handoff', 'return-to-build'],
  comparison: ['artifact', 'question', 'handoff', 'return-to-build'],
  diagram: ['artifact', 'handoff'],
  publishing: ['diagram-start', 'pr-opened', 'return-to-build', 'blocked'],
  ci: ['pr-ready', 'diagram-start', 'return-to-build'],
  'pr-review': ['question', 'handoff', 'return-to-build'],
  retro: ['question', 'handoff', 'lesson-pr', 'release-worker'],
  lessons: ['question', 'lesson-pr', 'release-worker'],
};
const assigned = type => 'A worker is still assigned. Record release-worker yourself with this assignment, then record ' + type + ' again.';
const expects = phase => (workerEvents[phase] ? ' In ' + phase + ', record ' + workerEvents[phase].join(', ') + '.' : '');
export const wakes = new Set([
  'create', 'question', 'answer', 'plan', 'approve', 'plan-feedback', 'handoff', 'return-to-build',
  'comparison-choice', 'replan', 'return-to-testing', 'retro-start', 'blocked', 'resume', 'assign-worktree', 'release-worker', 'select-harness',
  'pr-opened', 'pr-ready', 'pr-recheck', 'merged',
  'request-cleanup', 'cleanup-blocked',
  'diagram-start', 'pr-review-start', 'lesson-pr',
]);

export const backgroundEvents = new Set(['merged-checks', 'checks-seen']);
export const FOLLOW_MS = 6 * 60 * 60 * 1000;
export const followsChecks = merged => Boolean(merged) && (!merged.read || merged.checks.some(check => check.state === 'running'));
export const unseenFailures = merged => merged?.checks.filter(check => check.state === 'failed' && !check.seen) ?? [];
const followable = url => ['github', 'azure-devops'].includes(pullRequestUrl(url)?.kind);

const envelope = ['story', 'key', 'type', 'revision', 'by', 'harness', 'assignment', 'detail'];
export const eventFields = {
  create: ['title', 'detail', 'branch', 'worktree', 'repo', 'mode'],
  'select-harness': [],
  approve: [],
  'request-cleanup': [],
  question: ['question', 'prompt', 'options', 'recommended', 'comparison', 'reviewLimit', 'modeChoice'],
  answer: ['question', 'answer'],
  'withdraw-question': ['question', 'detail'],
  'draft-plan': ['detail'],
  plan: ['detail', 'diagram', 'comparison', 'mode', 'notes'],
  'plan-feedback': ['comments', 'note'],
  activity: ['detail', 'file', 'change', 'diff', 'posted', 'url', 'pipeline', 'command', 'run'],
  artifact: ['kind', 'path', 'detail'],
  'assign-worker': ['session', 'provisional', 'host'],
  'worker-session': ['session'],
  'release-worker': ['detail', 'stopped', 'summary', 'notes'],
  'turn-started': ['pid', 'log'],
  'turn-ended': ['outcome', 'code', 'signal', 'detail', 'wake'],
  'jarvis-woken': ['handled'],
  'jarvis-turn-started': ['session', 'pid', 'log'],
  'jarvis-turn-ended': ['outcome', 'code', 'detail'],
  handoff: ['detail', 'command', 'seen', 'counts', 'notRun', 'threads', 'reviewMethod', 'reusedPass', 'summary', 'notes', 'findings'],
  'return-to-build': ['detail', 'seen', 'findings', 'threads', 'summary', 'notes', 'counts', 'notRun'],
  'lesson-pr': ['url', 'worktree', 'branch'],
  'assign-worktree': ['branch', 'worktree'],
  'comparison-choice': ['run'],
  'pr-opened': ['url', 'requiredPipelines', 'summary', 'notes'],
  'pr-ready': ['detail', 'head'],
  'pr-observed': ['url', 'observation'],
  'merged-checks': ['url', 'observation'],
  'checks-seen': [],
  'diagram-start': ['detail'],
  'retro-start': ['detail'],
  'pr-review-start': ['detail'],
  'return-to-testing': ['detail', 'summary', 'notes', 'counts', 'notRun'],
  replan: ['detail', 'mode'],
  blocked: ['detail'],
  resume: ['detail'],
  'pr-recheck': ['detail'],
  merged: ['detail'],
  'cleanup-blocked': ['detail'],
  'complete-cleanup': ['detail'],
};

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function requireThat(condition, message, status) {
  if (!condition) throw new InputError(message, status);
}

function string(value, field, max = 4000) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= max, field + ' is required and must fit within ' + max + ' characters.');
  return value.trim();
}

function identifier(value, field) {
  requireThat(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value), 'Invalid ' + field + '.');
  return value;
}

function samePhase(story, phase) {
  requireThat(story.phase === phase, 'The story is in ' + story.phase + ', not ' + phase + '.' + expects(story.phase), 409);
}

const openQuestion = question => !question.answer && !question.withdrawn;
const pullRequestQuestion = id => /^pr-\d+-\d+$/.test(id);

function requireReviewAnswers(story) {
  requireThat(!story.questions.some(question => pullRequestQuestion(question.id) && openQuestion(question)),
    'The PR review still has open questions.', 409);
}

function withdrawQuestions(story, now, only) {
  const withdrawn = story.questions.filter(question => openQuestion(question) && only(question));
  for (const question of withdrawn) question.withdrawn = { at: now, reason: 'The PR merged.' };
  return withdrawn.length ? ' Withdrawn because the PR merged: ' + withdrawn.map(question => question.id).join(', ') + '.' : '';
}

function addQuestion(story, input) {
  requireThat(story.phase !== 'closed' || jarvisNotice(input), 'The story is closed.', 409);
  const id = identifier(input.question, 'question ID');
  requireThat(!(story.retro?.mergedAt && pullRequestQuestion(id)), 'The PR merged; a PR review question is moot.', 409);
  requireThat(!story.questions.some(question => question.id === id), 'Question ID already exists.', 409);
  requireThat(Array.isArray(input.options) && input.options.length >= 2 && input.options.length <= 3, 'Provide two or three options.');
  const options = input.options.map(option => string(option, 'option', 300));
  requireThat(new Set(options).size === options.length, 'Options must be distinct.');
  requireThat(Number.isInteger(input.recommended) && options[input.recommended], 'Provide the recommended option index.');
  if (input.comparison !== undefined) {
    samePhase(story, 'comparison');
    requireThat(input.comparison === true && options.length === 2 && options[0] === 'Accept' && options[1] === 'Request changes',
      'A comparison question needs comparison: true and the options Accept and Request changes, in that order.');
    requireThat(!story.comparisonDecision, 'The current comparison already has a decision or an open question.', 409);
    story.comparisonDecision = { question: id };
  }
  if (input.modeChoice !== undefined) {
    samePhase(story, 'planning');
    requireThat(!story.approved, 'The owner approved this story; its mode can only change to strict.', 409);
    requireThat(input.modeChoice === true && ['Fast', 'Standard', 'Strict'].every(mode => options.includes(mode)) && input.recommended === 0,
      'A mode question needs modeChoice: true, the options Fast, Standard and Strict, and recommended: 0.');
  }
  requireThat(input.reviewLimit === undefined || input.reviewLimit === true, 'reviewLimit can only be true.');
  story.questions.push({ id, prompt: string(input.prompt, 'prompt'), options, recommended: input.recommended,
    ...(input.reviewLimit ? { reviewLimit: true } : {}), ...(input.modeChoice ? { modeChoice: true } : {}) });
  return input.prompt;
}

function answerQuestion(story, input) {
  const question = story.questions.find(question => question.id === input.question);
  requireThat(!question?.withdrawn, 'Question ' + input.question + ' was withdrawn: ' + question?.withdrawn?.reason, 409);
  requireThat(story.phase !== 'closed' || question?.id.startsWith('action-jarvis-'), 'The story is closed.', 409);
  requireThat(question && !question.answer, 'Question is unavailable or already answered.', 409);
  if (typeof input.answer === 'number') {
    requireThat(Number.isInteger(input.answer) && question.options[input.answer], 'Invalid answer option.');
    question.answer = question.options[input.answer];
  } else {
    question.answer = string(input.answer, 'custom answer');
  }
  if (story.comparisonDecision?.question === question.id) story.comparisonDecision.accepted = input.answer === 0;
  if (question.modeChoice && typeof input.answer === 'number') story.mode = question.answer.toLowerCase();
  if (question.reviewLimit) story.reviewLimitAnswer = question.id;
  return question.answer;
}

function withdrawQuestion(story, input, now) {
  requireThat(story.phase !== 'closed', 'The story is closed.', 409);
  const question = story.questions.find(question => question.id === input.question);
  requireThat(question && openQuestion(question), 'Question is unavailable, answered or already withdrawn.', 409);
  if (story.comparisonDecision?.question === question.id) delete story.comparisonDecision;
  question.withdrawn = { at: now, reason: string(input.detail, 'reason') };
  return question.id + ' withdrawn: ' + question.withdrawn.reason;
}

function requireRoundLeft(story, reviewRoundLimit) {
  let limit;
  try {
    limit = reviewRoundLimit();
  } catch (error) {
    requireThat(false, error.message, 409);
  }
  const rounds = story.reviewRounds ?? 0;
  requireThat(rounds < limit || story.reviewLimitAnswer, 'Returns from review: ' + rounds + '. The review round limit is ' + limit +
    '. While still assigned, ask the owner a question with reviewLimit: true that lists the findings. One answer allows one more return.', 409);
}

function endReviewLimit(story) {
  delete story.reviewLimitAnswer;
  for (const question of story.questions.filter(openQuestion)) delete question.reviewLimit;
}

function validHead(head) {
  return typeof head === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head);
}

const itemKinds = ['thread', 'review', 'comment'];
const short = (value, max) => typeof value === 'string' && value.length <= max;
const count = value => Number.isSafeInteger(value) && value >= 0;
const names = value => Array.isArray(value) && value.length <= 100 && value.every(name => short(name, 100));

const incompleteReview = review => review?.moreThreads || review?.moreOpinions ||
  (review?.more && (review.moreThreads === undefined || review.moreOpinions === undefined));
const reviewBlocks = review => Boolean(review?.changesRequested.length || review?.unresolved || incompleteReview(review));

function reviewOf(review) {
  if (review === undefined) return undefined;
  requireThat(review && typeof review === 'object' && names(review.approvals) && names(review.changesRequested) &&
    count(review.unresolved) && count(review.earlier) && typeof review.more === 'boolean' &&
    [review.moreThreads, review.moreOpinions].every(flag => flag === undefined || typeof flag === 'boolean') &&
    (review.lastActivityAt === undefined || short(review.lastActivityAt, 40)) &&
    (review.answered === undefined || (Array.isArray(review.answered) && review.answered.length <= 1000 && review.answered.every(id => short(id, 200)))) &&
    Array.isArray(review.keys) && review.keys.length <= 1000 && review.keys.every(key => short(key, 200)) &&
    Array.isArray(review.items) && review.items.length <= 10 && review.items.every(item => item && short(item.key, 200) &&
      itemKinds.includes(item.kind) && short(item.author, 100) && typeof item.bot === 'boolean' && short(item.excerpt, 200) &&
      short(item.url, 500) && (item.path === undefined || short(item.path, 500)) && (item.line === undefined || count(item.line))),
  'Supply valid review evidence.');
  return {
    approvals: review.approvals, changesRequested: review.changesRequested, unresolved: review.unresolved, earlier: review.earlier,
    items: review.items.map(({ key, kind, author, bot, path, line, excerpt, url }) => ({ key, kind, author, bot, path, line, excerpt, url })),
    keys: review.keys, more: review.more, moreThreads: review.moreThreads, moreOpinions: review.moreOpinions, lastActivityAt: review.lastActivityAt,
    ...(review.answered?.length ? { answered: review.answered } : {}),
  };
}

const labels = {
  failed: 'CI failed', passed: 'Reported checks passed', running: 'Checks still running',
  'no-checks': 'No checks reported', merged: 'PR merged', closed: 'PR closed without merge',
};

const runResults = ['passed', 'failed', 'running'];
const checkResults = [...runResults, 'skipped'];

function pipelineName(name) {
  return typeof name === 'string' && name.length >= 1 && name.length <= 160 && name === name.trim();
}

const runKeys = ['name', 'id', 'head', 'result', 'url'];

function requiredPipelinesOf(list) {
  requireThat(Array.isArray(list) && list.length >= 1 && list.length <= 10 && list.every(pipelineName) &&
    new Set(list).size === list.length, 'List 1 to 10 distinct required pipeline names of at most 160 characters.');
  return list;
}

function runOf(run) {
  requireThat(run && typeof run === 'object' && Object.keys(run).every(key => runKeys.includes(key)) && pipelineName(run.name) &&
    typeof run.id === 'string' && run.id.length >= 1 && run.id.length <= 100 && validHead(run.head) && runResults.includes(run.result) &&
    typeof run.url === 'string' && run.url.length <= 500, 'Supply a valid pipeline run: name, id, head, result and url.');
  const parsed = URL.parse(run.url);
  requireThat(parsed?.protocol === 'https:', 'Use an https pipeline run URL.');
  requireThat(!parsed.username && !parsed.password, 'Leave credentials out of the pipeline run URL.');
  return { name: run.name, id: run.id, head: run.head, result: run.result, url: parsed.href };
}

function lessonEntry(story, url, recorded = false) {
  const found = pullRequestUrl(url);
  const holds = story.phase === 'lessons' || (recorded && story.phase === 'retro' && story.retro?.mergedAt);
  return holds && found ? story.retro.lessonPrs?.find(item => item.url === found.canonical) : undefined;
}

const runningChecks = merged => {
  const running = merged?.checks.filter(check => check.state === 'running') ?? [];
  return running.length ? 'Checks still running on ' + merged.head.slice(0, 12) + ': ' + running.map(check => check.name).join(', ') : '';
};

function checksOf(list) {
  requireThat(Array.isArray(list) && list.length <= 30 && list.every(check => check && text(check.name, 160) && short(check.url, 500) &&
    (check.url === '' || /^https?:\/\//.test(check.url)) && ['running', 'passed', 'failed'].includes(check.state)), 'Supply valid merged checks.');
  return list.map(({ name, url, state }) => ({ name, url, state }));
}

function rosterOf({ checks, moreChecks }) {
  requireThat(checks === undefined || (Array.isArray(checks) && checks.length <= 30 &&
    checks.every(item => item && short(item.name, 100) && checkResults.includes(item.result))), 'Supply a valid check list.');
  requireThat(moreChecks === undefined || count(moreChecks), 'Supply a valid count of further checks.');
  return { ...(checks?.length ? { checks: checks.map(({ name, result }) => ({ name, result })) } : {}), ...(moreChecks ? { moreChecks } : {}) };
}

function listAfterMerge(story, seen) {
  if (!story.mergedChecks || followsChecks(story.mergedChecks) || !seen.checks) return seen;
  const { checks, ...rest } = seen;
  const ended = checks.filter(check => check.result !== 'running');
  return { ...rest, ...(ended.length ? { checks: ended } : {}) };
}

function followMerge(story, observation, now) {
  const merged = story.mergedChecks;
  if (merged && !followsChecks(merged)) return false;
  const expired = from => Date.parse(now) - Date.parse(from) >= FOLLOW_MS;
  let next;
  if (!observation) {
    requireThat(merged && expired(merged.mergedAt), 'Supply the observed merge.', 409);
    next = { ...merged, read: true, ...(merged.read ? {} : { unreadable: true }) };
  } else {
    if (observation.followed === undefined || !followable(story.pr)) return false;
    requireThat(validHead(observation.head) && short(observation.mergedAt, 40) && Number.isFinite(Date.parse(observation.mergedAt)), 'Supply the observed merge.');
    const seen = checksOf(observation.followed);
    if (merged?.read && merged.head !== observation.head) return false;
    next = merged?.read ? { ...merged, checks: [...merged.checks] } : { head: observation.head, mergedAt: observation.mergedAt, read: true, checks: [] };
    for (const check of seen) {
      const at = next.checks.findIndex(item => item.name === check.name);
      if (at >= 0) {
        if (next.checks[at].state !== check.state || next.checks[at].url !== check.url) next.checks[at] = check;
      } else if (next.checks.length < 30 && (!merged?.read || check.state === 'running')) next.checks.push(check);
    }
  }
  if (expired(next.mergedAt)) next.checks = next.checks.map(check => (check.state === 'running' ? { ...check, state: 'unknown' } : check));
  if (JSON.stringify(next) === JSON.stringify(merged)) return false;
  story.mergedChecks = next;
  return true;
}

function observeMerged(story, input, now) {
  requireThat(story.pr && input.url === story.pr, 'The registered PR is no longer being watched.', 409);
  const { observation } = input;
  requireThat(!observation || observation.status === 'merged', 'Only a merged read follows checks.');
  if (!followMerge(story, observation, now)) return null;
  const { head, checks, unreadable } = story.mergedChecks;
  const previous = story.prObservation;
  const seen = observation
    ? { head: observation.head, status: 'merged', failedCount: 0, failures: [], ...rosterOf(observation), ...(previous?.review ? { review: previous.review } : {}), at: now }
    : previous;
  if (seen) story.prObservation = listAfterMerge(story, seen);
  const named = state => checks.filter(check => check.state === state).map(check => check.name);
  const said = [runningChecks(story.mergedChecks),
    ...['failed', 'unknown'].map(state => named(state).length && 'Checks ' + state + ': ' + named(state).join(', '))].filter(Boolean);
  return 'Hawkeye · After the merge' + (head ? ' · ' + head.slice(0, 12) : '') + ' · ' +
    (said.join(' · ') || (unreadable ? 'The merge could not be read' : checks.length ? 'All followed checks passed' : 'No checks to follow'));
}

function seeChecks(story) {
  const failures = unseenFailures(story.mergedChecks);
  requireThat(failures.length, 'There is no unseen failed check.', 409);
  for (const check of failures) check.seen = true;
  return 'Failed checks seen: ' + failures.map(check => check.name).join(', ');
}

function observePr(story, input, now) {
  const lesson = lessonEntry(story, input.url);
  requireThat(lesson || (story.phase !== 'closed' && story.pr && input.url === story.pr),
    'The registered PR is no longer being watched.', 409);
  const target = lesson ?? story;
  const seenKey = lesson ? 'seen' : 'prSeen';
  const mergedBefore = !lesson && story.prObservation?.status === 'merged' && input.observation?.status === 'merged';
  const watching = !mergedBefore && (Boolean(lesson) || ['ci', 'merge', 'pr-review'].includes(story.phase));
  const observation = input.observation;
  if (!watching && !['merged', 'closed'].includes(observation?.status)) return null;
  requireThat(validHead(observation?.head), 'Supply the observed PR head.');
  const { head, status, failedCount, failures } = observation;
  requireThat(['failed', 'passed', 'running', 'no-checks', 'merged', 'closed'].includes(status) &&
    Number.isSafeInteger(failedCount) && failedCount >= 0 && Array.isArray(failures) &&
    failures.length <= Math.min(10, failedCount) && failures.every(name => typeof name === 'string' && name.length <= 160),
  'Supply valid check evidence.');
  const roster = rosterOf(observation);
  requireThat(observation.merge === undefined || ['conflicting', 'behind', 'clean'].includes(observation.merge), 'Supply a valid merge answer.');
  requireThat([undefined, 'conflicting', 'clean'].includes(observation.rebase) && (observation.rebase === 'conflicting'
    ? ['squash', 'merge'].includes(observation.safe) : observation.safe === undefined), 'Supply a valid rebase answer.');
  const current = { head, status, failedCount: status === 'failed' ? failedCount : 0, failures: status === 'failed' ? failures : [] };
  const { answered, ...review } = (watching ? reviewOf(observation.review) : undefined) ?? {};
  const seenReview = Object.keys(review).length ? review : undefined;
  const previous = lesson ? lesson.observation : story.prObservation;
  const kept = watching ? seenReview : previous?.review;
  const merge = ['merged', 'closed'].includes(status) ? undefined : observation.merge ?? (previous?.head === head ? previous.merge : undefined);
  const unanswered = observation.merge === undefined && observation.rebase === undefined && previous?.head === head;
  const { rebase, safe } = ['merged', 'closed'].includes(status) ? {} : (unanswered ? previous : observation);
  const checksSame = previous && Object.keys(current).every(key => JSON.stringify(current[key]) === JSON.stringify(previous[key]));
  const reviewing = story.phase === 'pr-review';
  const seen = new Set(target[seenKey] ?? []);
  const earlier = new Set(reviewing ? previous?.review?.keys : []);
  const fresh = seenReview ? review.keys.filter(key => !seen.has(key) && !earlier.has(key)) : [];
  const newlyBlocked = !reviewing && !['merged', 'closed'].includes(status) && reviewBlocks(seenReview) && (story.phase === 'merge' || !reviewBlocks(previous?.review));
  const followed = !lesson && status === 'merged' && followMerge(story, observation, now);
  const listedRoster = lesson ? roster : listAfterMerge(story, roster);
  const listSame = JSON.stringify(listedRoster) === JSON.stringify({ ...(previous?.checks ? { checks: previous.checks } : {}), ...(previous?.moreChecks ? { moreChecks: previous.moreChecks } : {}) });
  if (!followed && !newlyBlocked && !answered && checksSame && listSame && previous.merge === merge && previous.rebase === rebase && previous.safe === safe && JSON.stringify(kept) === JSON.stringify(previous.review) && !fresh.length) return null;
  const priorHead = previous?.head ?? (lesson ? undefined : story.readyHead);
  const newHead = Boolean(priorHead && priorHead !== current.head);
  const reconcileReady = story.phase === 'merge' && !previous && !story.readyHead;
  const listed = current.failures.length ? ' · ' + current.failures.join(', ') : '';
  if (newlyBlocked && story.phase === 'merge') {
    delete story.readyHead;
    story.phase = 'ci';
  }
  const feedback = fresh.length > 0 || newlyBlocked;
  const said = fresh.length ? ' · New feedback · ' + fresh.length + (fresh.length === 1 ? ' item' : ' items') : newlyBlocked ? ' · Review blocks readiness' : '';
  const conflict = (lesson || ['ci', 'merge'].includes(story.phase)) && merge === 'conflicting' && (previous?.merge !== 'conflicting' || newHead);
  const shown = merge === 'conflicting' ? ' · Merge conflict with main' : merge === 'behind' ? ' · Behind main' : '';
  const stuck = rebase === 'conflicting' && merge !== 'conflicting'
    ? ' · Rebase and merge would conflict: use ' + (safe === 'squash' ? 'Squash and merge' : 'a merge commit') : '';
  const detail = 'Hawkeye · ' + (newHead ? 'New head · ' : '') + labels[status] + ' · ' + head.slice(0, 12) + listed + shown + stuck + said +
    (followed && runningChecks(story.mergedChecks) ? ' · ' + runningChecks(story.mergedChecks) : '');
  const stored = { ...current, ...listedRoster, ...(merge ? { merge } : {}), ...(rebase ? { rebase } : {}), ...(safe ? { safe } : {}), ...(kept ? { review: kept } : {}), at: now };
  if (lesson) lesson.observation = stored;
  else story.prObservation = stored;
  if (!lesson && answered && story.prOwed) story.prOwed = story.prOwed.filter(item => !answered.includes(item.thread));
  if (seenReview && !reviewing) {
    const live = new Set(review.keys);
    target[seenKey] = [...[...seen].filter(key => !live.has(key)), ...live].slice(-1000);
  }
  if (!lesson && ['ci', 'merge'].includes(story.phase)) {
    if (merge === 'conflicting') story.conflictFresh = [...new Set([...(story.conflictFresh ?? []), ...fresh])];
  }
  const passing = value => value === 'passed' || (value === 'no-checks' && story.requiredPipelines?.length > 0);
  const checks = !checksSame && (lesson ? ['failed', 'merged', 'closed'].includes(status) : newHead || reconcileReady || ['failed', 'merged', 'closed'].includes(status) || passing(status) ||
    Boolean(previous && (['failed', 'closed'].includes(previous.status) || passing(previous.status))));
  return { detail, feedback, conflict, wake: checks || feedback || conflict, ...(lesson ? { url: lesson.url, observation: stored } : {}) };
}

function checkFields(input) {
  const { type } = input;
  if (!Object.hasOwn(eventFields, type)) return;
  const fields = eventFields[type];
  const unknown = Object.keys(input).filter(key => input[key] !== undefined && !envelope.includes(key) && !fields.includes(key)).sort();
  requireThat(!unknown.length, type + ' does not take ' + unknown.join(', ') + '. It takes ' +
    (fields.length ? fields.join(', ') : 'no fields of its own') + '.' + (type === 'handoff' ? ' Put each result in detail.' : ''));
  if (!fields.includes('detail') && input.detail !== undefined) return string(input.detail, 'detail');
}

function markSeen(story, seen) {
  if (seen === undefined) return;
  requireThat(Array.isArray(seen) && seen.length <= 1000 && seen.every(key => short(key, 200) && key.trim()),
    'List at most 1000 review keys the worker read.');
  story.prSeen = [...new Set([...(story.prSeen ?? []), ...seen])];
}

const whole = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).filter(key => value[key] !== undefined).sort().join() === [...keys].sort().join() && keys.every(key => count(value[key]));
const listOf = (value, each) => Array.isArray(value) && value.length >= 1 && value.length <= 50 &&
  value.every(item => item && typeof item === 'object' && !Array.isArray(item) && each(item));
const text = (value, max) => short(value, max) && Boolean(value.trim());
const only = (item, keys) => Object.keys(item).every(key => item[key] === undefined || keys.includes(key));
const lineOf = item => item.line === undefined || (Number.isSafeInteger(item.line) && item.line > 0);
const kept = item => Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));

export const findingKinds = ['bug', 'test-gap', 'security', 'instruction', 'docs', 'other'];
const severities = ['critical', 'high', 'medium', 'low'];
export const threadOutcomes = ['fixed', 'replied', 'needs-owner', 'to-build'];

function countsOf(story, input) {
  if (input.counts === undefined) return undefined;
  requireThat(['gates', 'mutation'].includes(story.phase), 'Only a handoff from gates or mutation takes counts.');
  if (story.phase === 'gates') {
    requireThat(whole(input.counts, ['passed', 'failed']), 'Send gates counts as passed and failed, each a whole number.');
    return { passed: input.counts.passed, failed: input.counts.failed };
  }
  requireThat(whole(input.counts, ['killed', 'total']) && input.counts.killed <= input.counts.total,
    'Send mutation counts as killed and total, each a whole number, with killed no more than total.');
  return { killed: input.counts.killed, total: input.counts.total };
}

function notRunOf(story, input) {
  if (input.notRun === undefined) return undefined;
  requireThat(['gates', 'mutation'].includes(story.phase), 'Only a handoff from gates or mutation takes notRun.');
  requireThat(input.counts === undefined, 'Send counts or notRun, not both.');
  requireThat(text(input.notRun, 300), 'Send notRun as the reason the tests or mutants did not run, at most 300 characters.');
  return input.notRun.trim();
}

function findingsOf(story, input) {
  if (input.findings === undefined) return undefined;
  requireThat(story.phase === 'review', 'Only a return-to-build from review takes findings.');
  requireThat(listOf(input.findings, item => only(item, ['kind', 'path', 'line', 'summary', 'severity']) && findingKinds.includes(item.kind) && (item.severity === undefined || severities.includes(item.severity)) &&
    text(item.path, 500) && lineOf(item) && text(item.summary, 300)),
  'Send findings as a list of 1 to 50, each with kind (' + findingKinds.slice(0, -1).join(', ') + ' or other), path, an optional line and a one-sentence summary of at most 300 characters.');
  return input.findings.map(({ kind, path, line, summary, severity }) => kept({ kind, path, line, summary, severity }));
}

const threadIds = { github: /^PRRT_[A-Za-z0-9_=-]+$/, 'azure-devops': /^\d+$/ };
const watchedHost = url => threadIds[pullRequestUrl(url)?.kind];

function threadsOf(story, input, owesReplies) {
  if (input.threads === undefined) return undefined;
  requireThat(story.phase === 'pr-review', 'Only a handoff or return-to-build from pr-review takes threads.');
  const outcomes = input.type === 'handoff' ? threadOutcomes.filter(outcome => outcome !== 'to-build') : threadOutcomes;
  requireThat(listOf(input.threads, item => only(item, ['author', 'path', 'line', 'comment', 'outcome', 'commit', 'thread']) && text(item.author, 100) &&
    (item.path === undefined ? item.line === undefined : text(item.path, 500) && lineOf(item)) && text(item.comment, 300) && outcomes.includes(item.outcome) &&
    (item.commit === undefined || (item.outcome === 'fixed' && typeof item.commit === 'string' && /^[a-f0-9]{7,64}$/i.test(item.commit)))),
  'Send threads as a list of 1 to 50, each with author, an optional path and line, comment (its first sentence, at most 300 characters) and outcome (fixed, replied, needs-owner or, on return-to-build, to-build); only a fixed thread takes commit, a hexadecimal hash.');
  requireThat(input.threads.every(item => item.thread === undefined
    ? !(owesReplies && item.outcome === 'to-build' && item.path !== undefined)
    : item.outcome === 'to-build' && text(item.thread, 200) && (watchedHost(story.pr)?.test(item.thread) ?? true)),
  'A to-build thread on a file needs thread, its review thread id (PRRT_... on GitHub, the number on Azure DevOps); no other outcome takes it.');
  return input.threads.map(({ author, path, line, comment, outcome, commit, thread }) => kept({ author, path, line, comment, outcome, commit, thread }));
}

const LINE = 300;
const line = value => text(value, LINE);
const lines = (min, max) => value => Array.isArray(value) && value.length >= min && value.length <= max && value.every(line);
const record = (value, shape) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && only(value, Object.keys(shape)) &&
  Object.entries(shape).every(([key, valid]) => valid(value[key]));
const optional = valid => value => value === undefined || valid(value);
const oneOf = (...values) => value => values.includes(value);
const flag = value => typeof value === 'boolean';
const testTypes = { unit: count, integration: count, e2e: count, docs: count };
const checkRow = value => record(value, { name: line, result: oneOf('passed', 'failed', 'not-run'), note: optional(line) }) &&
  (value.result === 'passed' || value.note !== undefined);
const lessonLists = { lessons: lines(0, 5), followups: lines(0, 5) };

const summaryShapes = {
  scout: { shape: { touches: line, finding: line, risks: line }, words: 'touches, finding and risks' },
  testing: {
    shape: { new: count, updated: count, types: value => record(value, testTypes), covers: line, notCovered: optional(line) },
    words: 'new and updated (whole numbers), types {unit, integration, e2e, docs} adding up to new + updated, covers and an optional notCovered',
    also: value => Object.values(value.types).reduce((sum, each) => sum + each, 0) === value.new + value.updated,
  },
  red: { shape: { asExpected: flag, reason: line }, words: 'asExpected (true or false) and reason' },
  building: { shape: { changed: lines(1, 3) }, words: 'changed, 1 to 3 strings' },
  gates: {
    shape: { checks: value => Array.isArray(value) && value.length <= 8 && value.every(checkRow) },
    words: 'checks, 0 to 8 of {name, result (passed, failed or not-run), note}, with note required unless passed',
  },
  mutation: { shape: {}, words: 'no fields: send {}' },
  review: { shape: { verdict: oneOf('CLEAN', 'APPROVE', 'ACCEPTED') }, words: 'verdict: CLEAN, APPROVE or ACCEPTED' },
  returned: { shape: { verdict: oneOf('CONCERNS', 'BLOCK') }, words: 'verdict: CONCERNS or BLOCK' },
  comparison: { shape: { differs: line }, words: 'differs' },
  diagram: { shape: { shows: line }, words: 'shows' },
  publishing: { shape: { draft: flag }, words: 'draft (true or false)' },
  'pr-review': { shape: { feedback: line }, words: 'feedback' },
  retro: { shape: lessonLists, words: 'lessons and followups, 0 to 5 strings each' },
};

function summaryPhase(story, type) {
  const { phase } = story;
  if (type === 'pr-opened') return phase === 'publishing' ? phase : undefined;
  if (type === 'release-worker') return phase === 'retro' && story.retro.mergedAt ? phase : undefined;
  if (type === 'handoff') return Object.hasOwn(summaryShapes, phase) && phase !== 'publishing' ? phase : undefined;
  if (type === 'return-to-build') return { gates: 'gates', review: 'returned', 'pr-review': 'pr-review' }[phase];
  return ['gates', 'mutation'].includes(phase) ? phase : undefined;
}

const TRACE = /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{7,64}\b|\b(?:event|seq)\s*#?\d+/i;
const stringsIn = value => typeof value === 'string' ? [value] : typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [];

function summaryOf(story, input) {
  const { type, summary, notes } = input;
  if (summary === undefined && notes === undefined) return {};
  const phase = summaryPhase(story, type);
  requireThat(type === 'plan' || phase !== undefined,
    'No summary or notes are taken by ' + type + ' in ' + story.phase + '.');
  if (summary !== undefined) {
    const { shape, words, also } = summaryShapes[phase];
    requireThat(record(summary, shape) && (!also || also(summary)),
      'Send the ' + story.phase + ' summary with ' + words + '. Every text field is at most ' + LINE + ' characters.');
    requireThat(summary.verdict !== 'ACCEPTED' || input.findings, 'An ACCEPTED verdict lists the findings left open in findings.');
  }
  if (notes !== undefined) {
    requireThat(summary !== undefined || type === 'plan', 'Send notes only with a summary.');
    requireThat(lines(0, 3)(notes), 'Send notes as 0 to 3 strings of at most ' + LINE + ' characters each.');
  }
  const sent = [summary, notes, input.notRun, input.findings?.map(item => item.summary)];
  requireThat(!stringsIn(sent).some(value => TRACE.test(value)),
    'Leave commit hashes and event numbers out of summary and notes text, and out of the notRun and findings sent with them. Put them in detail.');
  return { summary, notes };
}

function stageData(story, input, owesReplies) {
  if (input.reusedPass !== undefined) {
    requireThat(story.phase === 'mutation', 'Only a mutation handoff takes reusedPass.');
    requireThat(validHead(input.reusedPass), 'Send the full commit SHA of the previous passing mutation check.');
    requireThat(input.counts === undefined && input.notRun === undefined, 'Report reusedPass alone without counts or notRun.');
  }
  const data = {
    reusedPass: input.reusedPass, findings: findingsOf(story, input), threads: threadsOf(story, input, owesReplies),
    counts: countsOf(story, input), notRun: notRunOf(story, input),
    ...summaryOf(story, input),
  };
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
}

function keepTurn(story, input) {
  const { id, role, session, turn } = story.worker;
  if (turn && input.stopped !== true) story.releasedWorker = { id, role, ...(session === undefined ? {} : { session }), turn };
}

const jarvisTurnEvents = ['jarvis-woken', 'jarvis-turn-started', 'jarvis-turn-ended'];
const jarvisNotice = input => input.type === 'question' && typeof input.question === 'string' && input.question.startsWith('action-jarvis-');

function oweReplies(story, threads) {
  if (!watchedHost(story.pr)) return;
  const since = story.prObservation?.review?.lastActivityAt;
  for (const { thread, author, path, line } of threads) {
    if (thread === undefined) continue;
    const entry = kept({ thread, author, path, line, since });
    story.prOwed = [...(story.prOwed ?? []).filter(item => item.thread !== entry.thread), entry];
  }
}

function apply(story, input, now, reviewRoundLimit, owesReplies) {
  requireThat(story.harness || ['select-harness', 'release-worker'].includes(input.type), 'Select the story harness first.', 409);
  requireThat(!story.blocked || jarvisNotice(input) || ['resume', 'answer', 'replan', 'assign-worktree', 'release-worker', 'select-harness', 'merged', 'turn-started', 'turn-ended', 'worker-session', ...jarvisTurnEvents].includes(input.type),
    story.retro?.mergedAt ? 'Resume the blocked story first.' : 'Resume or replan the blocked story first.', 409);
  switch (input.type) {
    case 'select-harness':
      requireThat(!story.harness && !story.worker && story.phase !== 'closed',
        'Select a harness only for an older open story without one or an assigned worker.', 409);
      story.harness = string(input.harness, 'harness', 100);
      return 'Story harness selected · ' + story.harness;
    case 'question':
      return addQuestion(story, input);
    case 'answer':
      return answerQuestion(story, input);
    case 'withdraw-question':
      return withdrawQuestion(story, input, now);
    case 'draft-plan':
      samePhase(story, 'planning');
      requireThat(input.assignment === story.worker?.id, 'Report from the current assignment.', 409);
      story.draftPlan = { text: string(input.detail, 'working plan', 16000), at: now,
        answers: story.questions.filter(question => question.answer).length };
      story.activity = { at: now, role: 'planner' };
      return 'Captain America updated the working plan.';
    case 'plan':
      samePhase(story, 'planning');
      requireThat(!story.questions.some(openQuestion), 'The plan still has open questions.', 409);
      story.plan = string(input.detail, 'plan', 16000);
      requireThat(typeof input.comparison === 'boolean', 'Say whether the plan captures before and after: send comparison as true or false.');
      story.comparisonRequested = input.comparison;
      if (input.mode !== undefined) {
        workflow(input.mode, InputError);
        requireThat(!story.approved || input.mode === 'strict' || input.mode === story.mode,
          'The owner approved this story; its mode can only change to strict.', 409);
        story.mode = input.mode;
      }
      if ((input.diagram ?? false) === false) delete story.diagramRequested;
      else story.diagramRequested = string(input.diagram, 'plan diagram scope', 1000);
      delete story.draftPlan;
      delete story.feedback;
      story.phase = 'approval';
      return 'Planner submitted the plan for approval.';
    case 'approve':
      samePhase(story, 'approval');
      story.approved = true;
      story.phase = 'testing';
      return 'Plan approved.';
    case 'plan-feedback': {
      samePhase(story, 'approval');
      const comments = input.comments ?? [];
      requireThat(Array.isArray(comments) && comments.length <= 50, 'Send at most 50 plan comments.');
      const parsed = comments.map(item => ({
        quote: string(item?.quote, 'commented plan text', 2000),
        comment: string(item?.comment, 'plan comment', 4000),
      }));
      const note = input.note === undefined || input.note === '' ? undefined : string(input.note, 'plan feedback', 8000);
      requireThat(parsed.length || note, 'Add a comment or a note before requesting changes.');
      story.feedback = { comments: parsed, note, at: now };
      story.draftPlan = { text: story.plan, at: now, answers: story.questions.filter(question => question.answer).length };
      delete story.plan;
      delete story.diagramRequested;
      delete story.comparisonRequested;
      story.phase = 'planning';
      return ['the owner requested plan changes.', note,
        ...parsed.map((item, n) => (n + 1) + '. On "' + item.quote.replace(/\s+/g, ' ').slice(0, 300) + '": ' + item.comment)]
        .filter(Boolean).join('\n');
    }
    case 'activity':
      requireThat(workerPhases.has(story.phase) || ['publishing', 'merge'].includes(story.phase), 'This phase has no reporting worker.', 409);
      requireThat(input.assignment === story.worker?.id, 'Report from the current assignment.', 409);
      if (input.file !== undefined) {
        const path = string(input.file, 'file', 1000);
        const change = string(input.change, 'change summary', 300);
        const diff = input.diff === undefined ? '' : string(input.diff, 'diff', 3000);
        const previous = story.files.findIndex(file => file.path === path);
        const file = { path, change, diff, at: now };
        if (previous >= 0) story.files[previous] = file;
        else story.files.push(file);
      }
      if (input.posted !== undefined) {
        requireThat(Array.isArray(input.posted) && input.posted.length <= 500 && input.posted.every(id => short(id, 200) && id.trim()),
          'List at most 500 posted comment IDs.');
        const lesson = input.url === undefined ? undefined : lessonEntry(story, input.url, true);
        requireThat(input.url === undefined || lesson, 'That lesson PR is not recorded on this story.', 409);
        const holder = lesson ?? story;
        const key = lesson ? 'posted' : 'prPosted';
        holder[key] = [...new Set([...(holder[key] ?? []), ...input.posted])].slice(-500);
      }
      if (input.pipeline !== undefined) {
        const parsed = URL.parse(string(input.pipeline, 'pipeline run URL', 500));
        requireThat(parsed?.protocol === 'https:', 'Use an https pipeline run URL.');
        story.pipeline = parsed.href;
      }
      if (input.run !== undefined) {
        requireThat(input.pipeline === undefined, 'Record a pipeline run as run or pipeline, not both.');
        const run = { ...runOf(input.run), at: now };
        const kept = (story.pipelineRuns ?? []).filter(item => item.name !== run.name || item.head !== run.head);
        story.pipelineRuns = [...kept, run].slice(-50);
        story.pipeline = run.url;
      }
      story.activity = { at: now, role: phases[story.phase][0] };
      return string(input.detail, 'activity');
    case 'artifact': {
      requireThat(story.phase !== 'closed', 'The story is closed.', 409);
      requireThat(input.assignment === story.worker?.id, 'Report from the current assignment.', 409);
      requireThat(['before', 'after', 'diagram', 'recording', 'document'].includes(input.kind), 'Choose an evidence kind.');
      const path = string(input.path, 'evidence path', 2000);
      requireThat(isAbsolute(path), 'Use an absolute evidence file path.');
      let realPath;
      let stat;
      try {
        realPath = realpathSync.native(path);
        stat = statSync(realPath);
      } catch {
        throw new InputError('The evidence file is unavailable.');
      }
      const document = input.kind === 'document';
      requireThat(stat.isFile() && stat.size > 0 && (document ? stat.size <= 1048576 && documentTypes[extname(realPath).toLowerCase()]
        : mediaTypes[extname(realPath).toLowerCase()]),
        document ? 'Register a nonempty Markdown, JSON, or text file up to 1 MiB.' : 'Register a nonempty PNG, JPEG, WebP, MP4, or WebM file.');
      const artifact = { id: input.key, kind: input.kind, caption: string(input.detail, 'evidence caption', 1000),
        path: realPath, size: stat.size, mtimeMs: stat.mtimeMs, at: now };
      story.artifacts = (story.artifacts ?? []).filter(entry => entry.path !== realPath);
      story.artifacts.push(artifact);
      if (story.comparisonDecision) {
        requireThat(story.comparisonDecision.accepted !== undefined, 'Withdraw the comparison question before changing its evidence.', 409);
        if (story.comparisonDecision.accepted) delete story.comparisonDecision;
      }
      return 'Evidence added · ' + artifact.caption;
    }
    case 'assign-worker':
      requireThat(workerPhases.has(story.phase), 'This phase has no assignable worker.', 409);
      requireThat(!story.worker, 'Release the previous worker before assigning another.', 409);
      requireThat(input.host === undefined || input.host === story.harness, 'Use the harness selected for this story.', 409);
      story.worker = {
        id: input.key,
        role: phases[story.phase][0],
        ...(input.provisional === true ? {} : { session: string(input.session, 'session reference', 400) }),
      };
      delete story.activity;
      return roles[story.worker.role].job + ' assigned.';
    case 'worker-session':
      requireThat(story.worker && story.worker.id === input.assignment, 'Current assignment does not match.', 409);
      requireThat(story.worker.session === undefined, 'The worker already has its session.', 409);
      story.worker.session = string(input.session, 'session reference', 400);
      return 'Worker session recorded.';
    case 'release-worker':
      requireThat(story.worker && story.worker.id === input.assignment, 'Current assignment does not match.', 409);
      keepTurn(story, input);
      delete story.worker;
      delete story.activity;
      return string(input.detail, 'release evidence');
    case 'turn-started':
      requireThat(story.worker && story.worker.id === input.assignment, 'Current assignment does not match.', 409);
      requireThat(!story.worker.turn && !story.releasedWorker, 'A worker turn is already running.', 409);
      requireThat(Number.isSafeInteger(input.pid) && input.pid > 0, 'Supply the process ID of the turn.');
      story.worker.turn = { pid: input.pid, log: string(input.log, 'turn log', 1000), at: now };
      return 'Worker turn started.';
    case 'turn-ended':
      requireThat(input.signal === undefined || (typeof input.signal === 'string' && /^SIG[A-Z0-9]+$/.test(input.signal) &&
        input.code == null && input.outcome === 'failed'), 'Invalid termination signal.');
      if (story.releasedWorker && story.releasedWorker.id === input.assignment) {
        requireThat(['ended', 'failed', 'lost'].includes(input.outcome), 'Supply how the turn ended.');
        requireThat(input.code === undefined || input.code === null || Number.isSafeInteger(input.code), 'Invalid exit code.');
        story.releasedWorker.lastTurn = { outcome: input.outcome, at: now, ...(Number.isSafeInteger(input.code) ? { code: input.code } : {}), ...(input.signal ? { signal: input.signal } : {}) };
        delete story.releasedWorker;
        return string(input.detail, 'turn outcome');
      }
      requireThat(story.worker && story.worker.id === input.assignment, 'Current assignment does not match.', 409);
      requireThat(story.worker.turn, 'No turn is running.', 409);
      requireThat(['ended', 'failed', 'lost'].includes(input.outcome), 'Supply how the turn ended.');
      requireThat(input.code === undefined || input.code === null || Number.isSafeInteger(input.code), 'Invalid exit code.');
      delete story.worker.turn;
      story.worker.lastTurn = { outcome: input.outcome, at: now, ...(Number.isSafeInteger(input.code) ? { code: input.code } : {}), ...(input.signal ? { signal: input.signal } : {}) };
      return string(input.detail, 'turn outcome');
    case 'jarvis-woken':
      requireThat(!story.jarvis?.turn && !story.jarvis?.waking, 'Jarvis is already checking this story.', 409);
      requireThat(Number.isSafeInteger(input.handled) && input.handled >= 0, 'Supply the highest news seq handed to Jarvis.');
      story.jarvis = { ...story.jarvis, handled: input.handled, waking: now };
      return 'Jarvis woken for news up to event ' + input.handled + '.';
    case 'jarvis-turn-started':
      requireThat(!story.jarvis?.turn, 'A Jarvis turn is already running.', 409);
      requireThat(Number.isSafeInteger(input.pid) && input.pid > 0, 'Supply the process ID of the turn.');
      story.jarvis = { ...story.jarvis, session: string(input.session, 'session reference', 400),
        turn: { pid: input.pid, log: string(input.log, 'turn log', 1000), at: now } };
      delete story.jarvis.waking;
      return 'Jarvis turn started.';
    case 'jarvis-turn-ended':
      requireThat(story.jarvis?.turn || story.jarvis?.waking, 'No Jarvis turn is running.', 409);
      requireThat(['ended', 'failed', 'lost'].includes(input.outcome), 'Supply how the turn ended.');
      requireThat(input.code === undefined || input.code === null || Number.isSafeInteger(input.code), 'Invalid exit code.');
      delete story.jarvis.turn;
      delete story.jarvis.waking;
      story.jarvis.lastTurn = { outcome: input.outcome, at: now, ...(Number.isSafeInteger(input.code) ? { code: input.code } : {}) };
      return string(input.detail, 'turn outcome');
    case 'handoff':
      if (story.phase === 'comparison') {
        requireThat(story.comparisonDecision?.accepted === true,
          story.comparisonDecision?.accepted === false ? 'The owner requested changes. Record return-to-build with the finding.'
            : 'Ask a question with comparison: true and wait for the owner to select Accept.', 409);
      }
      if (story.phase === 'diagram') {
        requireThat(['publishing', 'ci', 'merge'].includes(story.diagram?.returnPhase), 'Diagram return phase is unavailable.', 409);
        const evidence = string(input.detail, 'diagram evidence');
        story.phase = story.diagram.returnPhase;
        story.diagram.completedAt = now;
        story.diagram.detail = evidence;
        return evidence;
      }
      if (story.phase === 'pr-review') {
        requireReviewAnswers(story);
        const outcome = string(input.detail, 'PR review outcome');
        markSeen(story, input.seen);
        story.phase = story.prReview?.returnPhase ?? 'ci';
        story.prReview = { ...story.prReview, completedAt: now, detail: outcome };
        return outcome;
      }
      if (story.phase === 'lessons') {
        requireThat(!story.questions.some(openQuestion), 'The story has open questions.', 409);
        const open = story.retro.lessonPrs.filter(item => !['merged', 'closed'].includes(item.observation?.status)).map(item => item.url);
        requireThat(!open.length, 'Lesson PRs still open: ' + open.join(', ') + '.', 409);
        const closing = string(input.detail, 'closing detail');
        story.phase = 'closed';
        story.retro.completedAt = now;
        story.retro.detail = closing;
        return closing;
      }
      if (story.phase === 'retro') {
        requireThat(story.retro?.mergedAt || ['ci', 'merge'].includes(story.retro?.returnPhase), 'Retro return phase is unavailable.', 409);
        requireThat(!story.retro.mergedAt || !story.questions.some(openQuestion), 'The story has open questions.', 409);
        const lessons = string(input.detail, 'retro lessons');
        story.phase = story.retro.mergedAt ? (story.retro.lessonPrs?.length ? 'lessons' : 'closed') : story.retro.returnPhase;
        if (story.phase !== 'lessons') story.retro.completedAt = now;
        story.retro.detail = lessons;
        return lessons;
      }
      requireThat(transitions[story.phase], 'The story is in ' + story.phase + ', which has no handoff.' + expects(story.phase), 409);
      requireThat(story.phase !== 'gates' || !(input.counts?.failed > 0),
        input.counts?.failed + ' failed on the quick gate. Fix the cause and hand off with none failed, or record return-to-build.', 409);
      if (['red', 'building', 'gates', 'mutation'].includes(story.phase)) string(input.command, 'verification command');
      if (story.phase === 'review') endReviewLimit(story);
      story.phase = story.phase === 'review' && story.comparisonRequested !== undefined ? (story.comparisonRequested ? 'comparison' : 'publishing') : transitions[story.phase];
      return string(input.detail, 'handoff evidence');
    case 'lesson-pr': {
      requireThat((story.phase === 'retro' && story.retro?.mergedAt) || story.phase === 'lessons', 'Record a lesson PR in a merged retro or while waiting on lesson PRs.', 409);
      requireThat(input.by === 'jarvis' ? !story.worker : Boolean(story.worker) && input.assignment === story.worker.id, 'Report from the current assignment.', 409);
      const found = pullRequestUrl(string(input.url, 'lesson PR URL', 500));
      requireThat(found && found.kind !== 'not-a-pr', "Use the lesson pull request's URL.");
      requireThat(!story.pr || pullRequestUrl(story.pr)?.key !== found.key, "The story's own pull request is not a lesson PR.", 409);
      story.retro.lessonPrs ??= [];
      requireThat(!story.retro.lessonPrs.some(item => pullRequestUrl(item.url)?.key === found.key), 'That lesson PR is already recorded.', 409);
      story.retro.lessonPrs.push({
        url: found.canonical,
        worktree: input.worktree === undefined ? story.worktree : string(input.worktree, 'worktree', 1000),
        branch: input.branch === undefined ? story.branch : string(input.branch, 'branch', 200),
        at: now,
      });
      return 'Lesson PR recorded · ' + found.canonical;
    }
    case 'diagram-start':
      requireThat(['publishing', 'ci', 'merge'].includes(story.phase), 'Start diagram work from publishing, CI or merge, after the review and the comparison.', 409);
      story.diagram = { returnPhase: story.phase, startedAt: now, detail: string(input.detail, 'diagram scope') };
      story.phase = 'diagram';
      return 'Rocket started architecture diagram work.';
    case 'retro-start':
      requireThat(['ci', 'merge'].includes(story.phase), 'Start the retro while the pull request is open.', 409);
      story.retro = { returnPhase: story.phase, startedAt: now, detail: string(input.detail, 'retro scope') };
      story.phase = 'retro';
      return 'Retro started.';
    case 'pr-review-start':
      requireThat(['ci', 'merge'].includes(story.phase) && story.pr, 'Start PR review while the pull request is open.', 409);
      story.prReview = { returnPhase: 'ci', startedAt: now, detail: string(input.detail, 'review feedback') };
      delete story.readyHead;
      delete story.conflictFresh;
      story.phase = 'pr-review';
      return 'Hawkeye started PR review · ' + story.prReview.detail;
    case 'return-to-build':
      requireThat(['review', 'gates', 'comparison', 'publishing', 'ci', 'merge', 'pr-review'].includes(story.phase), 'The story is in ' + story.phase + ', not review, gates, comparison, publishing, ci, merge or pr-review.' + expects(story.phase), 409);
      delete story.readyHead;
      if (['ci', 'merge'].includes(story.phase)) {
        delete story.prObservation;
        if (story.conflictFresh) story.prSeen = (story.prSeen ?? []).filter(key => !story.conflictFresh.includes(key));
      }
      if (story.phase === 'pr-review') {
        string(input.detail, 'review finding');
        requireThat(!owesReplies || input.threads !== undefined, 'A return-to-build from pr-review takes threads, one entry for each thread the pass read.', 409);
        oweReplies(story, input.threads ?? []);
        if (story.prObservation?.merge === 'conflicting') delete story.prObservation;
      }
      delete story.conflictFresh;
      if (story.phase === 'review') {
        if (reviewRoundLimit) requireRoundLeft(story, reviewRoundLimit);
        story.reviewRounds = (story.reviewRounds ?? 0) + 1;
        endReviewLimit(story);
      }
      if (story.phase === 'pr-review') markSeen(story, input.seen);
      story.phase = 'building';
      return string(input.detail, 'review finding');
    case 'return-to-testing':
      requireThat(['building', 'gates', 'mutation'].includes(story.phase), `The story is in ${story.phase}, not building, gates or mutation.${expects(story.phase)}`, 409);
      story.phase = 'testing';
      return string(input.detail, 'test finding');
    case 'replan':
      if (input.mode !== undefined) {
        requireThat(input.mode === 'strict' && ['fast', 'standard'].includes(story.mode),
          'Only Fast or Standard can upgrade to Strict.', 409);
        requireThat(!story.worker, assigned('replan'), 409);
        story.mode = 'strict';
        delete story.plan;
        for (const question of story.questions.filter(item => openQuestion(item) && item.modeChoice)) {
          question.withdrawn = { at: now, reason: 'The story moved to Strict.' };
        }
      }
      requireThat((story.phase !== 'planning' || input.mode === 'strict') && story.phase !== 'closed',
        'This phase cannot reopen planning.', 409);
      requireThat(!story.retro?.mergedAt, 'The pull request has merged; finish the retro.', 409);
      if (['ci', 'merge'].includes(story.phase) && story.conflictFresh) story.prSeen = (story.prSeen ?? []).filter(key => !story.conflictFresh.includes(key));
      story.phase = 'planning';
      if (story.prObservation?.merge === 'conflicting') delete story.prObservation;
      delete story.conflictFresh;
      delete story.blocked;
      delete story.readyHead;
      delete story.draftPlan;
      delete story.diagram;
      delete story.retro;
      delete story.prReview;
      delete story.comparisonRequested;
      delete story.diagramRequested;
      return string(input.detail, 'unresolved decision');
    case 'assign-worktree': {
      requireThat(story.phase !== 'closed', 'The story is closed.', 409);
      requireThat(!story.worker, 'Release the worker before changing its worktree.', 409);
      const branch = string(input.branch, 'branch', 200);
      requireThat(!story.pr || branch === story.branch, 'Keep the existing PR branch when reassigning its worktree.', 409);
      story.branch = branch;
      story.worktree = string(input.worktree, 'worktree', 1000);
      delete story.activity;
      return 'Worktree assigned · ' + story.worktree + ' / ' + story.branch;
    }
    case 'blocked':
      requireThat(story.phase !== 'closed', 'The story is closed.', 409);
      story.blocked = string(input.detail, 'blocker');
      delete story.activity;
      return story.blocked;
    case 'resume':
      requireThat(story.blocked, 'The story is not blocked.', 409);
      delete story.blocked;
      return string(input.detail, 'resolution');
    case 'comparison-choice':
      samePhase(story, 'comparison-choice');
      requireThat(typeof input.run === 'boolean', 'Choose whether to run before-and-after.');
      story.comparisonRequested = input.run;
      story.phase = input.run ? 'comparison' : 'publishing';
      return input.run ? 'Before-and-after requested.' : 'Before-and-after declined.';
    case 'pr-opened':
      samePhase(story, 'publishing');
      requireThat(!story.diagramRequested || story.diagram?.completedAt,
        'The approved plan asks for an architecture diagram: ' + story.diagramRequested + '. Record diagram-start with that scope; Rocket draws it before pr-opened.', 409);
      {
        const url = string(input.url, 'pull request URL', 500);
        const parsed = URL.parse(url);
        requireThat(parsed?.protocol === 'https:' && parsed.pathname.length > 1 && !parsed.username && !parsed.password,
          'Use a complete HTTPS pull request URL.');
        const found = pullRequestUrl(parsed.href);
        requireThat(found?.kind !== 'not-a-pr', "Use the pull request's URL.");
        requireThat(!story.pr || (found ? pullRequestUrl(story.pr)?.key === found.key : story.pr === parsed.href),
          'Continue on the existing pull request.', 409);
        if (input.requiredPipelines !== undefined) {
          requireThat(found?.kind === 'azure-devops', 'Required pipelines are checked only on Azure DevOps pull requests.');
          story.requiredPipelines = requiredPipelinesOf(input.requiredPipelines);
        }
        story.pr ??= found?.canonical ?? parsed.href;
        story.phase = 'ci';
        return found ? story.pr : story.pr + '. Hawkeye does not watch ' + parsed.host + '; record pr-ready without a head once its checks pass.';
      }
    case 'pr-ready':
      samePhase(story, 'ci');
      requireReviewAnswers(story);
      const required = story.requiredPipelines?.length ? story.requiredPipelines : undefined;
      if (input.head !== undefined || story.prObservation || required) {
        requireThat(validHead(input.head), 'Supply the head this readiness decision covers.');
        requireThat(story.prObservation, 'Hawkeye has not observed this pull request yet.', 409);
        requireThat(input.head === story.prObservation.head, 'Readiness evidence does not cover the observed head.', 409);
        const status = story.prObservation.status;
        requireThat(status === 'passed' || (required && status === 'no-checks'), labels[status] + ' on the observed head.', 409);
        for (const name of required ?? []) {
          const newest = (story.pipelineRuns ?? []).findLast(item => item.name === name && item.head === input.head);
          requireThat(newest, 'No run of ' + name + ' on the observed head.', 409);
          requireThat(newest.result !== 'failed', 'CI failed: ' + name + ' on the observed head.', 409);
          requireThat(newest.result !== 'running', name + ' is still running on the observed head.', 409);
        }
        requireThat(story.prObservation.merge !== 'conflicting', 'Merge conflict with main on the observed head.', 409);
        const review = story.prObservation?.review;
        requireThat(!incompleteReview(review), 'The observed review has unread threads or opinions.', 409);
        requireThat(!review?.changesRequested.length, 'Changes are requested on the observed head by ' + review?.changesRequested.join(', ') + '.', 409);
        requireThat(!review?.unresolved || story.prOwed?.length, review?.unresolved + ' unresolved review ' + (review?.unresolved === 1 ? 'thread remains' : 'threads remain') + ' on the observed head.', 409);
        story.readyHead = input.head;
      }
      requireThat(!story.prOwed?.length, 'A missing reply blocks readiness. Sent back for a fix and not answered: ' + story.prOwed?.map(item =>
        (item.path ? item.path + (item.line ? ':' + item.line : '') : 'conversation') + ' by ' + item.author + ' (' + item.thread + ')').join(', ') + '.', 409);
      delete story.conflictFresh;
      story.phase = 'merge';
      return string(input.detail, 'current-head check and review evidence');
    case 'pr-recheck':
      samePhase(story, 'merge');
      delete story.readyHead;
      story.phase = 'ci';
      return string(input.detail, 'new head or check regression');
    case 'merged':
      requireThat(story.pr && story.phase !== 'closed', 'There is no open PR to reconcile in this phase.', 409);
      requireThat(story.phase !== 'lessons', 'The merge is already recorded.', 409);
      if (followable(story.pr)) story.mergedChecks ??= { mergedAt: now, read: false, checks: [] };
      const followed = runningChecks(story.mergedChecks);
      const left = followed ? ' ' + followed + '.' : '';
      if (story.phase === 'retro') {
        requireThat(!story.retro.mergedAt, 'The merge is already recorded.', 409);
        story.retro.mergedAt = now;
        const given = string(input.detail, 'merge evidence');
        story.retro.mergeDetail = given + withdrawQuestions(story, now, question => pullRequestQuestion(question.id)) + left;
        delete story.blocked;
        return story.retro.mergeDetail;
      }
      const given = string(input.detail, 'merge evidence');
      const detail = given + withdrawQuestions(story, now, () => true) + left;
      if (story.retro?.completedAt) {
        story.retro.mergedAt = now;
        story.phase = 'closed';
      } else {
        story.retro = { startedAt: now, detail: given, mergedAt: now, mergeDetail: detail };
        story.phase = 'retro';
      }
      delete story.blocked;
      return detail;
    default:
      throw new InputError('Unknown event type.');
  }
}

export function openStore(path, { reviewRoundLimit, startsInScout, owesReplies = () => true } = {}) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, story TEXT NOT NULL,
      request TEXT NOT NULL, event TEXT NOT NULL, pending INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wake_delivery (
      seq INTEGER PRIMARY KEY REFERENCES events(seq) ON DELETE CASCADE,
      attempts INTEGER NOT NULL, state TEXT NOT NULL, retry_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_story ON events(story, seq DESC);
    CREATE INDEX IF NOT EXISTS events_pending ON events(seq) WHERE pending = 1;
  `);
  const find = db.prepare('SELECT state FROM stories WHERE id = ?');
  const save = db.prepare('INSERT INTO stories VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state');
  const receipt = db.prepare('SELECT seq, request FROM events WHERE key = ?');
  const insert = db.prepare('INSERT INTO events (key, story, request, event, pending) VALUES (?, ?, ?, ?, ?)');
  const recent = db.prepare('SELECT seq, event FROM events WHERE story = ? ORDER BY seq DESC LIMIT ?');
  const history = db.prepare('SELECT seq, event FROM events WHERE story = ? ORDER BY seq DESC');
  const firstEvent = db.prepare('SELECT event FROM events WHERE story = ? ORDER BY seq LIMIT 1');
  const all = db.prepare('SELECT state FROM stories ORDER BY id');
  const pending = db.prepare('SELECT seq, story, event FROM events WHERE pending = 1 ORDER BY seq');
  const storyPending = db.prepare('SELECT seq, story, event FROM events WHERE pending = 1 AND story = ? ORDER BY seq');
  const pendingDecision = db.prepare(`SELECT seq, event FROM events
    WHERE pending = 1 AND story = ? AND json_extract(event, '$.phase') = ?
    AND json_extract(event, '$.type') IN ('answer', 'approve', 'plan-feedback', 'comparison-choice')
    AND COALESCE(json_extract(event, '$.question'), '') NOT LIKE 'action-jarvis-%'
    AND seq > COALESCE((SELECT MAX(seq) FROM events
      WHERE story = ? AND json_extract(event, '$.phase') != ?), 0)
    ORDER BY seq DESC LIMIT 1`);
  const plans = db.prepare("SELECT seq, json_extract(request, '$.detail') AS text FROM events WHERE story = ? AND json_extract(event, '$.type') = 'plan' ORDER BY seq");
  const latestPlan = db.prepare("SELECT seq FROM events WHERE story = ? AND json_extract(event, '$.type') = 'plan' ORDER BY seq DESC LIMIT 1");
  const acknowledge = db.prepare('UPDATE events SET pending = 0 WHERE seq = ? AND pending = 1');
  const delivery = db.prepare('SELECT attempts, state, retry_at AS retryAt FROM wake_delivery WHERE seq = ?');
  const reserve = db.prepare(`INSERT INTO wake_delivery (seq, attempts, state, retry_at)
    SELECT seq, 1, 'sending', ? FROM events WHERE seq = ? AND pending = 1
    ON CONFLICT(seq) DO UPDATE SET attempts = attempts + 1, state = 'sending', retry_at = excluded.retry_at
    WHERE state != 'sent' AND (retry_at <= ? OR (state IN ('failed', 'queued') AND ?))
    RETURNING attempts`);
  const queue = db.prepare(`INSERT OR IGNORE INTO wake_delivery (seq, attempts, state, retry_at)
    SELECT seq, 0, 'queued', ? FROM events WHERE seq = ? AND pending = 1`);
  const complete = db.prepare("UPDATE wake_delivery SET state = ?, retry_at = ? WHERE seq = ? AND attempts = ? AND state = 'sending'");
  const approval = db.prepare("SELECT 1 FROM events WHERE story = ? AND json_extract(event, '$.type') = 'approve' LIMIT 1");
  const purgeHistory = db.prepare('DELETE FROM events WHERE story = ? AND seq != ?');
  const wakeRecords = rows => rows.map(({ seq, story, event }) => ({ seq, story, ...JSON.parse(event) }));

  function read(operation) {
    db.exec('BEGIN');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function withHistory(story, limit) {
    const events = recent.all(story.id, limit).map(({ seq, event }) => ({ seq, ...JSON.parse(event) }));
    const decision = pendingDecision.get(story.id, story.phase, story.id, story.phase);
    const first = story.createdAt ? null : firstEvent.get(story.id);
    const createdAt = story.createdAt ?? (first ? JSON.parse(first.event).at : story.updatedAt);
    if (story.phase === 'approval') story.planSeq = latestPlan.get(story.id)?.seq;
    return { ...story, createdAt, events, pendingDecision: decision ? { seq: decision.seq, at: JSON.parse(decision.event).at, question: JSON.parse(decision.event).question } : null };
  }

  return {
    close: () => db.close(),
    snapshot(harness) {
      const selected = harness === undefined ? undefined : harnessKey(string(harness, 'harness', 100));
      return read(() => all.all().map(({ state }) => JSON.parse(state))
        .filter(story => !story.deleted && (selected === undefined || harnessKey(story.harness) === selected))
        .map(story => withHistory(story, 40)));
    },
    pending: () => wakeRecords(pending.all()),
    delivery: seq => delivery.get(seq),
    queueWake(seq, retryAt) {
      queue.run(retryAt, seq);
    },
    reserveWake(seq, now, manual = false) {
      return reserve.get(now + 60000, seq, now, Number(manual))?.attempts;
    },
    finishWake(seq, attempt, retryAt) {
      complete.run(retryAt === undefined ? 'sent' : 'failed', retryAt ?? 0, seq, attempt);
    },
    hasWorker(id) {
      const row = find.get(id);
      return Boolean(row && JSON.parse(row.state).worker);
    },
    history(id) {
      identifier(id, 'story ID');
      const row = find.get(id);
      requireThat(row && !JSON.parse(row.state).deleted, 'Story does not exist.', 404);
      return history.all(id).map(({ seq, event }) => ({ seq, ...JSON.parse(event) }));
    },
    planVersions(id) {
      identifier(id, 'story ID');
      const row = find.get(id);
      requireThat(row && !JSON.parse(row.state).deleted, 'Story does not exist.', 404);
      return plans.all(id).map(({ seq, text }) => ({ seq, text: String(text ?? '').trim() }));
    },
    artifact(id, artifactId) {
      identifier(id, 'story ID');
      identifier(artifactId, 'evidence ID');
      const row = find.get(id);
      const story = row && JSON.parse(row.state);
      requireThat(story && !story.deleted, 'Story does not exist.', 404);
      const artifact = story.artifacts?.find(item => item.id === artifactId);
      requireThat(artifact, 'Evidence does not exist.', 404);
      return artifact;
    },
    pendingFor(id) {
      identifier(id, 'story ID');
      const row = find.get(id);
      requireThat(row && !JSON.parse(row.state).deleted, 'Story does not exist.', 404);
      return wakeRecords(storyPending.all(id));
    },
    watchTargets() {
      return all.all().map(({ state }) => JSON.parse(state)).filter(story =>
        !story.cleanup && ((story.pr && followsChecks(story.mergedChecks)) || (story.phase !== 'closed' && (story.pr || story.phase === 'lessons'))));
    },
    handover(id) {
      identifier(id, 'story ID');
      return read(() => {
        const row = find.get(id);
        requireThat(row, 'Story does not exist.', 404);
        const story = JSON.parse(row.state);
        requireThat(!story.deleted, 'Story does not exist.', 404);
        if (!story.approved && approval.get(id)) story.approved = true;
        return { story: withHistory(story, 10), pending: wakeRecords(storyPending.all(id)) };
      });
    },
    ack(seq) {
      requireThat(Number.isSafeInteger(seq) && seq > 0, 'Invalid wake ID.');
      return { acknowledged: acknowledge.run(seq).changes === 1 };
    },
    record(input) {
      requireThat(input && typeof input === 'object' && !Array.isArray(input), 'Send an event object.');
      const id = identifier(input.story, 'story ID');
      const key = identifier(input.key, 'event key');
      const serialized = JSON.stringify(input);
      requireThat(Buffer.byteLength(serialized) <= MAX_EVENT_BYTES, 'Event exceeds 32 KiB.');
      const request = input.type === 'complete-cleanup'
        ? createHash('sha256').update(serialized).digest('hex')
        : serialized;
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = receipt.get(key);
        if (previous) {
          requireThat(previous.request === request, 'Event key already belongs to a different request.', 409);
          db.exec('COMMIT');
          return { seq: previous.seq, replayed: true };
        }
        const current = find.get(id);
        const now = new Date().toISOString();
        let story;
        let detail;
        let worker;
        let feedback = false;
        let conflict = false;
        let lessonWake;
        let releasedEnd;
        let note;
        let extra;
        requireThat(input.by === undefined || input.by === 'jarvis', 'by can only be jarvis.');
        let wake = wakes.has(input.type) && !input.by;
        if (input.type === 'create') {
          requireThat(!current, 'Story already exists.', 409);
          checkFields(input);
          if (input.mode !== undefined) workflow(input.mode, InputError);
          const title = string(input.title, 'title', 200);
          story = {
            id, title, ...(input.mode === undefined ? {} : { mode: input.mode }), brief: string(input.detail, 'initial brief', 16000),
            branch: string(input.branch, 'branch', 200), worktree: string(input.worktree, 'worktree', 1000),
            harness: string(input.harness, 'harness', 100),
            ...(input.repo === undefined ? {} : { repo: string(input.repo, 'repository', 2048) }),
            ...(startsInScout?.(id) ? { phase: 'scout' } : { phase: 'planning', startPhase: 'planning' }), revision: 0, questions: [], files: [], createdAt: now
          };
          detail = title;
        } else {
          requireThat(current, 'Story does not exist.', 404);
          story = JSON.parse(current.state);
          requireThat(!story.deleted, 'Story does not exist.', 404);
          requireThat(input.revision === story.revision, 'Story changed. Read the latest state and retry.', 409);
          requireThat(input.type === 'select-harness' || input.harness === undefined || input.harness === story.harness,
            'Use the harness selected for this story.', 409);
          note = checkFields(input);
          if ((input.mode !== undefined || input.modeChoice !== undefined) && !story.approved && approval.get(id)) story.approved = true;
          extra = stageData(story, input, owesReplies(input));
          checkEvidence(story.mode, story.phase, input, InputError);
          const from = story.phase;
          worker = story.worker;
          if (input.type === 'turn-ended' && story.releasedWorker?.id === input.assignment) releasedEnd = story.releasedWorker;
          requireThat(!story.cleanup || jarvisNotice(input) || ['release-worker', 'cleanup-blocked', 'complete-cleanup', 'turn-started', 'turn-ended', 'worker-session', ...jarvisTurnEvents].includes(input.type) ||
            (input.type === 'answer' && String(input.question).startsWith('action-jarvis-')),
            'Story is awaiting cleanup.', 409);
          if (input.type === 'request-cleanup') {
            story.cleanup = { requestedAt: now };
            delete story.activity;
            detail = 'Story cleanup requested.';
          } else if (input.type === 'cleanup-blocked') {
            requireThat(story.cleanup, 'Cleanup was not requested.', 409);
            detail = string(input.detail, 'cleanup blocker');
            story.cleanup.blocked = detail;
          } else if (input.type === 'complete-cleanup') {
            requireThat(story.cleanup && !worker, 'Request cleanup and release the worker before completing it.', 409);
            string(input.detail, 'verified cleanup evidence');
            const result = insert.run(key, id, request, '{}', 0);
            purgeHistory.run(id, result.lastInsertRowid);
            save.run(id, JSON.stringify({ id, deleted: true }));
            db.exec('COMMIT');
            return { seq: result.lastInsertRowid, deleted: true };
          } else if (input.type === 'pr-observed') {
            const observed = observePr(story, input, now);
            if (!observed) {
              db.exec('COMMIT');
              return { unchanged: true };
            }
            ({ detail, wake, feedback, conflict } = observed);
            lessonWake = observed.url ? observed : undefined;
          } else if (input.type === 'merged-checks') {
            detail = observeMerged(story, input, now);
            if (!detail) {
              db.exec('COMMIT');
              return { unchanged: true };
            }
          } else if (input.type === 'checks-seen') {
            detail = seeChecks(story);
          } else {
            if (story.cleanup && input.type === 'release-worker') {
              requireThat(worker && worker.id === input.assignment, 'Current assignment does not match.', 409);
              detail = string(input.detail, 'release evidence');
              keepTurn(story, input);
              delete story.worker;
            } else {
              detail = apply(story, input, now, reviewRoundLimit, owesReplies(input));
              if (input.type === 'turn-ended') wake = (releasedEnd ? Boolean(input.signal) || (Number.isSafeInteger(input.code) && input.code !== 0) : input.wake === true) && !input.by;
            }
          }
          if (from !== story.phase) {
            requireThat(!worker, assigned(input.type), 409);
            if (from === 'comparison' && story.comparisonDecision) {
              const question = story.questions.find(item => item.id === story.comparisonDecision.question);
              if (openQuestion(question)) question.withdrawn = { at: now, reason: 'The comparison ended.' };
              delete story.comparisonDecision;
            }
            delete story.activity;
          }
        }
        story.revision += 1;
        story.updatedAt = now;
        if (note) detail += ' · ' + note;
        const event = { at: now, type: input.type, phase: story.phase, revision: story.revision, detail };
        if (input.type === 'pr-observed') {
          event.observation = lessonWake ? lessonWake.observation : story.prObservation;
          if (lessonWake) event.url = lessonWake.url;
        }
        if (feedback) event.feedback = true;
        if (conflict) event.conflict = true;
        if (releasedEnd) event.worker = releasedEnd;
        else if (!backgroundEvents.has(input.type) && (story.worker || worker)) event.worker = story.worker ?? worker;
        if (input.type === 'pr-ready' && story.readyHead) event.head = story.readyHead;
        if (input.mode) event.mode = input.mode;
        if (input.reviewMethod) event.reviewMethod = input.reviewMethod;
        if (input.command) event.command = input.command;
        if (input.type === 'answer') event.question = input.question;
        if (input.by) event.by = input.by;
        if (input.file) event.file = input.file;
        Object.assign(event, extra);
        save.run(id, JSON.stringify(story));
        const result = insert.run(key, id, request, JSON.stringify(event), Number(wake));
        db.exec('COMMIT');
        return { seq: result.lastInsertRowid, revision: story.revision, ...(input.type === 'pr-observed' ? { wake, ...(feedback ? { feedback: true } : {}), ...(conflict ? { conflict: true } : {}) } : {}) };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
