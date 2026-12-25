import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const text = path => readFileSync(new URL(path, root), 'utf8').replace(/\s+/g, ' ');
const says = (path, ...phrases) => {
  const body = text(path);
  assert.deepEqual(phrases.filter(phrase => !body.includes(phrase)), [], path + ' does not say it');
};
const skill = 'skills/ai-sdlc/SKILL.md';

test('the planner sends the diagram scope on plan, under always, auto and never', () => {
  says(skill,
    'When it needs one, the planner sends the scope as `diagram` on the `plan` event; the store then refuses `pr-opened` until the diagram is drawn.',
    '`always` sends it, `auto` sends it when the rule says yes, `never` leaves it out.');
});

test('Publishing takes a due diagram from the story, the spec or the profile, and updates the description after drawing', () => {
  says('skills/pull-request/SKILL.md',
    'If a diagram is due, because the story\'s `diagramRequested` is set, the committed spec\'s Run decisions ask for one, or the profile\'s `architectureDiagram` is `always`, and `story.diagram.completedAt` is not set: record `release-worker`, then `diagram-start` with that scope, and end the turn.',
    'The store refuses `pr-opened` while `diagramRequested` is set and no diagram is complete.',
    'Decide this from the story and the committed spec, even when the kickoff says whether a diagram is due.',
    'When the story returned to build, or a diagram was drawn, after the description was written, update it with `gh pr edit --body`');
});

test('phase 7 and the gates say when the diagram runs and what the store refuses', () => {
  says(skill,
    'Run only when the story\'s `diagramRequested` is set or the spec says the PR description needs one.',
    'Before-and-after and the architecture diagram run only when the spec says so, and both finish before the pull request opens; the store refuses `pr-opened` while a planned diagram is undrawn.');
});

test('the Jarvis phase table and runbook name the planned diagram', () => {
  says('skills/jarvis/SKILL.md',
    '`plan`, carrying `comparison` as true or false for before and after, and `diagram` with the scope when its Run decisions ask for an architecture diagram',
    '| 7. Architecture diagram | `publishing`, `diagram` |',
    'When `story.diagramRequested` is set, or the profile or the spec asks for one: the publisher records `diagram-start` with the scope as its first step; the store refuses `pr-opened` until Rocket\'s `handoff`');
  says('skills/jarvis/RUNBOOK.md', 'only by quoting the plan\'s Run decisions, `story.diagramRequested`, `story.comparisonRequested`, or the owner\'s recorded answer.');
});

test('the console reference describes the diagram on plan, pr-opened and replan', () => {
  const readme = 'mission-console/README.md';
  says(readme,
    'Optional `diagram` is the architecture diagram scope its Run decisions ask for; the story keeps it as `diagramRequested` until `plan-feedback`, `replan`, or a `plan` without one.',
    'Refused, naming `diagram-start`, while `diagramRequested` is set and `diagram.completedAt` is not.');
  const replan = readFileSync(new URL(readme, root), 'utf8').split('\n').find(line => line.startsWith('|') && line.split('|')[1].includes('`replan`'));
  assert.match(replan ?? '', /diagramRequested/, 'the replan row does not say it clears diagramRequested');
});

test('both plan templates tell the planner to send the scope on plan', () => {
  const body = text('skills/ai-sdlc/references/plan-template.md');
  assert.equal(body.split('architecture diagram (scope, also sent as `diagram` on the `plan` event), or none').length - 1, 2);
});

test('the e2e guide and the lifecycle skill record the new check', () => {
  says('e2e/README.md', '| `pr-opened-needs-planned-diagram` |', '"refused":');
  says('.agents/skills/verify-story-lifecycle/SKILL.md',
    '`pr-opened` is refused while a planned diagram is undrawn, and the diagram route lets it through | A PR opens without the diagram the owner chose | DIAG-2 #138: FAIL-1 merged without its diagram');
});
