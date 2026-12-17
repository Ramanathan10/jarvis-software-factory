import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const flat = file => read(file).replace(/\s+/g, ' ');

const pr = 'skills/pull-request/SKILL.md';
const sdlc = 'skills/ai-sdlc/SKILL.md';
const runbook = 'skills/jarvis/RUNBOOK.md';
const background = 'skills/jarvis/BACKGROUND.md';
const jarvis = 'skills/jarvis/SKILL.md';
const console_ = 'mission-console/README.md';
const e2e = 'e2e/README.md';

const section = (text, from, to) => {
  const start = text.indexOf(from);
  assert.ok(start >= 0, 'missing ' + from);
  const end = to ? text.indexOf(to, start + from.length) : -1;
  return end < 0 ? text.slice(start) : text.slice(start, end);
};

test('PR review has a lesson PR paragraph with lpr- ids and the retro worker', () => {
  const review = flat(pr);
  assert.match(review, /or a retro worker for a lesson PR comment/, 'the opening line names the retro worker');
  assert.match(review, /`lpr-<lesson PR number>-<pass>-<n>`/);
  assert.match(review, /retro worker/);
});

test('PR review reads the lesson PR\'s own posted list in place of prPosted', () => {
  const lesson = flat(pr).slice(flat(pr).indexOf('lesson PR'));
  assert.match(lesson, /`posted` list/);
  assert.match(lesson, /not `prPosted`/);
});

test('PR review re-reads feedback, checks and merge state on every open lesson PR before release', () => {
  assert.match(flat(pr), /feedback, checks and merge state of every open lesson PR/);
});

test('PR review releases with release-worker and no handoff, never with an lpr- question open', () => {
  const text = flat(pr);
  assert.match(text, /no `seen`, `return-to-build` or `handoff`/);
  assert.match(text, /[Nn]ever release with an `lpr-` question open/);
});

test('PR review sends an answer that asks for more than a small fix to a follow-up story', () => {
  const text = flat(pr);
  const paragraph = text.slice(text.indexOf('**A lesson PR.**'));
  assert.equal(paragraph.split('becomes a follow-up story').length - 1, 2, 'the lesson PR paragraph says twice that the answer becomes a follow-up story');
  assert.match(text, /names the follow-up story in its `release-worker`/);
});

test('PR review fixes a failed check or conflict on a lesson PR without a question', () => {
  assert.match(flat(pr), /failed check or conflict on a lesson PR is fixed without a question/);
});

test('ai-sdlc Retro sends a lesson PR comment to PR review and titles each lesson PR', () => {
  const text = flat(sdlc);
  assert.match(text, /Title each lesson PR `Retro: <three or four words on what the story is> - #<story PR number>`/);
  assert.match(text, /`Retro: First run reaches setup - #229`/);
  assert.match(text, /lesson PR paragraph/, 'a comment goes to PR review\'s lesson PR paragraph');
});

for (const file of [runbook, background]) {
  test(file + ' lets the story wait with no worker only until a lesson PR needs one', () => {
    const text = flat(file);
    assert.ok(!text.includes('waits with no worker and no owner question'), 'the old sentence stays');
    assert.match(text, /until a lesson PR needs one/);
    assert.match(text, /retro worker/);
  });

  test(file + ' says a lesson PR comment reaches the owner as lpr- questions', () => {
    const text = flat(file);
    assert.match(text, /`lpr-` questions?/);
    assert.match(text, /pull-request skill's lesson PR paragraph/);
  });

  test(file + ' acks a lesson PR comment, failed check or conflict while a lesson worker is assigned only with its turn ended and an lpr- question open', () => {
    const text = flat(file);
    assert.match(text, /still assigned, its turn has ended and one of its `lpr-` questions is open/);
  });

  test(file + ' withdraws lpr- questions when the lesson PR merges or closes and releases only when none stays open', () => {
    const text = flat(file);
    assert.match(text, /`withdraw-question` for each/);
    assert.match(text, /no `lpr-` question stays open/);
  });

  test(file + ' releases the lesson worker only when no lpr- question stays open and its turn has ended, leaving a merge or closure unacked until then', () => {
    assert.ok(flat(file).includes('Release the lesson worker only when no `lpr-` question stays open and its turn has ended; otherwise it stays assigned for the remaining answers, and while its turn runs leave the merge or closure unacked until it ends.'));
  });

  test(file + ' withdraws each open lpr- question about a merged or closed lesson PR and matches it by the PR in its prompt, repository and number', () => {
    const text = flat(file);
    assert.ok(text.includes('When a lesson PR merges or closes while an `lpr-` question about it is open, record `withdraw-question` for each such question'));
    assert.ok(text.includes("Match a question by the lesson PR its prompt names (that PR's repository and number), not by the number in its id, because lesson PRs can live in different repositories and share a number."));
  });

  test(file + ' restaffs one new retro worker only for a lesson PR still open, none for one merged or closed', () => {
    assert.ok(flat(file).includes('staff one new retro worker if any such lesson PR is still open (one covers them all: assign-worker is refused while a worker is assigned, and its re-read reads every open lesson PR), and none for one that has merged or closed, because no re-read follows your release.'));
  });

  test(file + ' reports a follow-up story when it checks the release', () => {
    assert.match(flat(file), /follow-up story/);
  });
}

for (const file of [runbook, background]) {
  test(file + ' scopes the early ack to a comment, failed check or conflict and starts no one', () => {
    assert.match(flat(file), /ack a lesson PR comment, failed check or conflict, starting no one, only when that worker is still assigned/);
  });

  test(file + ' acks observations recorded before the lesson worker last turn started and staffs a new worker only for later ones', () => {
    assert.match(flat(file), /When you check its release, ack each such observation recorded before its last turn started, since its re-read covered them, and staff a new retro worker only for one recorded after\./);
  });

  test(file + ' sends a merge or closure to the withdraw rule, not the ack', () => {
    assert.match(flat(file), /A merge or closure is not acked this way: it follows the withdraw rule below\./);
  });
}

test('background Jarvis asks followup-<lesson PR number>-<n> with Seen and Talk it over, and acks either answer', () => {
  const text = flat(background);
  assert.match(text, /with id `followup-<lesson PR number>-<n>`, n the next among the `followup-<number>-` questions already on the story, and the options Seen \(recommended\) and Talk it over in chat/);
  assert.match(text, /An answer to a `followup-` question, either option, is acked and you continue the `lessons` rule/);
});

test('background step 5 lets a followup- answer and a lesson PR observation be acked with its own sentence', () => {
  const step = section(read(background), '5. `ack` each news event', '\n6. End the turn').replace(/\s+/g, ' ');
  assert.match(step, /or answered a `followup-` question under the `lessons` rule above/);
  assert.match(step, /Ack a lesson PR comment, failed check or conflict under that rule even with a lesson worker assigned; the "never ack" limit does not apply to it\./);
  assert.ok(!step.includes('or, with a lesson worker assigned, acked a lesson PR observation'), 'the old clause stays');
});

test('PR review records posted with the lesson PR url in steps 6 and 8', () => {
  assert.match(flat(pr), /Steps 6 and 8 record `posted` with the lesson PR's `url`\./);
});

test('ADR 0049 names the followup- question id with its counter', () => {
  const name = readdirSync(new URL('../docs/adr/', import.meta.url)).find(file => file.startsWith('0049-'));
  assert.ok(name, 'no docs/adr/0049-*.md');
  assert.match(read('docs/adr/' + name), /`followup-<lesson PR number>-<n>`/);
  assert.match(read('docs/adr/' + name).replace(/\s+/g, ' '), /the next among the `followup-<number>-` questions/);
});

const adr = () => {
  const name = readdirSync(new URL('../docs/adr/', import.meta.url)).find(file => file.startsWith('0049-'));
  assert.ok(name, 'no docs/adr/0049-*.md');
  return read('docs/adr/' + name).replace(/\s+/g, ' ');
};

test('ADR 0049 has Jarvis staff one new retro worker for lesson PR news it acked early only on a lesson PR still open', () => {
  assert.ok(adr().includes('staffs one new retro worker when a lesson PR comment, failed check or conflict it acked early while the worker waited (recorded after its last turn started) is on a lesson PR still open; one worker covers them all, because assign-worker is refused while a worker is assigned and its re-read reads every open lesson PR.'));
});

test('ADR 0049 releases only when no lpr- question stays open and the turn has ended', () => {
  assert.ok(adr().includes('only when no `lpr-` question stays open and its turn has ended (otherwise it leaves the merge or closure unacked until the turn ends)'));
});

test('ADR 0049 matches a withdrawal on the lesson PR in the prompt, not the id', () => {
  const text = adr();
  assert.ok(text.includes("each question's prompt names its lesson PR (repository and number) and a withdrawal matches on that, not on the id"));
  assert.ok(text.includes('with `lpr-` questions about it open'));
});

test('followup- questions and their answers are Jarvis\'s, left alone by the retro worker', () => {
  assert.ok(flat(pr).includes("A `followup-` question and its answer are Jarvis's: leave them, ack nothing for them and do not wait on them to release, because the answer goes to whichever worker is assigned and it does not know what `followup-` is."));
  assert.ok(flat(background).includes('A `followup-` question and its answer are yours alone: the lesson worker leaves them, acks nothing for them and does not wait on them to release.'));
  assert.ok(flat(sdlc).includes("every question is answered or withdrawn, other than the questions Jarvis asked in `lessons` (its `followup-` questions and its close-or-keep-waiting question for a lesson PR closed unmerged, which you leave)"));
});

test('Jarvis\'s close-or-keep-waiting question for a lesson PR closed unmerged is left alone by the retro worker', () => {
  assert.ok(flat(pr).includes("Jarvis's close-or-keep-waiting question for a lesson PR closed unmerged is Jarvis's too, for the same reason: leave it, ack nothing for it and do not wait on it to release."));
  assert.ok(flat(background).includes('So is your close-or-keep-waiting question for a lesson PR closed unmerged, and its answer: the lesson worker leaves it, acks nothing for it and does not wait on it to release.'));
  assert.ok(flat(runbook).includes('record a `question` to close the story or keep waiting; it is yours, so a lesson worker leaves it, acks nothing for it and does not wait on it to release.'));
  assert.ok(adr().includes("Every question Jarvis asked in `lessons`, those `followup-` questions and its close-or-keep-waiting question for a lesson PR closed unmerged, is Jarvis's: the lesson worker leaves it, acks nothing for it and does not wait on it to release."));
});

test('PR review names the lesson PR in each lpr- prompt as repository and number for withdrawal matching', () => {
  assert.ok(flat(pr).includes('and names the PR in each prompt, as its repository and number, because Jarvis matches a withdrawal on that and lesson PRs in different repositories can share a number.'));
});

test('background Jarvis records a console question for a follow-up story', () => {
  const text = flat(background);
  assert.match(text, /Seen \(recommended\)/);
  assert.match(text, /Talk it over in chat/);
});

test('chat Jarvis tells the owner about a follow-up story', () => {
  assert.match(flat(runbook), /follow-up story[^.]*tell the owner|tells the owner[^.]*follow-up story/);
});

test('the Jarvis skill says a lesson PR comment reaches the owner as lpr- questions', () => {
  const text = flat(jarvis);
  assert.match(text, /until a lesson PR needs one/);
  assert.match(text, /`lpr-` questions through a retro worker/);
});

test('the console README says the retro worker asks one lpr- question per finding and the closing handoff waits for none open', () => {
  const text = flat(console_);
  assert.match(text, /`lpr-<lesson PR number>-<pass>-<n>` question per finding/);
  assert.match(text, /waits until none is open/);
});

test('the e2e README lists the lesson PR comment scenario', () => {
  const text = read(e2e);
  const row = text.split('\n').find(line => line.startsWith('| `lesson-pr-comment-asks-owner`'));
  assert.ok(row, 'no row for lesson-pr-comment-asks-owner');
  assert.match(row, /lpr-2-1-1/);
});

test('no shipped doc keeps the old lesson PR wording', () => {
  for (const file of [sdlc, pr, jarvis, runbook, background, console_]) {
    const text = flat(file);
    assert.ok(!text.includes('waits with no worker and no owner question'), file + ' keeps "waits with no worker and no owner question"');
    assert.ok(!text.includes('answers or fixes the PR'), file + ' keeps "answers or fixes the PR"');
  }
});

test('the ADR for the change exists and amends ADR 0038', () => {
  const name = readdirSync(new URL('../docs/adr/', import.meta.url)).find(file => file.startsWith('0049-'));
  assert.ok(name, 'no docs/adr/0049-*.md');
  assert.match(read('docs/adr/' + name), /lpr-/);
  assert.match(read('docs/adr/0038-a-merged-retro-waits-in-lessons-for-its-lesson-prs.md'), /amended by ADR 0049/);
});
