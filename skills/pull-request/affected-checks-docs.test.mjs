import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const collapse = text => text.replace(/\s+/g, ' ').trim();
const lifecycle = 'skills/ai-sdlc/SKILL.md';
const template = 'skills/ai-sdlc/references/plan-template.md';
const pullRequest = 'skills/pull-request/SKILL.md';
const guide = 'e2e/README.md';
const name = 'Affected final checks';

const block = (path, heading) => {
  const after = read(path).split('\n' + heading + '\n')[1];
  assert.ok(after, path + ' has no "' + heading + '" section');
  return after.split(/\n#{1,3} /)[0];
};
const rule = () => collapse(block(lifecycle, '### ' + name));
const says = (pattern, what) => assert.match(rule(), pattern, what);
const step = number => {
  const line = block(pullRequest, '### Publishing').split('\n').find(text => text.startsWith(number + '. '));
  assert.ok(line, 'Publishing step ' + number + ' is missing');
  return collapse(line);
};
const markdownFiles = dir => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(entry => {
  const path = dir + entry.name;
  if (entry.isDirectory()) return markdownFiles(path + '/');
  return path.endsWith('.md') ? [path] : [];
});

test('E2ENAR-1 criterion 2: the rule is one subsection under Gates', () => {
  const text = read(lifecycle);
  assert.equal(text.split('\n### ' + name + '\n').length - 1, 1, 'the subsection appears once');
  const gates = text.split('\n## Gates\n')[1].split('\n## ')[0];
  assert.ok(gates.includes('\n### ' + name + '\n'), 'the subsection is not under Gates');
});

test('E2ENAR-1 criterion 1: with required pipelines, the affected parts are chosen from the whole story diff', () => {
  says(/only when the profile lists required pipelines/i, 'narrowing needs required pipelines');
  says(/whole diff against (its|the) base|whole story diff against (its|the) base/i, 'the diff is the whole story diff');
  says(/parts? (are|is) what (its|the) command can run alone/i, 'what a part is');
  says(/the diff adds or changes it/i, 'a new or changed part is affected');
  says(/imports (one|a part) that is affected/i, 'an importer of an affected part is affected');
  says(/the diff changes behaviou?r it covers/i, 'a part covering changed behavior is affected');
});

test('E2ENAR-1 criterion 3: undetermined parts mean the full command, and the detail says why', () => {
  says(/full command when the affected parts cannot be determined/i, 'the fallback');
  says(/cannot run chosen parts/i, 'a command that cannot run parts');
  says(/shared file affects every part/i, 'a shared file');
  says(/what a changed file affects cannot be told/i, 'an unclear change');
  says(/the run was full and why/i, 'the reason for a full run');
});

test('E2ENAR-1 criterion 4: with no affected part nothing runs, and the detail says why', () => {
  says(/no part is affected, run nothing/i, 'nothing runs');
  says(/none ran and why/i, 'the reason for an empty run');
});

test('E2ENAR-1 criterion 5: without required pipelines each local final check runs its full command', () => {
  says(/without (them|required pipelines)[^.]*full command/i, 'the full command');
});

test('E2ENAR-1 criterion 6: the pr-opened detail names what ran on every publish', () => {
  says(/every publish, with or without required pipelines[^.]*`pr-opened`[^.]*detail/i, 'the detail applies on every publish');
  says(/which parts ran/i, 'the parts that ran');
});

test('E2ENAR-1 criterion 9: a failing part the story adds is the story\'s failure, with no rerun on the default branch', () => {
  says(/part the story adds that fails is the story's failure[^.]*(not rerun|no rerun|without (a )?rerun)/i, 'the added part');
});

test('E2ENAR-1: the rule is written for any repository', () => {
  assert.doesNotMatch(rule(), /e2e|end-to-end|scenarios\/|affected-tests|\.mjs|software-factory/);
});

test('E2ENAR-1 criterion 2: no other skill file restates the rule', () => {
  const others = markdownFiles('skills/').filter(path => path !== lifecycle);
  for (const path of others) {
    assert.doesNotMatch(collapse(read(path)), /narrowed to what the story changes|narrowed where the tool|imports (one|a part) that is affected|when the affected parts cannot be determined/i, path);
  }
  const outside = collapse(read(lifecycle).replace(block(lifecycle, '### ' + name), ''));
  assert.doesNotMatch(outside, /narrowed to what the story changes|imports (one|a part) that is affected|when the affected parts cannot be determined/i);
});

test('E2ENAR-1 criterion 2: the final gate bullet and the Preflight paragraph point to the rule', () => {
  const lines = read(lifecycle).split('\n');
  const gate = lines.find(line => line.startsWith('- The final gate runs in publishing'));
  assert.ok(gate, 'the final gate bullet is missing');
  assert.match(gate, /pipelines always run in full/);
  assert.ok(gate.includes(name), 'the final gate bullet does not name the subsection');
  const preflight = lines.find(line => line.includes('Use these values as given'));
  assert.ok(preflight, 'the Preflight paragraph is missing');
  assert.ok(preflight.includes(name), 'the Preflight paragraph does not name the subsection');
});

test('E2ENAR-1 criteria 1 and 2: Publishing step 4 chooses what each local final check runs by the rule', () => {
  const four = step(4);
  assert.ok(four.includes(name), 'step 4 does not name the subsection');
  assert.doesNotMatch(four, /run as given|in full|as the full command/);
  assert.match(four, /names no local final checks[^.]*every final check in the profile/);
});

test('E2ENAR-1 criterion 9: Publishing step 4 does not rerun on origin/main a part the story adds', () => {
  assert.match(step(4), /exists (there|on (unchanged )?`origin\/main`)|the story adds|an added (one|part)/i);
  const routes = step(4).split(/(?<=\.) /).filter(sentence => sentence.includes('`return-to-build`'));
  assert.ok(routes.some(sentence => /the story add(s|ed)|an added (one|part)/i.test(sentence)), 'an added failing part has no route back to build');
});

test('E2ENAR-1: Publishing step 4 reruns the failed command when the failure names no part', () => {
  assert.ok(step(4).includes('rerun it on unchanged `origin/main`: only the failed parts, or, when the failure names no part, the command that failed.'));
});

test('E2ENAR-1 criterion 9: Publishing step 4 leaves the parts the story adds out of the rerun', () => {
  assert.ok(step(4).includes('Leave out of the rerun any part the story adds.'));
});

test('E2ENAR-1 criterion 9: Publishing step 4 returns to build when the rerun passes or only parts the story adds failed or would run', () => {
  assert.ok(step(4).includes("If it passes there, or only parts the story adds failed or would run, the failure is the story's: record `release-worker`, then `return-to-build` with the output, and end the turn."));
});

test('E2ENAR-1 criterion 6: Publishing step 7 puts the detail the rule asks for on pr-opened', () => {
  const seven = step(7);
  assert.ok(seven.includes(name), 'step 7 does not name the subsection');
  assert.match(seven, /`detail`/);
});

test('E2ENAR-1 criterion 2: both plan skeletons name the full command and point to the rule', () => {
  const levels = read(template).split('## Test level').slice(1).map(part => collapse(part.split('\n## ')[0]));
  assert.equal(levels.length, 2);
  for (const level of levels) {
    assert.ok(level.includes(name), 'a Test level does not name the subsection');
    assert.doesNotMatch(level, /narrowed to|narrowed where|only when the profile lists required pipelines/);
  }
});

test('E2ENAR-1 criterion 8: e2e/README.md says which scenarios a story affects', () => {
  const lines = block(guide, '## Which scenarios a story affects').split('\n').filter(Boolean);
  const text = collapse(lines.join('\n'));
  const line = (what, ...parts) => assert.ok(lines.some(entry => parts.every(part => part.test(entry))), what);
  assert.match(text, /e2e\/scenarios\//);
  assert.match(text, /in-app-story-to-merge/);
  assert.match(text, /node e2e\/run\.mjs --list/);
  assert.match(text, /node e2e\/run\.mjs <scenario \.\.\.>/);
  line('the shared files affect every scenario', /run\.mjs/, /rig\.mjs/, /daemon\.mjs/, /scripted\.mjs/, /gh-stand-in\.mjs/, /every scenario/);
  line('in-app.mjs affects the app scenario', /in-app\.mjs/, /in-app-story-to-merge/);
});

test('E2ENAR-1 criterion 8: e2e/README.md names every scenario that imports another', () => {
  const lines = block(guide, '## Which scenarios a story affects').split('\n');
  const importers = readdirSync(new URL('e2e/scenarios/', root)).filter(file => file.endsWith('.mjs')).flatMap(file =>
    [...read('e2e/scenarios/' + file).matchAll(/^import [^\n]* from '\.\/([\w-]+)\.mjs';$/gm)].map(match => [file.slice(0, -4), match[1]]));
  assert.ok(importers.length > 0);
  for (const [importer, imported] of importers) {
    assert.ok(lines.some(line => line.includes('`' + importer + '` imports `' + imported + '`')), importer + ' imports ' + imported);
  }
});
