import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("ai-sdlc phase 1 asks for a rendered layout test when a page gains an element", () => {
  says("../ai-sdlc/SKILL.md", "When the change adds an element to a page, including one that shows only some of the time, such as a notice, the test level includes a test of the rendered page that measures the layout with the element showing, alone and with each element that can show beside it; a test of text, visibility or markup order passes on a broken layout.");
});

test("ai-sdlc phase 1 asks for a test where a rule's field and its paired field disagree, each way round", () => {
  says("../ai-sdlc/SKILL.md", "When a criterion says a rule reads one field, and a convention pairs another field with it, such as an id prefix with a prompt prefix, the tests include a case where the two disagree, each way round: fixtures that always pair them pass a fix that reads the wrong field.");
});

test("ai-sdlc scout probes the behaviour a plan decision rests on and marks what it cannot check Unverified", () => {
  says("../ai-sdlc/SKILL.md", "When the story corrects a stated fact or rule, grep every file that restates it and list each copy, with its line, in the context pack. When a plan decision rests on how a library, framework, tool, or external service or API behaves, check it with a small probe, a throwaway script outside the repository, and give the result in the context pack beside the claim it settles. List a claim left unchecked, including one about something the scout cannot reach, under Risks, marked Unverified, with its source.");
});

test("ai-sdlc phase 1 asks for every not-set form of an absent value, each with an expected result", () => {
  says("../ai-sdlc/SKILL.md", "fixtures that always pair them pass a fix that reads the wrong field. When a criterion depends on a value being absent, list every form it takes when not set, such as a missing field, null, empty, or a default such as an all-zero GUID or 0, and give each an expected result.");
});

test("ai-sdlc and the runbook have the context pack registered as a document artifact", () => {
  assert.match(flat("../ai-sdlc/SKILL.md"), /under the Command Center,? the (context )?pack is written to a file and registered[^.]*/i);
  says("../ai-sdlc/SKILL.md", "`document` artifact whose detail starts with the story ID and \"context pack\"");
  assert.match(flat("../jarvis/RUNBOOK.md"), /context pack as a `document` artifact/);
});
