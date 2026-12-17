import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { install } from '../../install.mjs';

const root = new URL('../../', import.meta.url);
const read = path => {
  const url = new URL(path, root);
  return existsSync(url) ? readFileSync(url, 'utf8').replace(/\r\n/g, '\n') : '';
};
const plain = text => text.replace(/`/g, '').replace(/\s+/g, ' ');
const lineOf = (path, start) => {
  const line = read(path).split('\n').find(each => each.startsWith(start));
  assert.ok(line, path + ' has no line starting ' + start);
  return plain(line);
};
const has = (text, ...phrases) => assert.deepEqual(phrases.filter(phrase => !text.includes(phrase)), [], 'missing from: ' + text.slice(0, 200));

const SKILL = 'skills/pull-request/SKILL.md';
const POINTER = "`pull-request` skill (`skills/pull-request/SKILL.md` in the factory checkout at the preflight check's `commandCenter.path`; on the GitHub Copilot app, the installed `pull-request` skill)";
const TABLE_POINTER = "pull-request skill (`skills/pull-request/SKILL.md` in the factory checkout at the preflight check's `commandCenter.path`; on the GitHub Copilot app, the installed pull-request skill)";
const rerunRule = () => {
  const text = read(SKILL);
  const start = text.indexOf('Rerun only a run on the current head');
  assert.notEqual(start, -1, SKILL + ' has no rerun rule');
  const end = text.indexOf('When the profile names Greptile', start);
  assert.notEqual(end, -1, 'the rerun rule does not come before the review bot paragraph');
  return text.slice(start, end).replace(/\s+/g, ' ');
};

test('the pull-request skill has frontmatter naming it and what Hawkeye uses it for', () => {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(read(SKILL))?.[1];
  assert.ok(front, SKILL + ' has no frontmatter');
  assert.match(front, /^name: pull-request$/m);
  const description = /^description: (.+)$/m.exec(front)?.[1] ?? '';
  for (const word of [/pull request/i, /pipeline/i, /rerun/i, /PR review/i, /Hawkeye/, /ai-sdlc/]) assert.match(description, word);
});

test('the pull-request skill opens by requiring the preflight, handover rule and Gates of ai-sdlc', () => {
  const opening = read(SKILL).replace(/^---\n[\s\S]*?\n---\n/, '').split(/\n\s*\n/).map(block => block.trim()).find(block => block && !block.startsWith('#')) ?? '';
  for (const word of [/phase 8/, /ai-sdlc/, /preflight/i, /handover/i, /## Gates/, /read/i]) assert.match(opening, word);
});

test('the pull-request skill keeps the Publishing and PR review sections with their steps', () => {
  const text = read(SKILL);
  const publishing = text.indexOf('### Publishing\n');
  const review = text.indexOf('### PR review\n');
  assert.ok(publishing !== -1 && review > publishing, 'the two sections are missing or out of order');
  assert.match(text.slice(publishing, review), /^1\. [\s\S]*^7\. Record `release-worker`, then `pr-opened`/m);
  assert.match(text.slice(review), /^1\. [\s\S]*^9\. Before the handoff/m);
});

test('the rerun rule follows the pipeline paragraph and says why only the current head is rerun', () => {
  has(read(SKILL).replace(/\s+/g, ' '), 'otherwise tell the owner it has not run. Rerun only a run on the current head: a rerun of an older head\'s run can cancel the current head\'s run through the workflow\'s concurrency group, and Hawkeye reads a cancelled job as failed.');
});

test('before a rerun the CI worker reads the PR head and the failed run head and workflow', () => {
  const rule = rerunRule();
  assert.match(rule, /On GitHub, before rerunning, read the PR's head/);
  has(rule, 'gh pr view <n> --json headRefOid', 'gh run view <id> --json headSha,workflowName,status,conclusion');
});

const azureRule = () => {
  const rule = rerunRule();
  const start = rule.indexOf('On Azure DevOps');
  assert.notEqual(start, -1, 'the rerun rule has no Azure DevOps steps');
  const end = rule.indexOf('On GitHub', start);
  return rule.slice(start, end === -1 ? undefined : end);
};

test('on Azure DevOps the rerun rule compares no commits and never reruns a build by id', () => {
  const rule = azureRule();
  assert.match(rule, /make no commit comparison/i);
  assert.match(rule, /never rerun a build by its id/i);
  assert.doesNotMatch(rerunRule(), /PR source commit/);
});

test('on Azure DevOps the worker requeues the failed pipeline Build policy evaluation', () => {
  const rule = azureRule();
  has(rule, 'az repos pr policy list --id <n>', '`Build`', '`evaluationId`', 'az repos pr policy queue --id <n> --evaluation-id <evaluationId>');
  assert.match(rule, /`Build`[^.]*evaluation[^.]*failed pipeline|failed pipeline[^.]*`Build`[^.]*evaluation/i);
});

test('on Azure DevOps the worker requeues only a rejected or broken evaluation', () => {
  const rule = azureRule();
  assert.match(rule, /only (when|if) (its|the) `status` is `rejected` or `broken`/i);
  assert.match(rule, /Otherwise[^.]*report[^.]*release/i);
});

test('on Azure DevOps the worker reads the PR head before and after requeuing and reports a moved head', () => {
  const rule = azureRule();
  has(rule, 'az repos pr show --id <n>', 'lastMergeSourceCommit');
  assert.match(rule, /before requeu/i);
  assert.match(rule, /again after|after requeu\w*[^.]*again/i);
  assert.match(rule, /moved[^.]*report|report[^.]*moved/i);
});

test('for an older head the worker reruns only a finished failed or cancelled run of the same workflow on the current head', () => {
  const rule = rerunRule();
  has(rule, 'older head', 'gh run list --commit <head> --workflow <name>');
  assert.match(rule, /same workflow/);
  assert.match(rule, /finished (as )?(failed|failure) or cancelled/);
  assert.match(rule, /Otherwise[^.]*report[^.]*link[^.]*none[^.]*release/i);
});

test('after rerunning the worker reads the PR head again and reports a moved head', () => {
  const rule = rerunRule();
  assert.match(rule, /After rerunning, read the PR's head again/);
  assert.match(rule, /If it (has )?moved, report/);
});

test('ai-sdlc phase 8 holds only the pointer to the pull-request skill', () => {
  const text = read('skills/ai-sdlc/SKILL.md');
  const start = text.indexOf('## 8. Pull request\n');
  const end = text.indexOf('## 9. Retro');
  assert.ok(start !== -1 && end > start, 'phase 8 or 9 heading is missing');
  const body = text.slice(start + '## 8. Pull request\n'.length, end).trim();
  assert.doesNotMatch(body, /^### (Publishing|PR review)/m);
  assert.equal(body.split(/\n\s*\n/).length, 1, 'phase 8 is not one paragraph');
  has(body, 'Hawkeye', '`pull-request` skill', SKILL, 'Publishing', 'PR review');
});

test('ai-sdlc Implement names the skill that holds Publishing step 3 for a returned story', () => {
  const line = read('skills/ai-sdlc/SKILL.md').split('\n').find(each => each.startsWith('A story returned from publishing, ci or merge with a merge conflict'));
  assert.ok(line, 'the merge conflict paragraph is missing');
  has(line, 'the way Publishing step 3 of the `pull-request` skill chose');
});

test('every Jarvis line saying ai-sdlc defines the phases names the pull-request skill', () => {
  for (const start of ['description:', 'Jarvis is the owner\'s coordinator', 'When a worker ends its turn']) {
    assert.match(lineOf('skills/jarvis/SKILL.md', start), /ai-sdlc(`)? and the pull-request skill it hands phase 8 to/, start);
  }
});

test('the Jarvis phase table and persona table send Hawkeye to the pull-request skill', () => {
  has(lineOf('skills/jarvis/SKILL.md', '| 8. Pull request |'), 'run "Publishing" in the pull-request skill');
  has(lineOf('skills/jarvis/SKILL.md', '| Hawkeye |'), 'pull-request');
});

test('the runbook kickoffs and pipeline rule point at the pull-request skill', () => {
  const runbook = 'skills/jarvis/RUNBOOK.md';
  assert.match(lineOf(runbook, '- Identity:'), /phase 8[^.]*pull-request skill/);
  has(lineOf(runbook, 'A review wake is'), 'run "PR review" in the pull-request skill');
  has(lineOf(runbook, '- **Required pipeline:**'), 'Publishing step 4 of the pull-request skill');
});

test('the runbook opening says the phases belong to ai-sdlc and the pull-request skill', () => {
  has(lineOf('skills/jarvis/RUNBOOK.md', 'How Jarvis runs stories'), 'the ai-sdlc skill and the pull-request skill it hands phase 8 to');
});

test('background Jarvis checks a phase 8 handoff against the pull-request skill', () => {
  assert.match(lineOf('skills/jarvis/BACKGROUND.md', '   - A handoff:'), /phase 8[^.]*pull-request skill/);
});

const jarvisFiles = ['skills/jarvis/SKILL.md', 'skills/jarvis/RUNBOOK.md', 'skills/jarvis/BACKGROUND.md'];

test('no Jarvis file still says "phase 8 of"', () => {
  assert.deepEqual(jarvisFiles.filter(file => plain(read(file)).includes('phase 8 of')), []);
});

test('each Jarvis file says where the pull-request skill file is', () => {
  for (const file of jarvisFiles) has(read(file), SKILL);
});

for (const [path, start] of [
  ['skills/ai-sdlc/SKILL.md', null],
  ['skills/jarvis/SKILL.md', '| 8. Pull request |'],
  ['skills/jarvis/RUNBOOK.md', '- Identity:'],
  ['skills/jarvis/RUNBOOK.md', 'A review wake is'],
  ['skills/jarvis/BACKGROUND.md', '   - A handoff:'],
]) {
  test(`${path} ${start?.trim() ?? 'phase 8'} points at the pull-request skill by the preflight path`, () => {
    const lines = read(path).split('\n');
    const line = start ? lines.find(each => each.startsWith(start)) : lines.slice(lines.indexOf('## 8. Pull request') + 1).find(each => each.trim());
    assert.ok(line, path + ' has no such line');
    has(line, start === '| 8. Pull request |' ? TABLE_POINTER : POINTER);
    assert.ok(!line.includes('commandCenterPath'), 'still mentions commandCenterPath: ' + line.slice(0, 200));
  });
}

for (const file of jarvisFiles) {
  test(file + ' staffs a CI rerun under the current-head rule', () => {
    assert.match(plain(read(file)), /staff a Hawkeye CI worker to rerun the check under the pull-request skill's rerun rule \(current head only\), report and release/i);
  });
}

test('AGENTS.md lists the pull-request skill among the files that restate how a phase ends', () => {
  has(lineOf('AGENTS.md', '- A change to how a phase ends'), SKILL);
});

test('the README skills table lists pull-request and says ai-sdlc hands phase 8 to it', () => {
  assert.ok(lineOf('README.md', '| `pull-request` |'));
  assert.match(lineOf('README.md', '| `ai-sdlc` |'), /pull-request/);
});

test('the console README persona map sends Hawkeye to the pull-request skill', () => {
  const line = read('mission-console/README.md').split('\n').find(each => each.includes('The persona map is in'));
  assert.ok(line, 'the persona map line is missing');
  assert.match(plain(line), /Hawkeye[^.]*pull-request/);
});

test('an install into a temporary home links the pull-request skill', t => {
  const temp = mkdtempSync(join(tmpdir(), 'factory-pull-request-'));
  const skillsDir = join(temp, 'repo', 'skills');
  const home = join(temp, 'home');
  const linked = [];
  t.after(() => {
    for (const path of linked) unlinkSync(path);
    rmSync(temp, { recursive: true, force: true });
  });
  cpSync(fileURLToPath(new URL('skills/', root)), skillsDir, { recursive: true });
  mkdirSync(join(home, '.claude'), { recursive: true });
  const results = install({ home, skillsDir, only: ['claude-code'] });
  linked.push(...results.filter(result => result.state === 'created').map(result => result.path));
  const result = results.find(each => each.skill === 'pull-request');
  assert.ok(result, 'the installer found no pull-request skill');
  assert.equal(result.state, 'created');
  assert.match(readFileSync(join(result.path, 'SKILL.md'), 'utf8'), /^name: pull-request\r?$/m);
});

test('the pull-request skill ships an openai.yaml that turns implicit invocation off', () => {
  const path = 'skills/pull-request/agents/openai.yaml';
  const text = read(path);
  assert.ok(text, path + ' is missing');
  const section = name => new RegExp(`^${name}:\n((?: .*(?:\n|$))*)`, 'm').exec(text)?.[1] ?? '';
  assert.match(section('interface'), /^  display_name: "[^"\n]+"$/m);
  assert.match(section('interface'), /^  short_description: "[^"\n]+"$/m);
  assert.match(section('policy'), /^  allow_implicit_invocation: false$/m);
});
