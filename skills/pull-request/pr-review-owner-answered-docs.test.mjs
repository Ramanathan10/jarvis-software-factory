import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const text = path => { const url = new URL(path, root); return (existsSync(url) ? readFileSync(url, 'utf8') : '').replace(/\s+/g, ' '); };
const says = (path, ...phrases) => {
  const body = text(path);
  const missing = phrases.filter(phrase => !body.includes(phrase.replace(/\s+/g, ' ')));
  assert.deepEqual(missing, [], path + ' does not say it');
};
const omits = (path, ...phrases) => {
  const body = text(path);
  const present = phrases.filter(phrase => body.includes(phrase.replace(/\s+/g, ' ')));
  assert.deepEqual(present, [], path + ' still says it');
};

const PR = 'skills/pull-request/SKILL.md';
const RUNBOOK = 'skills/jarvis/RUNBOOK.md';
const BACKGROUND = 'skills/jarvis/BACKGROUND.md';
const ADR_0020 = 'docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md';
const ADR_0048 = 'docs/adr/0048-a-question-can-be-withdrawn-without-an-answer.md';

const prReview = () => {
  const body = readFileSync(new URL(PR, root), 'utf8');
  const start = body.indexOf('### PR review');
  assert.ok(start >= 0, 'no PR review section');
  const rest = body.slice(start + 3);
  const next = rest.search(/\n##+ /);
  return (next < 0 ? rest : rest.slice(0, next)).replace(/\s+/g, ' ');
};

test('PR review step 2 skips a thread the owner answered and says how to tell who the owner is', () => {
  says(PR,
    'Skip a thread the owner already answered too: one that someone other than the owner opened, whose newest comment is the owner\'s, and that you did not send back to build',
    '`gh api user --jq .login`',
    'matched with the author\'s `uniqueName` ignoring case, with the id written `<threadId>/<commentId>` as the list keeps it',
    'When the signed-in account cannot be read, take no comment as the owner\'s',
    'A thread the owner opened, a conversation comment on GitHub and a review body are still feedback',
    'Record `activity` naming each thread the owner answered, ask no question about it, and resolve it as in step 6');
});

test('PR review step 2 does not re-ask an open question, carries out answered ones and ends the turn while one stays open', () => {
  says(PR,
    'Do not ask again about a thread an open question from an earlier pass covers',
    'carry out from step 5 an answered question whose threads have no reply of yours yet',
    'then go to step 9, or end the turn while one of your `pr-` questions stays open',
    'A question Jarvis or the daemon asked (`action-`, `action-jarvis-`, the pipeline question) is not yours to wait on.',
    'Read every thread an open question from an earlier pass covers by its link, resolved or not, and withdraw the question when the owner has answered them all, as in step 6');
  omits(PR, 'When nothing is left to ask about, record `activity` saying so and go to step 9.');
});

test('PR review step 6 withdraws a question the owner settled on the PR and posts no reply in those threads', () => {
  says(PR,
    'First read the threads each question covers again',
    'record `withdraw-question` with the `detail` `Settled by the owner on the PR:`',
    'one with only some of its threads answered by the owner stays open',
    'Post no reply in a thread the owner answered');
});

test('PR review no longer records an owner answer as settled or leaves a human thread open', () => {
  says(PR, 'Skip a thread the owner already answered too');
  const section = prReview();
  assert.ok(!section.includes('record the answer as settled'), 'PR review still says record the answer as settled');
  assert.ok(!section.includes('stays open until the reviewer resolves it'), 'PR review still says it stays open until the reviewer resolves it');
});

test('the Jarvis phase table row for PR review says the worker withdraws a question the owner answered on the PR, with no backticked event', () => {
  says('skills/jarvis/SKILL.md', 'withdraws a question whose threads the owner answered on the PR');
  const row = text('skills/jarvis/SKILL.md').split('|').find(cell => cell.includes('withdraws a question whose threads the owner answered on the PR')) ?? '';
  assert.ok(row, 'no phase table cell carries the sentence');
  assert.ok(!row.includes('`withdraw-question`'), 'the phase table backticks withdraw-question');
});

test('PRWAKE-1: the Jarvis runbook says a review wake during pr-review restarts the PR review worker once its turn has ended', () => {
  says(RUNBOOK,
    'In `ci` or `merge`, release that worker, record `pr-review-start`',
    'which Jarvis records on a review wake in `ci` or `merge`, does.',
    'A review wake during `pr-review` reaches you once the PR review worker\'s turn has ended: release it and start a new one with the same kickoff, recording no `pr-review-start`, whatever the news; its step 2 skips the factory\'s own replies, asks about new feedback and withdraws each question whose threads the owner has all answered. In the GitHub Copilot app, leave the wake unacked until the worker\'s turn ends; when `notify_on_idle` reports the PR review worker idle, a `pr-observed` recorded in `pr-review` with `feedback: true` and still unacked is that wake. The app sends the wake once, so when the worker\'s turn had already ended, as when it waits on its `pr-` question, no idle report follows: look at the worker session as Quiet workers says and act now if it is idle. Ack one recorded in `pr-review` that you read after the story left `pr-review`: what the worker did not hand off as seen wakes again in `ci`.');
});

test('PRWAKE-1: background Jarvis restarts the PR review worker on a review wake without pr-review-start', () => {
  says(BACKGROUND,
    'In `ci` or `merge`, release any CI worker, record `pr-review-start` and staff Hawkeye',
    'In `pr-review`, release the PR review worker and staff Hawkeye with the PR review kickoff, recording no `pr-review-start`; ack a wake recorded in `pr-review` that you read after the story left `pr-review`, with no `pr-review-start`; this takes precedence over the `ci` or `merge` rule.');
});

test('PRWAKE-1: the Jarvis phase table row for PR review says a review wake restarts the worker, backticking no phase', () => {
  const sentence = 'A review wake during PR review restarts the PR review worker with the same kickoff once its turn has ended, with no `pr-review-start`.';
  says('skills/jarvis/SKILL.md', sentence);
  const row = text('skills/jarvis/SKILL.md').split('|').find(cell => cell.includes(sentence)) ?? '';
  assert.ok(row, 'no phase table cell carries the sentence');
  for (const word of ['`pr-review`', '`ci`', '`merge`']) assert.ok(!row.includes(word), 'the phase table backticks ' + word);
});

test('PRWAKE-1: PR review step 5 keeps its re-read and says a reply during the turn wakes Jarvis only after the turn ends', () => {
  says(PR, 'An owner reply on the PR during your turn wakes Jarvis only after the turn ends, so before you wait on a question read the threads it covers again and withdraw it as step 6 says when the owner settled them all.');
});

test('PRWAKE-1: ADR 0020 and the console README say a pr-review key in neither prSeen nor the previous observation wakes Jarvis', () => {
  says(ADR_0020,
    'during `pr-review` it wakes Jarvis once the worker\'s turn has ended, and Jarvis restarts the worker.',
    'During `pr-review` a key in neither `prSeen` nor the previous observation wakes Jarvis, held until the worker\'s turn ends, and `prSeen` is left alone: the worker\'s own reply seen before its id is recorded costs one restart that finds nothing, and feedback it never read must not be lost either.');
  says('mission-console/README.md',
    'During `pr-review` a key in neither `prSeen` nor the previous observation wakes Jarvis with `feedback: true` once the worker\'s turn has ended, and `prSeen` is left alone');
});

test('PRWAKE-1: no file still says a reply during pr-review wakes nobody', () => {
  for (const path of [RUNBOOK, BACKGROUND, 'skills/jarvis/SKILL.md', PR, ADR_0020, 'mission-console/README.md']) {
    omits(path,
      'A reply the owner posts on the PR during `pr-review` never wakes you',
      'When the owner says they answered on the PR',
      'An owner reply on the PR wakes nobody',
      'during `pr-review` it does not wake, so Jarvis restarts the worker when the owner says they answered',
      'the review part is recorded but never wakes',
      'During `pr-review` nothing in the review wakes');
  }
});

test('the runbook and background Jarvis restart the retro worker on the owner reply under an open lpr question', () => {
  for (const path of [RUNBOOK, BACKGROUND]) {
    says(path,
      'The exception is the owner\'s reply, by the account `gh` is signed in as, in a thread an open `lpr-` question covers while that worker\'s turn has ended',
      'read that thread\'s newest comment with `gh api graphql` to tell',
      'It is the one release with an `lpr-` question open.');
  }
});

test('the console README names the withdraw use and the owner-answered skip', () => {
  says('mission-console/README.md',
    'or a PR review question whose threads the owner answered on the PR',
    'skips and settles threads the owner already answered on the PR');
});

test('ADR 0020 says the owner answer in someone else\'s thread is not feedback', () => {
  says(ADR_0020, 'except the owner\'s newest comment in a thread someone else opened');
  omits(ADR_0020, 'The owner\'s own GitHub comments still count, though the factory replies with the same login.');
});

test('ADR 0048 names the PR review worker as a writer and the consequence', () => {
  says(ADR_0048,
    'the PR review worker, for a question the owner settled on the PR',
    'PR review withdraws a question whose threads the owner answered on the PR');
});

test('PR review ends the turn instead of releasing while one of its own pr- questions stays open', () => {
  assert.equal(prReview().split('While one of your `pr-` questions stays open, end the turn instead of releasing. A question Jarvis or the daemon asked (`action-`, `action-jarvis-`, the pipeline question) is not yours to wait on.').length - 1, 2);
  assert.ok(!prReview().includes('While a question stays open'));
});

test('ADR 0049 makes the owner reply under an open lpr question an exception to the early ack', () => {
  says('docs/adr/0049-a-lesson-pr-comment-asks-the-owner.md',
    'The exception (OWNANS-1) is the owner\'s reply in a thread an open `lpr-` question covers: Jarvis releases the lesson worker with that question open and staffs a new retro worker');
});

test('the kickoff rule on review feedback excepts a thread the owner already answered on the PR', () => {
  says(RUNBOOK,
    'before the owner has answered the console `question` about it. The exception is a thread the owner already answered on the PR, which the `pull-request` skill\'s PR review step 2 resolves without a question.');
});
