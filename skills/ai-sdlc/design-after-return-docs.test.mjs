import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("ai-sdlc phase 3 has the implementer keep the spec's Design and the story's ADRs true after a return to build", () => {
  says("../ai-sdlc/SKILL.md", "After a return to build, when the fix meets the spec in a way its Design does not describe, the implementer adds that to the Design, and corrects every passage of an ADR the story adds or amends that describes the changed behavior, in the same commit; a change to an acceptance criterion still returns to phase 1.");
});
