import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const raw = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const flat = text => text.replace(/\s+/g, ' ');
const setup = 'skills/ai-sdlc-setup/SKILL.md';
const lifecycle = 'skills/ai-sdlc/SKILL.md';
const runbook = 'skills/jarvis/RUNBOOK.md';

const section = (path, heading) => {
  const text = raw(path);
  const at = text.indexOf('\n' + heading + '\n');
  if (at < 0) return '';
  const rest = text.slice(at + heading.length + 2);
  const level = heading.indexOf(' ');
  const next = rest.search(new RegExp(`\\n#{1,${level}} `));
  return next < 0 ? rest : rest.slice(0, next);
};
const items = heading => section(setup, heading).split('\n').filter(line => /^\d+\. \*\*/.test(line));
const machine = number => items('### Machine, once per machine')[number - 1] ?? '';
const repository = number => items('### Repository, once per repository')[number - 1] ?? '';
const titles = lines => lines.map(line => /^(\d+)\. \*\*(.+?)\.\*\*/.exec(line)?.slice(1).join(' '));

test('PROFQ-1 criterion 1: setup lists the machine questions 1 to 9 and repository questions 12 to 14', () => {
  assert.deepEqual(titles(items('### Machine, once per machine')), [
    '1 Name', '2 Cross-model sharing', '3 Implementation level', '4 Review round limit',
    '5 Before and after', '6 Architecture diagram', '7 Models', '8 Missing components', '9 Replacement skills']);
  assert.deepEqual(titles(items('### Repository, once per repository')).slice(11), ['12 Shared resources', '13 Verification environment', '14 Replacement skills']);
});

test('PROFQ-1 criterion 9: setup has no Worker permissions question', () => {
  assert.doesNotMatch(raw(setup), /\*\*Worker permissions\.\*\*/);
});

test('PROFQ-1 criterion 9: Models asks only for the harness the session runs in and leaves other saved models alone', () => {
  const models = machine(7);
  assert.match(models, /\*\*Models\.\*\*/);
  assert.match(models, /harness (the|this) session runs in/i);
  assert.doesNotMatch(models, /each harness the owner runs stories in/);
  assert.match(models, /other harnesses/i);
  assert.match(models, /no model option/i);
  assert.match(models, /`\{\}`/);
});

test('PROFQ-1 criterion 9: the closing report says which workers have full control and how to restrict them', () => {
  const report = flat(section(setup, '## 5. Hand off'));
  assert.match(report, /full control/i);
  assert.ok(report.includes('`"workerPermissions": "restricted"`'), 'the report does not say how to restrict');
  assert.match(report, /command line/);
  assert.match(report, /GitHub Copilot app/);
  assert.match(report, /Jarvis chat/);
});

test('PROFQ-1 criterion 9: the repository questions say what a shared resource is listed in and offer the old answer', () => {
  assert.match(repository(12), /`sharedResources`/);
  assert.match(repository(12), /both/);
  for (const question of [repository(12), repository(13)]) assert.match(question, /old|quotes/i);
  assert.match(repository(13), /`defaultVerificationEnvironment`/);
});

test('PROFQ-1 criterion 9: both skills say how the cannot hold a worker warning is handled', () => {
  const verify = flat(section(setup, '## 4. Verify'));
  assert.match(verify, /cannot hold a worker/);
  assert.match(verify, /once/);
  assert.match(verify, /nothing (is |to )?(be )?install|install(s|ed)? nothing/i);
  const preflight = section(lifecycle, '## 0. Preflight').split('\n').find(line => line.includes('cannot hold a worker')) ?? '';
  assert.match(preflight, /ai-sdlc-setup/);
});

test('PROFQ-1 criterion 10: questions 5 and 6 offer always, never or auto and recommend auto', () => {
  for (const question of [machine(5), machine(6)]) {
    for (const choice of ['`always`', '`never`', '`auto`']) assert.ok(question.includes(choice), question + ' lacks ' + choice);
    assert.match(question, /Recommend `auto`/);
    assert.match(question, /`ai-sdlc`/);
  }
});

test('PROFQ-1 criterion 10: ai-sdlc states both auto rules and that the planner picks the capture details without asking', () => {
  const settle = section(lifecycle, '### Settle the run decisions').split('\n');
  const before = settle.find(line => line.startsWith('- **Before and after:**')) ?? '';
  const diagram = settle.find(line => line.startsWith('- **Architecture diagram:**')) ?? '';
  assert.match(before, /changes what a person sees on a screen/);
  for (const part of [/method/, /screen/, /environment/, /before reference/, /without asking|does not ask/]) assert.match(before, part);
  assert.match(diagram, /adds or removes a component/);
  assert.match(diagram, /changes which components talk to each other/);
});

test('PROFQ-1 criterion 10: no skill, README or template still offers ask as a choice', () => {
  const skills = readdirSync(new URL('skills/', root), { recursive: true }).map(name => 'skills/' + name.replaceAll('\\', '/')).filter(name => name.endsWith('.md'));
  assert.deepEqual([...skills, 'README.md'].filter(path => raw(path).includes('`ask`')), []);
});

test('PROFQ-1 criterion 11: the settings of a repository and the machine are told apart where they are read', () => {
  const output = section(lifecycle, '## 0. Preflight').split('\n').find(line => line.startsWith("The check's output is the configuration")) ?? '';
  const [machineSettings, repositorySettings = ''] = output.split('and for the repository');
  assert.doesNotMatch(machineSettings, /shared resources|verification environment/);
  assert.match(repositorySettings, /shared resources/);
  assert.match(repositorySettings, /verification environment/);
  assert.ok(flat(raw(lifecycle)).includes("the repository's shared resources in the profile"));
  const decisions = flat(section(runbook, '## Decision handling'));
  assert.match(decisions, /repository's[^.]*(shared resources|`sharedResources`)/);
  assert.match(decisions, /both/);
});

test('PROFQ-1 criterion 11: the runbook, README, security policy and ADRs give unrestricted as the default', () => {
  const permissions = raw(runbook).split('\n').find(line => line.startsWith('What a worker may do without asking')) ?? '';
  assert.match(permissions, /(default[^.]*`unrestricted`|`unrestricted`[^.]*default|full control[^.]*default|default[^.]*full control)/i);
  assert.ok(flat(raw(runbook)).includes('A story whose repository is on Azure DevOps needs `unrestricted` workers'));

  const readme = flat(raw('README.md'));
  assert.doesNotMatch(readme, /with the permissions you grant/);
  assert.match(readme, /full control/i);
  assert.match(readme, /"workerPermissions": "restricted"/);
  const bullet = raw('README.md').split('\n').find(line => line.startsWith('- Everything about how a person works')) ?? '';
  assert.match(bullet.split("each repository's")[1] ?? '', /shared resources[^.]*verification environment/);

  const security = flat(raw('SECURITY.md'));
  assert.match(security, /full control[^.]*by default|by default[^.]*full control/i);
  assert.match(security, /restricted/);
  assert.doesNotMatch(security, /before you raise those permissions/);

  const adr = raw('docs/adr/0007-one-phase-table-drives-lanes-and-model-tiers.md');
  const added = readdirSync(new URL('docs/adr/', root)).filter(name => /^\d{4}-/.test(name) && Number(name.slice(0, 4)) >= 60)
    .filter(name => adr.includes('ADR ' + name.slice(0, 4)) || adr.includes(name));
  assert.ok(added.length, 'ADR 0007 points to no new ADR');
  assert.match(adr, /unrestricted/);
  const record = added.map(name => raw('docs/adr/' + name)).join('\n');
  assert.match(record, /unrestricted/);
  assert.match(record, /shared resources|sharedResources/i);
});

test('PROFQ-1 criterion 10: the run decisions intro asks the owner only about the owner checks', () => {
  const intro = flat(section(lifecycle, '### Settle the run decisions').split('\n- ')[0]);
  assert.doesNotMatch(intro, /Ask these/);
  assert.match(intro, /before and after and the architecture diagram yourself, without asking, and state each[^.]*in the plan/i);
  assert.match(intro, /Ask only the owner checks/);
});

test('PROFQ-1 criterion 9: saving over a profile keeps every field setup did not ask about', () => {
  const save = flat(section(setup, '## 3. Save'));
  assert.match(save, /When a profile exists, every saved field setup did not ask about stays as it is, including `workerPermissions`/);
});
