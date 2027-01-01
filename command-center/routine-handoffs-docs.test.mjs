import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const section = (text, heading, next) => text.slice(text.indexOf(heading), text.indexOf(next, text.indexOf(heading) + heading.length));
const skill = read('skills/ai-sdlc/SKILL.md');

test('the skill has the test author record both the testing and the red handoff', () => {
  const testing = section(skill, '\n## 2. Test-first handoff', '\n## 3. Implement');
  assert.match(testing, /`testing` handoff[^]*`red` handoff/);
});

test('the skill has the gates worker record the mutation handoff, also when mutation did not run', () => {
  const gates = section(skill, '\n## 4. Required gates and mutation testing', '\n## 5. Adversarial code review');
  assert.match(gates, /`gates` handoff[^]*`mutation` handoff/);
  assert.match(gates, /`mutation` handoff[^]*`notRun`/);
});

test('the daemon\'s test-author kickoff asks for both handoffs and does not leave the next phase to Jarvis', () => {
  const kickoff = section(read('command-center/serve.mjs'), 'function testingKickoff', '\nconst factoryFile');
  assert.match(kickoff, /\bred\b[^']*handoff/i);
  assert.doesNotMatch(kickoff, /for Jarvis to staff the next phase/);
});

test('the runbook releases before each handoff the work covers and holds the rules the kickoff quotes', () => {
  const runbook = read('skills/jarvis/RUNBOOK.md');
  assert.match(runbook, /then each handoff your work covers/);
  assert.match(runbook, /^#{2,4} Rules quoted in the kickoff$/m);
  assert.match(section(runbook, '\n### Background Jarvis', '\n## GitHub Copilot app'), /without (a )?(background )?Jarvis/i);
});

test('the background Jarvis instructions say the Command Center starts routine roles', () => {
  assert.match(read('skills/jarvis/BACKGROUND.md').split('\n1. ')[0], /Command Center starts/);
});

test('ADR 0070 records the rule and is indexed', () => {
  const name = '0070-the-command-center-handles-routine-handoffs.md';
  assert.ok(existsSync(new URL('../docs/adr/' + name, import.meta.url)));
  assert.ok(read('docs/adr/README.md').includes(name));
});
