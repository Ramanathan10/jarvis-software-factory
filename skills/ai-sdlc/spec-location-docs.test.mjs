import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const skill = 'skills/ai-sdlc/SKILL.md';
const paragraphsUnder = heading => {
  const after = read(skill).split('\n' + heading + '\n')[1];
  assert.ok(after, skill + ' has "' + heading + '"');
  return after.split(/\n#{2,3} /)[0].trim().split('\n\n');
};
const rule = () => paragraphsUnder('## 2. Test-first handoff')[0];

test('section 2 opens with the whole rule for where the spec lives', () => {
  assert.equal(rule(), 'The spec lives where the preflight\'s spec location says. When the profile gives a spec location and the spec is not committed yet, commit the approved plan with the story\'s registered context pack appended as `## Context pack`, as `references/plan-template.md` says, at `<spec location>/<branch-name>.md` as the branch\'s first commit. The branch name goes in whole and nothing is added to it: spec location `docs/specs` and branch `story/abc-1-add-export` give `docs/specs/story/abc-1-add-export.md`. When the spec location is `null`, nothing is committed: the spec is the approved plan with the context pack appended, kept outside the repository with the story (under the Command Center, the approved `plan` and the `document` artifact holding the context pack, both in the story\'s handover), and publishing puts it in the pull request description, or on Azure DevOps a summary of it, as Publishing step 6 of the `pull-request` skill says.');
});

test('section 1 points to section 2 for where the spec lives', () => {
  assert.equal(paragraphsUnder('### Write and approve the spec').at(-1), 'After approval, create the story worktree and branch. The spec is the approved plan, in its template\'s shape, with the context pack appended as its last section, as `references/plan-template.md` says; the first paragraph of phase 2 says where it lives and when it is committed. Later phases read the spec as the source of truth. When a later phase returns to phase 1, update the spec before continuing. When the owner\'s answer to a later question adds work to the story, the worker that first acts on it quotes the answer as a settled decision and adds the work to the spec\'s Design or Fix and Test level before handing off.');
});

test('only the first paragraph of section 2 says what a null spec location does', () => {
  const rest = read(skill).replace(rule(), '');
  assert.doesNotMatch(read(skill), /working notes/);
  assert.deepEqual(rest.split(/\n|(?<=\.) /).filter(sentence => /spec/i.test(sentence) && sentence.includes('`null`')), []);
});

test('setup and the profile schema point to section 2 for a null spec location', () => {
  assert.equal(
    read('skills/ai-sdlc-setup/SKILL.md').split('\n').find(line => line.includes('**Spec location.**')),
    '6. **Spec location.** Where the approved spec is committed (`specDir`, default `docs/specs`), or `null` to keep specs out of the repository; section 2 of `ai-sdlc` says where the spec goes then.');
  const schema = JSON.parse(read('skills/ai-sdlc-setup/assets/profile.schema.json'));
  const descriptions = [];
  JSON.stringify(schema, (key, value) => {
    if (key === 'specDir') descriptions.push(value.description);
    return value;
  });
  assert.deepEqual(descriptions, ['Where the approved spec is committed. null keeps the spec out of the repository; section 2 of the ai-sdlc skill says where it goes then.']);
});

test('the publisher is told that section 2 says where the spec lives', () => {
  const sentence = 'The description links or contains the spec, which lives where the first paragraph of `ai-sdlc` section 2 says, and includes the gate results from phase 4, the review verdict, the before-and-after comparison when captured, and the architecture diagram when drawn.';
  assert.ok(read('skills/pull-request/SKILL.md').includes(sentence), 'skills/pull-request/SKILL.md does not say it');
});
