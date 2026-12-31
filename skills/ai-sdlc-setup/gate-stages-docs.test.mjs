import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const raw = path => {
  const url = new URL(path, root);
  return existsSync(url) ? readFileSync(url, 'utf8').replace(/\r\n/g, '\n') : '';
};
const setup = 'skills/ai-sdlc-setup/SKILL.md';
const lifecycle = 'skills/ai-sdlc/SKILL.md';
const numbered = (path, from, number) => raw(path).slice(raw(path).indexOf(from)).split('\n').find(line => line.startsWith(number + '. '))?.replace(/\s+/g, ' ') ?? '';
const section = (path, heading) => {
  const text = raw(path);
  const at = text.indexOf(heading);
  if (at < 0) return '';
  const rest = text.slice(at + heading.length);
  const next = rest.search(/\n## /);
  return (next < 0 ? rest : rest.slice(0, next)).replace(/\s+/g, ' ');
};

test('GSTAGE-1 criterion 6: repository question 1 is the Quick gate and question 4 is the Final gate', () => {
  const quick = numbered(setup, '### Repository, once per repository', 1);
  const final = numbered(setup, '### Repository, once per repository', 4);
  assert.match(quick, /^1\. \*\*Quick gate\.\*\*/);
  assert.match(final, /^4\. \*\*Final gate\.\*\*/);
  assert.match(quick, /`checks`/);
  assert.match(final, /`requiredPipelines`/);
  assert.match(final, /`checks`/);
  assert.match(final, /`checks` entries with stage `final`/);
});

test('GSTAGE-1 criterion 6: setup suggests checks only from what it finds, says so when a stage has none, and never invents a command', () => {
  const interview = section(setup, '## 2. Interview');
  for (const part of [/contribution guide/i, /pipeline files?/i, /test projects?/i, /where (it )?found/i, /suggested stage/i, /reason/i, /never invents? a command/i, /says so when a stage has none/i]) {
    assert.match(interview, part);
  }
});

test('GSTAGE-1 criterion 6: the setup skill saves checks once both questions are answered and offers the checks row when an answer changes', () => {
  const text = raw(setup).replace(/\s+/g, ' ');
  assert.match(text, /saves? `checks` once both (questions|answers)/i);
  const change = section(setup, '## Change an answer');
  assert.match(change, /\| (Quick gate|Gates|Checks)[^|]*\|[^|]*checks?/i);
  const verify = section(setup, '## 4. Verify');
  assert.match(verify, /each required gate and each check in `checks` once on the unchanged remote default branch/);
  assert.match(verify, /for a failing check, correct its command or drop the entry from `checks`, since a check cannot be `null`/);
});

test('GSTAGE-1 criterion 10: ai-sdlc section 0 lists the checks of the repository', () => {
  assert.match(section(lifecycle, '## 0. Preflight'), /\bchecks\b/);
});

test('GSTAGE-1 criterion 10: section 4 is the quick gate, runs the gates and quick checks, and its handoff names stage and head', () => {
  const four = section(lifecycle, '## 4. Required gates and mutation testing');
  assert.match(four, /quick gate/i);
  assert.match(four, /quick checks?/i);
  assert.match(four, /never (the )?final checks?/i);
  assert.match(four, /stage and head|stage, and the head|names? the stage/i);
});

test('GSTAGE-1 criterion 10: section 5 cites the quick gate result for the head under review', () => {
  assert.match(section(lifecycle, '## 5. Adversarial code review'), /quick gate/i);
});

test('GSTAGE-1 criterion 10: the Gates list says the final gate runs in publishing, after review, and keeps its pinned lines', () => {
  const gates = section(lifecycle, '## Gates');
  assert.match(gates, /The final gate runs in publishing, after review/);
  for (const pinned of [
    'The pull request is reported ready only after its required pipelines succeed on the current head.',
    'Model review waits for every required gate to pass and for killed or explained mutants on changed lines, except what `Checks by mode` skips.',
  ]) assert.ok(gates.includes(pinned), pinned);
});

test('GSTAGE-1 criterion 10: both plan-template skeletons name the local final checks in Test level, each as its exact command', () => {
  const text = raw('skills/ai-sdlc/references/plan-template.md');
  const levels = text.split('## Test level').slice(1).map(part => part.split('\n## ')[0].replace(/\s+/g, ' '));
  assert.equal(levels.length, 2);
  for (const level of levels) {
    assert.match(level, /local final checks?/i);
    assert.match(level, /exact command/i);
  }
});

test('GSTAGE-1 criterion 7: a spec that names no local final checks leaves the publisher every final check in the profile', () => {
  assert.match(raw('skills/pull-request/SKILL.md').replace(/\s+/g, ' '), /names? no local final checks[^.]*every final check in the profile/i);
});

test('GSTAGE-1 criterion 6: the change-the-answer table has no separate Required pipelines row, the Final gate row carries it', () => {
  const rows = raw(setup).split('\n').filter(line => line.startsWith('|'));
  assert.deepEqual(rows.filter(line => line.startsWith('| Required pipelines |')), []);
  assert.ok(rows.some(line => line.startsWith('| Final gate |') && line.includes('triggersOnlyOnDefaultBranch')));
});

const flatSetup = () => raw(setup).replace(/\s+/g, ' ');

test('PREFX-1 criterion 7: setup question 2 and the redo table cover a missing check tool', () => {
  const text = flatSetup();
  assert.ok(text.includes('For a gate or check the owner wants whose tool is not installed, ask whether to install it now with the suggested command from detection, use an alternative that is installed, or leave the gate out or drop the check from `checks`.'));
  assert.ok(text.includes("| Quick gate | Missing tools for that gate's tool and each new check's tool, and its run on the default branch; each new check's run on the default branch |"));
  assert.ok(text.includes("| Final gate | Missing tools for each new check's tool; each new check's run on the default branch; `triggersOnlyOnDefaultBranch` for each new pipeline |"));
});

test('PREFX-1 criterion 7: setup says the preflight check confirms the tool of each gate and each check', () => {
  const text = flatSetup();
  assert.ok(text.includes('confirms the tool of each gate and of each check in `checks` exists'));
  assert.ok(text.includes('a missing tool that a required gate or a check names'));
  assert.ok(text.includes('The check confirms the tool of each gate and check exists, not that it passes.'));
  assert.doesNotMatch(text, /confirms each gate's tool exists/);
  assert.ok(text.includes('or, for a gate, save it as `null`, or, for a check, drop it from `checks`.'));
});

test('PREFX-1 criterion 10: ADR 0014 says a required gate or a quick or final check makes a missing tool a problem', () => {
  const adr = raw('docs/adr/0014-what-preflight-treats-as-a-problem.md').replace(/\s+/g, ' ');
  assert.ok(adr.includes('A tool matters only when a required gate or a quick or final check names it; then the profile promises a check the machine cannot run, which is a problem.'));
  assert.doesNotMatch(adr, /A gate's tool matters only when a required gate names it/);
});

test('AGATE-1: AGENTS.md and ADR 0041 name the quick gate without --e2e', () => {
  const agents = raw('AGENTS.md').replace(/\s+/g, ' ');
  const adr = raw('docs/adr/0041-heavy-runs-share-two-slots-on-a-machine.md').replace(/\s+/g, ' ');
  assert.ok(agents.length > 0 && adr.length > 0);
  const oldGate = /`test` gate[^.]*`node affected-tests\.mjs --e2e`/;
  assert.doesNotMatch(agents, oldGate);
  assert.doesNotMatch(adr, oldGate);
  assert.ok(agents.includes("a story's quick `test` gate here is `node affected-tests.mjs`, never `node --test`; `node e2e/run.mjs` is a final check that runs in publishing, after review."));
  assert.ok(agents.includes('`--e2e` adds `node e2e/run.mjs` on the same rule'));
  assert.ok(adr.includes("Since GSTAGE-1 (#300), a story's quick `test` gate for this repository is `node affected-tests.mjs`, and `node e2e/run.mjs` is a final check that runs in publishing, after review."));
  assert.ok(adr.includes('CI still runs the whole of `node --test` and `node e2e/run.mjs` on every pull request (ADR 0040).'));
  assert.ok(agents.includes('`node affected-tests.mjs` prints a spec summary (`ℹ pass N`, `ℹ fail N`), not TAP'));
});
