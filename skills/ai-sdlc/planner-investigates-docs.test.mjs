import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r/g, '');
const skill = () => read('./SKILL.md');
const section = (text, heading) => text.split('\n' + heading + '\n')[1].split(/\n##+ /)[0];
const paragraphs = text => text.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean);
const lineWith = (text, start) => {
  const found = text.split('\n').filter(line => line.startsWith(start));
  assert.equal(found.length, 1, 'one line should start "' + start + '"');
  return found[0];
};
const says = (text, phrase, where) => assert.ok(text.includes(phrase), where + ' does not say: ' + phrase);

test('the Scout section has the planner write the context pack, with a subagent for a large or unfamiliar repository', () => {
  const [first, second] = paragraphs(section(skill(), '### Scout'));
  assert.ok(first.startsWith('Before asking the owner anything'));
  assert.equal(second, "Scouting is the required first step of planning, for every story, in the planner's session. The planner does it itself, writing the context pack as it goes and reading what its decisions need. When it judges the repository large or unfamiliar, it starts a scout subagent at the `scout` phase's tier instead, then reads the pack and does not repeat the search. A story already in the `scout` phase has a scout worker.");
});

test('the Scout section says who registers the pack, and when', () => {
  const text = section(skill(), '### Scout');
  assert.match(text, /registered by the story's worker as a `document` artifact whose detail starts with the story ID and "context pack", before the first `question` and any release, and again after each correction/i);
  assert.match(text, /scout worker then hands off[^.]*ends its turn/i);
});

test('the plan phase in the checklist starts by investigating', () => {
  assert.match(skill(), /1\. Plan: investigate the repository; /);
  assert.doesNotMatch(skill(), /1\. Plan: scout/);
});

test('the runbook has the planner register the pack and a story already in scout get a scout worker', () => {
  const runbook = read('../jarvis/RUNBOOK.md');
  const kickoff = runbook.split('\n').filter(line => /^- The (worker|planner) .*context pack/.test(line));
  assert.equal(kickoff.length, 1, 'one kickoff bullet covers the context pack');
  assert.match(kickoff[0], /planner/i);
  assert.match(kickoff[0], /regist/i);
  assert.match(kickoff[0], /already in `scout`[^.]*scout worker/i);
  assert.doesNotMatch(kickoff[0], /The worker scouts the repository itself/);
  assert.match(lineWith(runbook, '- **No news.**'), /in `scout` or `planning` and has never had a worker/);
});

test('the Jarvis skill records the pack as a document and hands off only from a story in scout', () => {
  const jarvis = read('../jarvis/SKILL.md');
  const row = lineWith(jarvis, '| 1. Plan |').split('|')[3];
  assert.match(row, /context pack[^;|]*`document`|`document`[^;|]*context pack/);
  assert.match(row, /handoff[^;|]*story in scout/);
  assert.doesNotMatch(row, /`handoff`/);
  const widow = lineWith(jarvis, '| Black Widow |');
  assert.match(widow, /planner's subagent/);
  assert.match(widow, /large or unfamiliar/);
});

test('the Mission Console README says new stories start in planning', () => {
  const readme = read('../../mission-console/README.md');
  says(lineWith(readme, '| `create` |'), 'Starts planning.', 'the create row');
  says(readme, 'New stories start in `planning`. `scout` holds only stories an earlier version created.', 'mission-console/README.md');
  assert.doesNotMatch(readme, /Starts scouting|New stories start in `scout`/);
});

test('the setup skill and schema name planning and review for deep, and scouting for standard', () => {
  const tiers = JSON.stringify(JSON.parse(read('../ai-sdlc-setup/assets/profile.schema.json')));
  const described = name => new RegExp('"' + name + '":\\{"description":"([^"]*)"').exec(tiers)[1];
  assert.doesNotMatch(described('deep'), /scout/i);
  assert.match(described('deep'), /planning.*review/i);
  assert.match(described('standard'), /scout/i);
  assert.doesNotMatch(tiers, /deep for scout/);
  const setup = read('../ai-sdlc-setup/SKILL.md');
  assert.match(setup, /`deep` \(planning and review\)/);
  assert.match(setup, /`standard` \([^)]*scouting/);
});

test('ADR 0007 no longer makes scouting deep', () => {
  assert.doesNotMatch(read('../../docs/adr/0007-one-phase-table-drives-lanes-and-model-tiers.md'), /`scout` is `deep`/);
});

test('the lifecycle skill says the model also explores from a story in scout', () => {
  assert.match(read('../../.agents/skills/verify-story-lifecycle/SKILL.md'), /also explores from a story in `scout`/);
});
