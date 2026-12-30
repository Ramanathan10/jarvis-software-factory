import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const skill = 'skills/ai-sdlc/SKILL.md';
const template = 'skills/ai-sdlc/references/plan-template.md';
const collapse = text => text.replace(/\s+/g, ' ').trim();

const paragraphs = text => text.split(/\n{2,}/).map(collapse).filter(Boolean);
const paragraphWith = (path, phrase) => {
  const found = paragraphs(read(path)).filter(paragraph => paragraph.includes(phrase));
  assert.equal(found.length, 1, path + ' has ' + found.length + ' paragraphs containing: ' + phrase);
  return found[0];
};
const sectionUnder = (path, heading) => {
  const after = read(path).split('\n' + heading + '\n')[1];
  assert.ok(after, path + ' has "' + heading + '"');
  return after.split(/\n#{2,3} /)[0];
};
const markdownFiles = dir => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(entry => {
  const path = dir + entry.name;
  if (entry.isDirectory()) return markdownFiles(path + '/');
  return path.endsWith('.md') ? [path] : [];
});

const preflightRule = "For gate and check commands, the profile wins over the repository's agent instruction files. Every phase runs each gate and check with the profile's command, changed only as this skill allows, such as a final check narrowed under Affected final checks or a timeout rerun's flags, and never runs a gate or check that an instruction file or a team-rule source requires but the profile lacks or the owner declined. The instruction files still govern how code is written and every other way of working they describe. A mismatch is an instruction file or a team-rule source naming a command for a gate or check that runs a different tool, script or set of tests than the profile's (the profile's placeholders and narrowing are not a difference), or requiring a gate or check the profile lacks or declined. The scout lists each mismatch in the context pack, and the planner asks the owner about them once per story, in one phase 1 question that lists each with its file and line: keep the profile's commands, or change the profile. Under the Command Center a story worker cannot change the profile, so on \"change the profile\" the story continues: the planner records the answer as a settled decision and tells the owner to run `change AI SDLC setup` in a chat. Outside it, the planner makes the change through `ai-sdlc-setup` with the owner before posting the plan. A worker that runs a gate or check runs the preflight check in that turn first and uses its commands, so a change saved mid-story applies from that turn.";
const scoutException = 'take each written instruction as given, except a gate or check command, which the profile decides as the Preflight section says)';
const scoutListing = "List each gate or check mismatch the Preflight section defines under Rules that apply, with its file and line and the profile's command, and give the profile's command for each gate and check under Commands.";
const settleEnd = 'are already answered by the profile; do not ask them again, except a gate or check mismatch the context pack lists, which the Preflight section says to ask once.';
const gatesBullet = '- A story starts only on a passing preflight check, and every setting the profile answers is used as saved; the Preflight section says what runs when an agent instruction file names a gate or check differently.';
const rulesLine = 'Conventions, agent instruction files, team rules and gates, and each gate or check mismatch with an instruction file or a team-rule source, with its file and line.';
const commandsLine = "The focused and full test commands; for each gate and check, the profile's command.";
const finalCheck = 'each local final check the profile lists to run in publishing';

const preflight = () => paragraphWith(skill, 'Use these values as given');
const scout = () => paragraphWith(skill, 'Before asking the owner anything, investigate the repository read-only');

test('the Preflight paragraph ends with the whole rule that the profile wins for gate and check commands', () => {
  const paragraph = preflight();
  assert.ok(paragraph.endsWith('and continue. ' + preflightRule), 'the paragraph does not end with the rule');
});

test('the Scout paragraph takes written instructions as given except gate and check commands, and lists each mismatch', () => {
  const paragraph = scout();
  assert.ok(paragraph.includes(scoutException), 'the scout does not take the profile as the exception');
  assert.ok(!paragraph.includes('take each written instruction as given)'), 'the unqualified "as given)" is still there');
  assert.ok(paragraph.includes(scoutListing + ' When the story corrects a stated fact or rule'), 'the scout is not told to list each mismatch before the restated-fact sentence');
});

test('Settle the run decisions asks a listed mismatch once instead of treating gates as already answered', () => {
  const paragraph = paragraphs(sectionUnder(skill, '### Settle the run decisions')).find(text => text.startsWith('Cross-model sharing, required gates'));
  assert.ok(paragraph, 'the already-answered paragraph is missing');
  assert.ok(paragraph.endsWith(settleEnd), 'the paragraph does not end with the exception: ' + paragraph);
});

test('the first Gates bullet points to the Preflight section for a differently named gate or check', () => {
  assert.equal(sectionUnder(skill, '## Gates').split('\n').find(line => line.startsWith('- A story starts only')), gatesBullet);
});

test('the plan template asks for the mismatch and the profile commands in the context pack, and the profile final checks in both Test levels', () => {
  const text = read(template);
  const flat = collapse(text);
  assert.ok(flat.includes('### Rules that apply ' + rulesLine), 'Rules that apply is not as designed');
  assert.ok(flat.includes('### Commands ' + commandsLine), 'Commands is not as designed');
  assert.equal(flat.split(finalCheck).length - 1, 2, 'both Test level paragraphs name only the final checks the profile lists');
  assert.ok(!flat.includes('each local final check to run in publishing'), 'a Test level still says "each local final check to run in publishing"');
});

const rankedPrecedence = sentence => /instruction file|AGENTS\.md|CLAUDE\.md/i.test(sentence) && /\b(wins?|precedence|overrides?)\b|instead of the profile/i.test(sentence);

test('only the Preflight paragraph says the profile wins over instruction files, and it says so once', () => {
  const all = markdownFiles('skills/').map(path => [path, collapse(read(path))]);
  const holders = all.filter(([, text]) => text.includes("wins over the repository's agent instruction files")).map(([path]) => path);
  assert.deepEqual(holders, [skill]);
  assert.equal(all.reduce((count, [, text]) => count + text.split("wins over the repository's agent instruction files").length - 1, 0), 1);
  const outside = all.flatMap(([path, text]) => text.split(/(?<=[.!?]) /)
    .filter(rankedPrecedence)
    .filter(sentence => !(path === skill && preflight().includes(sentence)))
    .map(sentence => path + ': ' + sentence));
  assert.deepEqual(outside, []);
});

test('the new wording names no repository, story id or command of this repository', () => {
  const added = [
    preflightRule,
    scoutException,
    scoutListing,
    settleEnd,
    gatesBullet,
    rulesLine,
    commandsLine,
    finalCheck,
  ];
  const present = [
    [preflight(), preflightRule],
    [scout(), scoutException],
    [scout(), scoutListing],
    [collapse(read(skill)), settleEnd],
    [collapse(read(skill)), gatesBullet],
    [collapse(read(template)), rulesLine],
    [collapse(read(template)), commandsLine],
    [collapse(read(template)), finalCheck],
  ];
  for (const [text, phrase] of present) assert.ok(text.includes(phrase), 'the new text is missing: ' + phrase.slice(0, 60));
  const named = /software-factory|\b[A-Z]{3,}-\d+\b|#\d{2,}|affected-tests|e2e\/run|node --test|\.mjs|stryker|gitleaks|AGENTS\.md/;
  for (const phrase of added) {
    assert.doesNotMatch(phrase, named, 'names this repository: ' + phrase.slice(0, 60));
  }
});
