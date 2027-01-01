import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const skill = 'skills/ai-sdlc/SKILL.md';
const section = (path, heading) => {
  const after = read(path).split('\n' + heading + '\n')[1];
  assert.ok(after !== undefined, path + ' has "' + heading + '"');
  return after.split(/\n#{2,3} /)[0].trim();
};
const paragraphs = heading => section(skill, heading).split('\n\n');
const rule = () => section(skill, '### Replacement skills');
const keys = ['planInterview', 'testFirst', 'implementation', 'review', 'beforeAndAfter', 'diagram'];
const says = (text, expected) => assert.deepEqual(expected.filter(pattern => !pattern.test(text)).map(String), []);
const bullet = key => {
  const line = rule().split('\n').find(text => new RegExp('^\\s*- `' + key + '`:').test(text));
  assert.ok(line, 'the contract has a line for ' + key);
  return line;
};

test('SKILLS-29 criterion 10: the rule sits under Preflight, before Models', () => {
  const text = read(skill);
  const at = text.indexOf('\n### Replacement skills\n');
  assert.ok(at > text.indexOf('\n## 0. Preflight\n') && at < text.indexOf('\n### Models\n'));
});

test('SKILLS-29 criterion 10: the rule states the field, keys, reading by path, fallback and activity', () => {
  says(rule(), [
    /`replacementSkills`/, ...keys.map(key => new RegExp('`' + key + '`')), /`replacements`/, /`path`/,
    /preflight/i, /never (a skill found )?by name/i, /instead of the default/i, /`activity`/, /warning/i,
  ]);
});

test('SKILLS-29 criterion 10: the rule states the contract', () => {
  says(rule(), [/only the phase's work/i, /wins over/i, /handoffs/i, /releases/i, /gates/i, /approval/i, /separation/i, /never pushes or opens a pull request/i]);
  says(bullet('planInterview'), [/owner/i, /before approval/i]);
  says(bullet('testFirst'), [/tests and fixtures only/i, /red/i]);
  says(bullet('implementation'), [/scope/i, /implementation level/i, /never weakens a test/i]);
  says(bullet('review'), [/`adversarial-code-review`/, /full (adversarial )?panel/i, /mode/i, /read-only/i, /outside the implementing session/i, /two distinct model classes/i, /unanimous/i, /authoriz/i, /round limit/i]);
  says(bullet('beforeAndAfter'), [/only the owner accepts/i]);
  says(bullet('diagram'), [/pull request description/i]);
});

const pointers = [
  ['### Feature lane', 'planInterview'], ['### Bug lane', 'planInterview'], ['## 2. Test-first handoff', 'testFirst'],
  ['## 3. Implement', 'implementation'], ['## 5. Adversarial code review', 'review'], ['## 6. Before and after', 'beforeAndAfter'],
  ['## 7. Architecture diagram', 'diagram'],
];

for (const [heading, key] of pointers) {
  test('SKILLS-29 criterion 10: ' + heading + ' points to Replacement skills', () => {
    const found = paragraphs(heading).filter(text => text.includes('Replacement skills'));
    assert.equal(found.length, 1, heading);
    says(found[0], [/`replacements`/, new RegExp('`' + key + '`')]);
  });
}

test('SKILLS-29 criterion 10: review applies a replacement to the full panel only', () => {
  const pointer = paragraphs('## 5. Adversarial code review').find(text => text.includes('Replacement skills')) ?? '';
  says(pointer, [/Read and follow `adversarial-code-review`/, /panel/i]);
});

test('SKILLS-29 criterion 10: the bug lane reproduces first, then asks in the plan interview skill\'s format', () => {
  const lane = section(skill, '### Bug lane');
  assert.doesNotMatch(lane, /Grill Me's frontier format/);
  says(lane, [/Reproduce the bug before asking/, /plan interview skill's (frontier )?format/i]);
});

test('SKILLS-29 criterion 10: Models names the review replacement', () => {
  says(section(skill, '### Models'), [/`adversarial-code-review`[^.]*replacement|replacement[^.]*`adversarial-code-review`/i]);
});

test('SKILLS-29 criterion 12: a replacement warning names nothing to install', () => {
  const warnings = paragraphs('## 0. Preflight').find(text => text.startsWith('Warnings do not stop a story.')) ?? '';
  says(warnings, [/replacement[^.]*warning|warning[^.]*replacement/i, /nothing to install/i]);
});

test('SKILLS-29 criterion 11: setup asks about replacement skills only when the owner asks', () => {
  const setup = 'skills/ai-sdlc-setup/SKILL.md';
  for (const [heading, number] of [['### Machine, once per machine', 9], ['### Repository, once per repository', 14]]) {
    const question = section(setup, heading).split('\n').find(line => line.startsWith(number + '. **Replacement skills.**')) ?? '';
    says(question, [/`replacementSkills`/, /only when the owner asks/i, /redo/i, /factory/i, /`Replacement skills`/]);
  }
  says(section(setup, '### Repository, once per repository').split('\n').find(line => line.startsWith('14. ')) ?? '', [/`null`/]);
});

test('SKILLS-29 criterion 11: the runbook and the schema say a restricted worker reads the declared replacements', () => {
  const permissions = read('skills/jarvis/RUNBOOK.md').split('\n').find(line => line.startsWith('What a worker may do without asking')) ?? '';
  says(permissions, [/replacement skills/i]);
  says(JSON.parse(read('skills/ai-sdlc-setup/assets/profile.schema.json')).properties.workerPermissions.description, [/replacement skills/i]);
});

test('SKILLS-29 criterion 11: the persona table and the README point to Replacement skills', () => {
  const personas = read('skills/jarvis/SKILL.md').split('\n\n');
  const table = personas.findIndex(block => block.startsWith('| Persona | Role |'));
  says([personas[table - 1], personas[table + 1]].join('\n'), [/default/i, /Replacement skills/]);
  const readme = read('README.md').split('\n\n');
  const skills = readme.findIndex(block => block.startsWith('| Skill | Role in the factory |'));
  says(readme[skills + 1] ?? '', [/Replacement skills/]);
});

test('SKILLS-29 criterion 11: an ADR records why, and the index lists it', () => {
  const adr = readdirSync(new URL('docs/adr/', root)).find(name => /^\d{4}-a-profile-can-replace-a-phase-skill\.md$/.test(name));
  assert.ok(adr, 'docs/adr holds the ADR');
  says(read('docs/adr/' + adr), [/profile/i, /by name/i, /path/i]);
  assert.ok(read('docs/adr/README.md').includes('](' + adr + ')'), 'the index lists the ADR');
});
