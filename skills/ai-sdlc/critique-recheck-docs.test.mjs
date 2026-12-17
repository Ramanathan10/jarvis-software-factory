import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

test('plan critique fixes are re-checked against every acceptance criterion together', () => {
  assert.match(skill, /Resolve material objections in the plan, then re-check every acceptance criterion against the revised plan as a whole, so one fix does not break another; a red run on the base commit cannot depend on code only the story adds\. Model agreement alone does not settle a decision\./);
});

test('a claim about the code that a criterion pins is checked against the code, including critique rewording', () => {
  assert.ok(skill.includes('Model agreement alone does not settle a decision. Check each claim about the code that a criterion pins word for word against the code itself, including wording revised to answer a critique finding.'));
});

test('the planner corrects the context pack against the revised plan before recording it', () => {
  assert.ok(skill.includes("Before recording the plan, correct every context pack line the revised plan contradicts, whether a critique finding or an owner's answer changed it: the test author appends the registered context pack to the spec as it stands."));
});

test('a claim about outside behaviour the plan takes on after the scout is probed or marked Unverified in the registered context pack', () => {
  assert.ok(skill.includes('including wording revised to answer a critique finding. Probe each claim of the kind the Scout section names that the plan takes on after the scout, such as in a Grill Me round or in answer to a critique finding, and write the result, or the claim under Risks marked Unverified, into the registered context pack, as that section says. Before recording the plan, correct every context pack line the revised plan contradicts'));
  assert.equal(skill.split('library, framework, tool, or external service or API').length - 1, 1);
});

test('plan critique asks for a seeded randomized reference test when the plan reconciles two views of the same input', () => {
  assert.ok(skill.includes('When the draft plan has code reconcile two views of the same input, such as a diff and a blame of one file, the packet asks each reviewer to name, as a required test, a seeded randomized test that compares the code with a reference implementation kept as a test helper over many generated inputs, including repeated lines and trailing whitespace. A plan without one gets that finding.'));
});
