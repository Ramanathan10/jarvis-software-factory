import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { testAuthorSections } from '../../command-center/serve.mjs';
import { workerPhases } from '../../mission-console/store.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const runbook = read('./RUNBOOK.md');
const skill = read('../ai-sdlc/SKILL.md');

const bullet = '- What to read in `ai-sdlc`: give the full path of its `SKILL.md`, the role\'s row from "Sections each role reads" below, and the limit and exceptions quoted there. Give a session that runs several phases, as in the GitHub Copilot app, the row of every phase it will run, and tell it to move to a phase\'s row when it reaches that phase.';

const definitions = 'A name is a heading in `skills/ai-sdlc/SKILL.md` and covers the text up to the next heading of any level. "Opening" is the text between the frontmatter and the first `##` heading.';

const limitText = 'The limit, quoted in the kickoff: "In `ai-sdlc`, stay within these sections, and read in them what your work needs. Open any other passage only when one of them sends you there or an exception below applies, and then read only that passage."';

const exceptionsIntro = 'The exceptions, quoted in the kickoff:';

const exceptions = [
  '- Before you use a profile setting or run a gate or check: `0. Preflight`.',
  '- Before you start a subagent: `Models`, and the paragraph of `2. Test-first handoff` that begins "Assign a separate subagent".',
  '- Before you create a worktree, or stop, replace or take exclusive use of a shared resource: `One worktree per story`.',
  '- When an owner\'s answer adds work to the story: the last paragraph of `Write and approve the spec`.',
  '- Before you fix a review finding: the paragraph of `5. Adversarial code review` that begins "Fix findings".',
  '- Before you look for or link the spec: the first paragraph of `2. Test-first handoff`.',
];

const expectedRows = [
  ['Scout', '`scout`', 'Opening; `0. Preflight`; `Scout`; `Gates`'],
  ['Planner', '`planning`', 'Opening; `0. Preflight`; `Planning sequence`; `Scout`; `Feature lane`; `Bug lane`; `Settle the run decisions`; `Write and approve the spec`; `Plan critique`; `Gates`'],
  ['Test author', '`testing`, `red`', '`2. Test-first handoff`; `Gates`'],
  ['Implementer', '`building`', 'Opening; `3. Implement`; `Gates`'],
  ['Gates worker', '`gates`, `mutation`', 'Opening; `0. Preflight`; `4. Required gates and mutation testing`; `Gates`'],
  ['Reviewer', '`review`', 'Opening; `5. Adversarial code review`; `Gates`'],
  ['Before-and-after verifier', '`comparison`', 'Opening; `6. Before and after`; `Gates`'],
  ['Diagram designer', '`diagram`', 'Opening; `7. Architecture diagram`; `Gates`'],
  ['Publisher', '`publishing`', 'Opening; `0. Preflight`; `4. Required gates and mutation testing`; `Gates`'],
  ['CI and PR review worker', '`ci`, `pr-review`', 'Opening; `0. Preflight`; `Gates`'],
  ['Retro worker', '`retro`, `lessons`', 'Opening; `9. Retro`; `Gates`'],
];

const limits = {
  'Scout': 11500,
  'Planner': 21345,
  'Test author': 10000,
  'Implementer': 8000,
  'Gates worker': 23000,
  'Reviewer': 8623,
  'Before-and-after verifier': 6000,
  'Diagram designer': 5000,
  'Publisher': 23000,
  'CI and PR review worker': 9000,
  'Retro worker': 8000,
};

function between(text, heading, next) {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, 'RUNBOOK.md has no "' + heading + '" heading');
  const length = lines.slice(start + 1).findIndex(line => next.test(line));
  return lines.slice(start + 1, length === -1 ? lines.length : start + 1 + length).join('\n');
}

const template = () => between(runbook, '## Story worker kickoff template', /^## /);
const subsection = () => between(template(), '### Sections each role reads', /^#{1,3} /);

const cells = line => line.split('|').slice(1, -1).map(cell => cell.trim());

function tableLines() {
  const lines = subsection().split('\n').filter(line => line.startsWith('|'));
  assert.ok(lines.length > 2, 'the "Sections each role reads" table has no rows');
  return lines;
}

const tableRows = () => tableLines().slice(2).map(cells);

const sectionNames = cell => cell.split(';').map(name => name.trim().replace(/^`(.*)`$/, '$1'));

const roleRows = () => tableRows().map(([role, phases, sections]) => ({
  role,
  phases: [...phases.matchAll(/`([^`]+)`/g)].map(match => match[1]),
  sections: sectionNames(sections),
}));

function parseSkill(text) {
  const body = text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const sections = [];
  let fenced = false;
  let current = { name: null, level: 0, text: '' };
  let opening = null;
  for (const line of body.split(/(?<=\n)/)) {
    if (line.startsWith('```')) fenced = !fenced;
    const heading = fenced ? null : line.match(/^(#{1,6}) (.+?)\n?$/);
    if (heading) {
      if (heading[1].length === 2 && opening === null) opening = body.slice(0, body.indexOf('\n' + line) + 1);
      sections.push(current = { name: heading[2], level: heading[1].length, text: '' });
    }
    current.text += line;
  }
  return { opening: opening ?? body, sections };
}

function sectionText(parsed, name) {
  if (name === 'Opening') {
    assert.ok(parsed.opening.trim(), 'the Opening of SKILL.md is empty');
    return parsed.opening;
  }
  const found = parsed.sections.filter(section => section.name === name);
  assert.equal(found.length, 1, '"' + name + '" must be a whole heading that appears once, found ' + found.length);
  return found[0].text;
}

function oversized(rows, text, allowed) {
  const parsed = parseSkill(text);
  return rows.flatMap(({ role, sections }) => {
    assert.ok(Object.hasOwn(allowed, role), 'no size limit for the role ' + role);
    const size = sections.reduce((sum, name) => sum + Buffer.byteLength(sectionText(parsed, name)), 0);
    return size > allowed[role] ? [role + ': ' + size + ' bytes, over its limit of ' + allowed[role]] : [];
  });
}

test('the kickoff template says what to read in ai-sdlc, right after the Identity bullet', () => {
  const lines = template().split('\n');
  const identity = lines.findIndex(line => line.startsWith('- Identity:'));
  assert.notEqual(identity, -1, 'the template has no Identity bullet');
  assert.equal(lines[identity + 1], bullet);
});

test('Sections each role reads opens with the definitions, the limit and the six exceptions', () => {
  const lines = subsection().split('\n');
  const table = lines.findIndex(line => line.startsWith('|'));
  assert.notEqual(table, -1, 'the subsection has no table');
  assert.deepEqual(lines.slice(0, table).filter(Boolean),
    [definitions, limitText, exceptionsIntro, ...exceptions]);
});

test('Sections each role reads has the eleven rows of roles, phases and sections', () => {
  const lines = tableLines();
  assert.deepEqual(cells(lines[0]), ['Role', 'Console phases', 'Sections']);
  assert.deepEqual(tableRows(), expectedRows);
});

test('each of the store\'s worker phases is in exactly one row', () => {
  const phases = roleRows().flatMap(row => row.phases);
  assert.deepEqual(phases.toSorted(), [...workerPhases].toSorted());
});

test('each section the table or an exception names is in ai-sdlc once', () => {
  const inTable = roleRows().flatMap(row => row.sections);
  const inExceptions = subsection().split('\n')
    .filter(line => line.startsWith('- '))
    .flatMap(line => [...line.matchAll(/`([^`]+)`/g)].map(match => match[1]));
  assert.ok(inExceptions.length, 'no exception names a section');
  const parsed = parseSkill(skill);
  for (const name of new Set(['Opening', ...inTable, ...inExceptions])) sectionText(parsed, name);
  const paragraphs = name => sectionText(parsed, name).split('\n').slice(1).filter(line => line.trim());
  assert.equal(paragraphs('2. Test-first handoff').filter(line => line.startsWith('Assign a separate subagent')).length, 1);
  assert.match(paragraphs('Write and approve the spec').at(-1), /When the owner's answer to a later question adds work to the story/);
  assert.equal(paragraphs('5. Adversarial code review').filter(line => line.startsWith('Fix findings')).length, 1);
  assert.match(paragraphs('2. Test-first handoff')[0], /^The spec lives where/);
});

test('the Test author row is the sections the test author\'s kickoff names', () => {
  const author = roleRows().find(row => row.role === 'Test author');
  assert.ok(author, 'the table has no Test author row');
  assert.deepEqual(author.sections, testAuthorSections);
});

test('each role\'s sections stay within its size limit, and the check can fail', () => {
  const rows = roleRows();
  assert.deepEqual(rows.map(row => row.role).toSorted(), Object.keys(limits).toSorted());
  assert.deepEqual(oversized(rows, skill, limits), []);

  const opening = '\n# Skill\n\nIntro é.\n\n';
  const first = '## First\n\nOne.\n\n';
  const nested = '### Nested\n\nTwo.\n\n';
  const made = '---\nname: made-up\n---\n' + opening + first + nested + '## Last\n\nThree.\n';
  const role = [{ role: 'Made up', sections: ['Opening', 'First'] }];
  const size = Buffer.byteLength(opening + first);
  for (const text of [made, made.replace(/\n/g, '\r\n')]) {
    assert.deepEqual(oversized(role, text, { 'Made up': size }), []);
    assert.deepEqual(oversized(role, text, { 'Made up': size - 1 }),
      ['Made up: ' + size + ' bytes, over its limit of ' + (size - 1)]);
  }
});
