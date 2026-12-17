import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("ai-sdlc phase 2 has a test poll an asynchronous state until a deadline", () => {
  says("../ai-sdlc/SKILL.md", "A test that waits for an asynchronous state, such as a smooth scroll, a transition or a debounced update, polls the condition it asserts until a deadline. It never decides the state has finished because two samples in a row match: under load the browser stalls the scroll mid-way and resumes it later.");
});

test("ai-sdlc phase 2 runs a load-sensitive test under load before handoff", () => {
  says("../ai-sdlc/SKILL.md", "A test that passes alone but may fail under load is run with more copies at once than the machine has cores before handoff.");
});
