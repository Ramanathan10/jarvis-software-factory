import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const raw = path => readFileSync(new URL(path, root), 'utf8');
const text = path => raw(path).replace(/\s+/g, ' ');
const says = (path, ...phrases) => {
  const body = text(path);
  assert.deepEqual(phrases.filter(phrase => !body.includes(phrase)), [], path + ' does not say it');
};
const row = (path, start) => raw(path).split('\n').find(line => line.startsWith(start)) ?? '';

test('phase 1 says the planner sends the before-and-after answer as comparison on plan, and what the store does with it', () => {
  says('skills/ai-sdlc/SKILL.md',
    'The planner sends the answer as `comparison` (true or false) on the `plan` event; the store refuses a plan without it, and review hands off straight to `comparison` or `publishing`.');
});

test('both plan templates tell the planner to send the before-and-after answer on plan', () => {
  const body = text('skills/ai-sdlc/references/plan-template.md');
  assert.equal(body.split('Before and after (method, screen, environment, before reference; also sent as `comparison` true or false on the `plan` event)').length - 1, 2);
});

test('the Jarvis phase table says plan carries comparison, and that review hands off straight to the next real step', () => {
  const skill = 'skills/jarvis/SKILL.md';
  assert.ok(row(skill, '| 1. Plan').includes('`plan`, carrying `comparison` as true or false for before and after, and `diagram` with the scope when its Run decisions ask for an architecture diagram'), 'row 1');
  const before = row(skill, '| 6. Before and after');
  assert.match(before, /\| `comparison-choice`, `comparison` \|/, 'row 6 keeps both phases');
  assert.match(before, /review `handoff`[^|]*straight to[^|]*plan's choice/, 'row 6 does not say review hands off straight to the next step from the plan\'s choice');
  assert.match(before, /only a story approved before the choice moved to the plan[^|]*`comparison-choice`/, 'row 6 does not limit comparison-choice to stories approved before the choice moved to the plan');
  assert.match(row(skill, '| 8. Pull request'), /the story's pending `comparison-choice`, when it has one/, 'row 8 acknowledges the pending comparison-choice only when there is one');
});

test('background Jarvis, the runbook and the pull-request skill say the owner decision is for stories approved before the choice moved to the plan', () => {
  assert.match(text('skills/jarvis/BACKGROUND.md'), /`comparison-choice` has none, and only a story approved before the choice moved to the plan reaches it: record it with the answer the profile or approved spec gives, as the Jarvis phase table says, then staff the phase it moves to\./);
  says('skills/jarvis/RUNBOOK.md',
    'quoting the plan\'s Run decisions, `story.diagramRequested`, `story.comparisonRequested`, or the owner\'s recorded answer.');
  assert.match(text('skills/jarvis/RUNBOOK.md'), /`plan`[^.|]{0,160}`comparison`/, 'the runbook does not name comparison on plan');
  assert.match(text('skills/jarvis/RUNBOOK.md'), /`answer`, `approve`, `plan-feedback`, `comparison-choice` or `request-cleanup`/, 'the console POST list keeps comparison-choice for the legacy card');
  says('skills/pull-request/SKILL.md', 'Whoever starts the publisher first acks the pending `comparison-choice` event, when there is one, before delivering decisions');
});

test('the console reference describes comparison on plan, its clearing, and the review exit', () => {
  const readme = 'mission-console/README.md';
  const plan = row(readme, '| `plan` |');
  assert.match(plan, /`comparison`[^|]*`comparisonRequested`/, 'the plan row does not say comparison is kept as comparisonRequested');
  assert.match(plan, /true or false/, 'the plan row does not say the plan is refused without a yes or no');
  for (const type of ['plan-feedback', 'replan']) {
    const line = raw(readme).split('\n').find(each => each.startsWith('|') && each.split('|')[1].includes('`' + type + '`'));
    assert.match(line ?? '', /comparisonRequested/, 'the ' + type + ' row does not say it clears comparisonRequested');
  }
  assert.match(text(readme), /before-and-after is recorded on `plan`[^.]*review hands off[^.]*`comparison` or `publishing`[^.]*`comparison-choice`[^.]*planned before/, 'the decision paragraph does not describe the new route and the legacy phase');
  assert.ok(row(readme, '| `comparison-choice` |').includes('for a story whose plan was approved without `comparison`'), 'the comparison-choice row does not limit it to a plan approved without comparison');
  says(readme, 'review hands off to comparison or publishing from the plan’s `comparison` (a story planned without it goes through comparison-choice)');
});

test('the lifecycle model guide says forgetting the choice is its only way to comparison-choice', () => {
  says('.agents/skills/verify-story-lifecycle/SKILL.md', '`abstract` forgets it there, which makes the state a story with no recorded choice, the model\'s only way to `comparison-choice`.');
});

test('the e2e guide lists the legacy comparison-choice scenario', () => {
  says('e2e/README.md', '| `legacy-story-at-comparison-choice` |');
});
