import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const flat = path => read(path).replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);
const row = (path, start) => read(path).split(/\r?\n/).find(line => line.startsWith(start)) ?? '';

const laterRound = "A later round reviews the commits since the head the last round reviewed, which every round's verdict names, and checks that each listed finding is fixed; a problem those commits introduce or expose is a finding.";

test('ai-sdlc review has the reviewer ask at the limit before releasing', () => {
  says('../ai-sdlc/SKILL.md', 'so compare it with the limit before recording a verdict with findings. At the limit, ask before you release, with `reviewLimit: true` on the `question`: the store refuses another return from review until the owner answers it, and one answer allows one more return.');
});

test('ai-sdlc review keeps a later round to the commits since the last reviewed head', () => {
  says('../ai-sdlc/SKILL.md', laterRound);
});

test('ai-sdlc review leaves out commits merged in from the default branch', () => {
  says('../ai-sdlc/SKILL.md', laterRound + ' Leave out commits a merge brought in from the default branch, but review how its conflicts were resolved: `git log --first-parent --remerge-diff -p <last reviewed head>..HEAD` shows both.');
});

test('Jarvis phase table row 5 names the round-limit question and adds no backticked word', () => {
  const review = row('../jarvis/SKILL.md', '| 5. Adversarial review |');
  assert.ok(review.includes("a `question` marked as the round-limit question when the review reaches the profile's review round limit, or a plain one when it otherwise escalates to the owner"), review);
  assert.deepEqual([...new Set(review.match(/`[^`]+`/g))].sort(), ['`handoff`', '`question`', '`return-to-build`', '`review`']);
});

test('the console README describes the round-limit question', () => {
  const question = row('../../mission-console/README.md', '| `question` |');
  assert.ok(question.includes('`reviewLimit: true`'), question);
});

test('the console README says the store holds the review round limit', () => {
  says('../../mission-console/README.md', "the limit is the profile's `reviewRoundLimit`, and at it the store refuses another review return until the owner answers a `question` with `reviewLimit: true`; one answer allows one more return");
});

test('the console README names the escalation as a marked question', () => {
  says('../../mission-console/README.md', 'A review round limit escalation is a `question` with `reviewLimit: true`.');
  assert.ok(!flat('../../mission-console/README.md').includes('A review cap escalation'));
});

test('the lifecycle verification skill allows the unguarded limit field', () => {
  says('../../.agents/skills/verify-story-lifecycle/SKILL.md', 'The exception is a field read only by a check that needs a store option the model does not pass, such as the review round limit: it stays in `unguarded`, and store tests cover the check.');
});

test('ADR 0061 records the decision and has its index row', () => {
  const name = readdirSync(new URL('../../docs/adr/', import.meta.url)).find(file => file.startsWith('0061-'));
  assert.ok(name, 'no ADR 0061');
  assert.match(read('../../docs/adr/' + name), /reviewLimit/);
  says('../../docs/adr/README.md', '| [0061](' + name + ') |');
});

test('the e2e README lists the scenario', () => {
  assert.ok(row('../../e2e/README.md', '| `review-past-limit-needs-owner` |'), 'the scenario has no row');
});
