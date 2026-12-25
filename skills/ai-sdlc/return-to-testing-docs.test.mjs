import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("ai-sdlc phase 2 has the test author update tests that assert the old contract", () => {
  says("../ai-sdlc/SKILL.md", "When the spec changes an existing contract, the test author also finds the existing tests and e2e scenarios that assert the old contract and updates them in the same commit as the new tests. They pass on unchanged code, so red alone does not show them.");
});

test("ai-sdlc phase 2 says what red means after a return to testing", () => {
  says("../ai-sdlc/SKILL.md", "After a return to testing, the corrected or new test may pass on the story's head: red is that test failing on the story's base commit, or on the mutant for a surviving mutant, and the handoff names each test changed and why.");
});

test("ai-sdlc phase 3 sends a wrong test back with return-to-testing", () => {
  says("../ai-sdlc/SKILL.md", "If a test encodes the wrong contract, or asserts a contract the spec changes, do not change it yourself: under the Command Center, release your assignment and record `return-to-testing` naming the test and why; return to phase 1 when the contract itself is unsettled.");
});

test("ai-sdlc phase 4 sends a gate failing on an invalid test to the test author", () => {
  says("../ai-sdlc/SKILL.md", "A gate that fails on an invalid test goes back to the test author with `return-to-testing`, not to build.");
});

test("Jarvis phase table row 2 defines red after a return", () => {
  says("../jarvis/SKILL.md", "`handoff` with the red command and what it demonstrated; after a return to testing, red is the corrected test failing on the story's base commit |");
});

test("Jarvis phase table row 3 names return-to-testing", () => {
  says("../jarvis/SKILL.md", "`activity` for progress and changed files; `handoff` with the green command; `return-to-testing` when a test is invalid or asserts a contract the spec changes |");
});

test("Jarvis phase table row 4 covers an invalid test", () => {
  says("../jarvis/SKILL.md", "`return-to-testing` for surviving mutants or an invalid test |");
});

test("the runbook restarts the test author for an invalid test", () => {
  says("../jarvis/RUNBOOK.md", "for a replacement, for surviving mutants or for an invalid test");
});

test("the worker kickoff template names return-to-testing", () => {
  says("../jarvis/RUNBOOK.md", "`return-to-build` for a reviewer whose verdict has findings to fix while `story.reviewRounds` is below the profile's review round limit, or at it once the owner has answered a `question` with `reviewLimit: true` since the last return (until then the reviewer asks that question instead, before releasing), or `return-to-testing` for an implementer or gates worker who finds an invalid test, since");
});

test("background Jarvis checks red against the base commit after a return", () => {
  says("../jarvis/BACKGROUND.md", "red is a valid failing test, which after a return to testing fails on the story's base commit, ");
});

test("the console README says where return-to-testing is accepted", () => {
  says("../../mission-console/README.md", "surviving mutants or an invalid test (`return-to-testing`, from building, gates or mutation)");
});

test("the console README gives the order of history", () => {
  says("../../mission-console/README.md", "`history(id)` returns the story's events newest first.");
});

test("the e2e README lists the scenario", () => {
  says("../../e2e/README.md", "| `invalid-test-returns-to-testing` | A story in building whose implementer finds an invalid test releases and records `return-to-testing`. The story reaches testing, the scripted background Jarvis staffs the next test author, and its turn starts. On unchanged code the store refuses the return. |");
});

test("the lifecycle picture description covers an invalid test", () => {
  says("../../docs/lifecycle.html", "a failed gate or review finding returns it to implement, surviving mutants or an invalid test return it to test-first, ");
});

test("the lifecycle picture labels the arrow from verify", () => {
  says("../../docs/lifecycle.html", ">MUTANTS · BAD TEST</text>");
});

test("the lifecycle picture draws the arrow from implement", () => {
  says("../../docs/lifecycle.html", "<g id=\"implement-to-test-first\">");
});

test("the lifecycle picture labels the arrow from implement", () => {
  says("../../docs/lifecycle.html", ">BAD TEST</text>");
});

test('the lifecycle verification skill lists the return-to-testing property', () => {
  assert.match(readFileSync(new URL('../../.agents/skills/verify-story-lifecycle/SKILL.md', import.meta.url), 'utf8'), /^\|.*return-to-testing.*\|.*GCON-1.*\|/m);
});

test("ai-sdlc phase 2 has the test author keep the spec's Test level true", () => {
  says("../ai-sdlc/SKILL.md", "When the corrected test no longer checks what the spec's Test level says it checks, the test author rewrites that description in the same commit; a change to an acceptance criterion still returns to phase 1.");
});
