import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = name => readFileSync(new URL('./' + name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const skill = read('SKILL.md');
const runbook = read('RUNBOOK.md');
const background = read('BACKGROUND.md');

const rule = 'Read the factory skills again when they change. Whenever you read `ai-sdlc`, this skill, its runbook and `pull-request`, run `node <harnesses> skills <harness id>` with the id of the harness this chat runs in, such as `claude-code`, `codex` or `copilot`, and note its `skills` hash. At the start of every turn, run it again; if you no longer have the `harnesses` path, run the preflight check again as step 1 says. When the hash differs from the one you noted, or you cannot find the one you noted, as after a context summary, read those four again from the installed files before acting, and note the new hash: a long chat keeps the copy it loaded first, and an install or pull since then may have changed them. The background Jarvis gets the same check from its kickoff, which names the hash and says when the skills changed since its session\'s last turn.';

function section(text, from, to) {
  const start = text.indexOf(from);
  assert.ok(start >= 0, 'found ' + from);
  const end = text.indexOf(to, start + from.length);
  assert.ok(end > start, 'found the end of ' + from);
  return text.slice(start, end);
}

test('the Jarvis skill states the re-read rule once, in step 2, which runs every turn', () => {
  const catchUp = section(skill, '\n## 2. Catch up', '\n## 3. Intake');
  assert.ok(catchUp.includes(rule), 'step 2 holds the rule text');
  assert.equal(skill.split(rule).length - 1, 1, 'the rule is stated once in the skill');
  assert.ok(!runbook.includes(rule) && !background.includes(rule), 'the runbook and BACKGROUND.md point to the rule, they do not restate it');
});

test('the Jarvis skill overview says step 2 runs at the start of every turn', () => {
  assert.ok(skill.includes('Step 1 happens once per session, except that the preflight check in it is run again whenever a story\'s repository or harness differs from the last check. Step 2 runs at the start of every turn.'));
  assert.ok(!skill.includes('Steps 1 and 2 happen once per session'));
});

test('intake step 1 no longer carries its own re-read sentence', () => {
  const intake = section(skill, '\n## 3. Intake', '\n## 4.');
  assert.ok(intake.includes('1. Read the work item to name the story. Do not scout the repository.'), 'step 3.1 still starts as before');
  for (const [name, text] of [['SKILL.md', skill], ['RUNBOOK.md', runbook], ['BACKGROUND.md', background]]) {
    assert.ok(!text.includes('In a chat that has run earlier stories'), name + ' does not repeat the old sentence');
  }
});

test('the runbook points to step 2 from Intake (Jarvis) and Background Jarvis', () => {
  const intake = section(runbook, '\n## Intake (Jarvis)', '\n## Story worker kickoff template');
  assert.ok(intake.includes("Read the skills again first when the Jarvis skill's step 2 says so."));
  const backgroundJarvis = section(runbook, '\n### Background Jarvis', '\n## GitHub Copilot app');
  assert.ok(backgroundJarvis.includes("Each kickoff names the skills hash, and a resumed session's kickoff says when the skills changed; the Jarvis skill's step 2 states the rule."));
});

test('BACKGROUND.md points to step 2 after its opening paragraph', () => {
  const line = 'When the kickoff says the factory skills changed, read the runbook and `ai-sdlc` parts you use from the files again, not from memory; the Jarvis skill\'s step 2 states the rule.';
  assert.ok(background.includes(line));
  assert.ok(background.indexOf(line) > background.indexOf('This file is short on purpose'));
});
