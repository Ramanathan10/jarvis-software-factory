import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, closeSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { harnesses } from './adapters/harnesses.mjs';
import { notGit } from './git-checkout.mjs';
import * as installer from './install.mjs';
import { npmClaude, npmCodex, npmPrefix } from './adapters/npm-shim-fixture.mjs';

const { install } = installer;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'factory-install-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const skillsDir = join(root, 'repo', 'skills');
  mkdirSync(join(home, '.claude'), { recursive: true });
  mkdirSync(join(skillsDir, 'jarvis'), { recursive: true });
  mkdirSync(join(skillsDir, 'notes'));
  writeFileSync(join(skillsDir, 'jarvis', 'SKILL.md'), '# Jarvis');
  return { root, home, skillsDir };
}

const states = results => results.map(result => [result.harness, result.skill, result.state]);

const installScript = fileURLToPath(new URL('./install.mjs', import.meta.url));
function isolatedEnv(home, extra = {}) {
  const env = { USERPROFILE: home, HOME: home, PATH: join(dirname(home), 'no-programs'), ...extra };
  for (const key of ['SystemRoot', 'windir', 'TEMP', 'TMP']) if (process.env[key]) env[key] = process.env[key];
  return env;
}
function cliWith(home, extra, ...args) {
  const env = isolatedEnv(home, extra);
  try {
    return { status: 0, output: execFileSync(process.execPath, [installScript, ...args], { encoding: 'utf8', env }) };
  } catch (error) {
    return { status: error.status, output: error.stdout };
  }
}
const cli = (home, ...args) => cliWith(home, {}, ...args);

const backups = (home, folder, stamp, ...rest) => join(home, folder, 'ai-sdlc-backups', String(stamp), ...rest);
const everything = home => readdirSync(home, { recursive: true }).sort();
const leftovers = folder => readdirSync(folder).filter(name => name.includes('.bak-'));
const copilot = (home, skillsDir, options = {}) => install({ home, skillsDir, only: ['copilot'], ...options });
const row = (results, skill) => results.find(result => result.skill === skill);

function copilotFixture(t) {
  const made = fixture(t);
  mkdirSync(join(made.skillsDir, 'grill-me'));
  writeFileSync(join(made.skillsDir, 'grill-me', 'SKILL.md'), '# Grill');
  mkdirSync(join(made.home, '.copilot'));
  return made;
}

function mine(path, text = '# Mine') {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'SKILL.md'), text);
}

function printedPath(output, prefix) {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = new RegExp(escaped + '\\S*').exec(output);
  return found?.[0].replace(/[.,;:]+$/, '');
}

test('skills are linked only into harnesses that are installed, and a second run changes nothing', t => {
  const { home, skillsDir } = fixture(t);
  assert.deepEqual(states(install({ home, skillsDir })), [['Claude Code', 'jarvis', 'created']]);
  const link = join(home, '.claude', 'skills', 'jarvis');
  assert.equal(realpathSync(link), realpathSync(join(skillsDir, 'jarvis')));
  assert.deepEqual(states(install({ home, skillsDir })), [['Claude Code', 'jarvis', 'linked']]);
});

test('a named harness is set up even when it is not installed', t => {
  const { home, skillsDir } = fixture(t);
  assert.deepEqual(states(install({ home, skillsDir, only: ['codex'] })), [['Codex', 'jarvis', 'created']]);
  assert.ok(existsSync(join(home, '.agents', 'skills', 'jarvis', 'SKILL.md')));
});

test('checking reports a missing link without creating it', t => {
  const { home, skillsDir } = fixture(t);
  assert.deepEqual(states(install({ home, skillsDir, write: false })), [['Claude Code', 'jarvis', 'missing']]);
  assert.equal(existsSync(join(home, '.claude', 'skills')), false);
});

test('a skill that is already there is left alone and reported as blocked, saying what it is', t => {
  const { root, home, skillsDir } = fixture(t);
  const existing = join(home, '.claude', 'skills', 'jarvis');
  mkdirSync(existing, { recursive: true });
  writeFileSync(join(existing, 'SKILL.md'), '# Mine');
  const [result] = install({ home, skillsDir });
  assert.deepEqual([result.state, result.existing], ['blocked', 'a folder of its own']);
  assert.equal(readFileSync(join(existing, 'SKILL.md'), 'utf8'), '# Mine');

  const other = join(root, 'other-repo', 'jarvis');
  mkdirSync(other, { recursive: true });
  mkdirSync(join(home, '.agents', 'skills'), { recursive: true });
  symlinkSync(other, join(home, '.agents', 'skills', 'jarvis'), 'junction');
  const [codex] = install({ home, skillsDir, only: ['codex'] });
  assert.equal(codex.state, 'blocked');
  assert.equal(codex.existing, 'a link to ' + realpathSync(other));
});

test('replacing moves what blocks a skill into the harness backup folder and links this repository\'s one', t => {
  const { home, skillsDir } = fixture(t);
  const existing = join(home, '.claude', 'skills', 'jarvis');
  mine(existing);
  assert.deepEqual(states(install({ home, skillsDir, replace: true, write: false })), [['Claude Code', 'jarvis', 'blocked']]);
  assert.equal(existsSync(join(home, '.claude', 'ai-sdlc-backups')), false);
  const results = install({ home, skillsDir, replace: true, stamp: 7 });
  assert.deepEqual(states(results), [['Claude Code', 'jarvis', 'replaced']]);
  const moved = backups(home, '.claude', 7, 'skills', 'jarvis');
  assert.equal(results[0].movedTo, moved);
  assert.equal(realpathSync(existing), realpathSync(join(skillsDir, 'jarvis')));
  assert.equal(readFileSync(join(moved, 'SKILL.md'), 'utf8'), '# Mine');
  assert.deepEqual(leftovers(join(home, '.claude', 'skills')), []);
  assert.deepEqual(states(install({ home, skillsDir, replace: true })), [['Claude Code', 'jarvis', 'linked']]);
});

test('replacing for Codex moves what blocks a skill under the .agents folder', t => {
  const { home, skillsDir } = fixture(t);
  mine(join(home, '.agents', 'skills', 'jarvis'));
  const [result] = install({ home, skillsDir, only: ['codex'], replace: true, stamp: 8 });
  assert.equal(result.state, 'replaced');
  assert.equal(result.movedTo, backups(home, '.agents', 8, 'skills', 'jarvis'));
  assert.equal(readFileSync(join(result.movedTo, 'SKILL.md'), 'utf8'), '# Mine');
  assert.equal(existsSync(join(home, '.codex')), false);
});

test('replacing from the command names the real folder the skill went to and prints no placeholder', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  mine(join(home, '.claude', 'skills', 'jarvis'));
  const { status, output } = cli(home, '--replace', 'claude-code');
  assert.equal(status, 0);
  assert.doesNotMatch(output, /bak-<time>/);
  const printed = printedPath(output, join(home, '.claude', 'ai-sdlc-backups'));
  assert.ok(printed, output);
  assert.match(printed, /skills[\\/]jarvis$/);
  assert.equal(readFileSync(join(printed, 'SKILL.md'), 'utf8'), '# Mine');
});

test('the command fails when a skill is blocked, and succeeds once it is replaced', t => {
  const { home, skillsDir } = fixture(t);
  const existing = join(home, '.claude', 'skills', 'jarvis');
  mkdirSync(existing, { recursive: true });
  writeFileSync(join(existing, 'SKILL.md'), '# Mine');
  const run = (...args) => cli(home, ...args, 'claude-code');
  const blocked = run('--check');
  assert.equal(blocked.status, 1);
  assert.match(blocked.output, /NOT INSTALLED: jarvis\..*is a folder of its own/);
  assert.match(blocked.output, /node install\.mjs --replace/);
  assert.match(blocked.output, /ai-sdlc-backups/);
  assert.doesNotMatch(blocked.output, /bak-<time>/);
  assert.equal(run().status, 1);
  assert.equal(run('--bogus').status, 1);
});

test('a skills folder that is itself a link is left alone', t => {
  const { root, home, skillsDir } = fixture(t);
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(home, '.claude', 'skills'), 'junction');
  assert.deepEqual(install({ home, skillsDir }).map(result => result.state), ['folder-is-link']);
  assert.equal(existsSync(join(elsewhere, 'jarvis')), false);
});

test('a harness that needs copies gets the skills and a Command Center extension that runs on its own', async t => {
  const { home, skillsDir } = fixture(t);
  mkdirSync(join(home, '.copilot'));
  const copilot = () => install({ home, skillsDir }).filter(result => result.harness === 'GitHub Copilot app');
  assert.deepEqual(states(copilot()), [['GitHub Copilot app', 'extension', 'copied'], ['GitHub Copilot app', 'jarvis', 'copied']]);
  assert.equal(readFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), 'utf8'), '# Jarvis');
  const extension = join(home, '.copilot', 'extensions', 'ai-sdlc-console');
  for (const file of ['extension.mjs', 'command-center/console-service.mjs', 'mission-console/jarvis.mjs', 'readiness-sync/check-story.mjs']) {
    assert.ok(existsSync(join(extension, file)), file);
  }
  const { loadAdapters } = await import(pathToFileURL(join(extension, 'command-center', 'serve.mjs')).href);
  assert.ok(loadAdapters().has('claude code'));
});

test('copying again with nothing changed leaves every copy current and writes nothing anywhere', t => {
  const { home, skillsDir } = copilotFixture(t);
  const first = copilot(home, skillsDir, { stamp: 1 });
  assert.deepEqual(first.map(result => result.state), ['copied', 'copied', 'copied']);
  assert.equal(first.some(result => 'movedTo' in result), false);
  const before = everything(home);
  const second = copilot(home, skillsDir, { stamp: 2 });
  assert.deepEqual(states(second), [['GitHub Copilot app', 'extension', 'current'], ['GitHub Copilot app', 'grill-me', 'current'], ['GitHub Copilot app', 'jarvis', 'current']]);
  assert.equal(second.some(result => 'movedTo' in result), false);
  assert.deepEqual(everything(home), before);
  assert.deepEqual(leftovers(join(home, '.copilot', 'skills')), []);
  assert.deepEqual(leftovers(join(home, '.copilot', 'extensions')), []);
  assert.equal(existsSync(join(home, '.copilot', 'ai-sdlc-backups')), false);
});

test('the command reports copies as current on the second run and changes nothing', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  mkdirSync(join(home, '.copilot'), { recursive: true });
  const first = cli(home, 'copilot');
  assert.equal(first.status, 0);
  assert.match(first.output, /GitHub Copilot app: \d+ copied/);
  const before = everything(home);
  const second = cli(home, 'copilot');
  assert.equal(second.status, 0);
  assert.match(second.output, /GitHub Copilot app: \d+ current/);
  assert.doesNotMatch(second.output, /copied|updated|moved/);
  assert.deepEqual(everything(home), before);
});

test('a copy that differs is moved to the harness backup folder, reported as updated, and named', t => {
  const { home, skillsDir } = copilotFixture(t);
  mine(join(home, '.copilot', 'skills', 'grill-me'), '# The owner\'s own');
  const results = copilot(home, skillsDir, { stamp: 5 });
  assert.deepEqual(states(results), [['GitHub Copilot app', 'extension', 'copied'], ['GitHub Copilot app', 'grill-me', 'updated'], ['GitHub Copilot app', 'jarvis', 'copied']]);
  const moved = backups(home, '.copilot', 5, 'skills', 'grill-me');
  assert.equal(row(results, 'grill-me').movedTo, moved);
  assert.equal(readFileSync(join(moved, 'SKILL.md'), 'utf8'), '# The owner\'s own');
  assert.equal(readFileSync(join(home, '.copilot', 'skills', 'grill-me', 'SKILL.md'), 'utf8'), '# Grill');
  assert.equal('movedTo' in row(results, 'jarvis'), false);
  assert.deepEqual(leftovers(join(home, '.copilot', 'skills')), []);
  assert.deepEqual(readdirSync(join(home, '.copilot', 'ai-sdlc-backups', '5')), ['skills']);
});

test('the command prints the real path of each folder it moved', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  mine(join(home, '.copilot', 'skills', 'grill-me'), '# The owner\'s own');
  const { status, output } = cli(home, 'copilot');
  assert.equal(status, 0);
  assert.match(output, /GitHub Copilot app: .*\b1 updated\b/);
  const printed = printedPath(output, join(home, '.copilot', 'ai-sdlc-backups'));
  assert.ok(printed, output);
  assert.match(printed, /skills[\\/]grill-me$/);
  assert.equal(readFileSync(join(printed, 'SKILL.md'), 'utf8'), '# The owner\'s own');
  assert.doesNotMatch(output, /bak-<time>/);
});

test('an installed copy with an extra file is updated, and the extra file stays in the backup only', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  const installed = join(home, '.copilot', 'skills', 'jarvis');
  writeFileSync(join(installed, 'extra.md'), 'only here');
  const results = copilot(home, skillsDir, { stamp: 2 });
  assert.equal(row(results, 'jarvis').state, 'updated');
  assert.equal(row(results, 'grill-me').state, 'current');
  assert.equal(readFileSync(join(backups(home, '.copilot', 2, 'skills', 'jarvis'), 'extra.md'), 'utf8'), 'only here');
  assert.equal(existsSync(join(installed, 'extra.md')), false);
  assert.equal(readFileSync(join(installed, 'SKILL.md'), 'utf8'), '# Jarvis');
});

test('a skill whose source changed is updated and the previous copy is kept', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  writeFileSync(join(skillsDir, 'jarvis', 'SKILL.md'), '# Jarvis v2');
  const results = copilot(home, skillsDir, { stamp: 2 });
  assert.deepEqual(results.map(result => result.state), ['current', 'current', 'updated']);
  assert.equal(readFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), 'utf8'), '# Jarvis v2');
  assert.equal(readFileSync(join(backups(home, '.copilot', 2, 'skills', 'jarvis'), 'SKILL.md'), 'utf8'), '# Jarvis');
  assert.deepEqual(leftovers(join(home, '.copilot', 'skills')), []);
});

for (const part of ['extension.mjs', join('command-center', 'console-service.mjs'), join('mission-console', 'jarvis.mjs'), join('readiness-sync', 'check-story.mjs'), join('adapters', 'harnesses.mjs')]) {
  test('an extension copy that differs in ' + part + ' is updated and backed up', t => {
    const { home, skillsDir } = copilotFixture(t);
    copilot(home, skillsDir, { stamp: 1 });
    const installed = join(home, '.copilot', 'extensions', 'ai-sdlc-console');
    const edited = join(installed, part);
    const original = readFileSync(edited, 'utf8');
    writeFileSync(edited, original + '\n// edited');
    const results = copilot(home, skillsDir, { stamp: 2 });
    assert.equal(row(results, 'extension').state, 'updated');
    assert.equal(row(results, 'extension').movedTo, backups(home, '.copilot', 2, 'extensions', 'ai-sdlc-console'));
    assert.equal(readFileSync(join(row(results, 'extension').movedTo, part), 'utf8'), original + '\n// edited');
    assert.equal(readFileSync(edited, 'utf8'), original);
    assert.deepEqual(leftovers(join(home, '.copilot', 'extensions')), []);
    assert.equal(copilot(home, skillsDir, { stamp: 3 }).every(result => result.state === 'current'), true);
  });
}

test('an extension copy that has lost a part, or gained a file, is updated', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  const installed = join(home, '.copilot', 'extensions', 'ai-sdlc-console');
  rmSync(join(installed, 'readiness-sync'), { recursive: true });
  assert.equal(row(copilot(home, skillsDir, { stamp: 2 }), 'extension').state, 'updated');
  writeFileSync(join(installed, 'mission-console', 'stray.txt'), 'x');
  assert.equal(row(copilot(home, skillsDir, { stamp: 3 }), 'extension').state, 'updated');
  assert.equal(existsSync(join(installed, 'mission-console', 'stray.txt')), false);
});

test('a change to a part of the extension in this repository updates the installed one', t => {
  const { root, home, skillsDir } = copilotFixture(t);
  const repoDir = join(root, 'repo');
  const here = fileURLToPath(new URL('.', import.meta.url));
  for (const part of ['command-center', 'mission-console', 'readiness-sync', 'adapters']) cpSync(join(here, part), join(repoDir, part), { recursive: true });
  copilot(home, skillsDir, { repoDir, stamp: 1 });
  assert.equal(copilot(home, skillsDir, { repoDir, stamp: 2 }).every(result => result.state === 'current'), true);
  writeFileSync(join(repoDir, 'readiness-sync', 'check-story.mjs'), '\n// changed upstream', { flag: 'a' });
  const results = copilot(home, skillsDir, { repoDir, stamp: 3 });
  assert.equal(row(results, 'extension').state, 'updated');
  assert.equal(row(results, 'extension').movedTo, backups(home, '.copilot', 3, 'extensions', 'ai-sdlc-console'));
});

test('a write run moves earlier .bak- folders of shipped skills out of the scanned folders and names each', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  const skills = join(home, '.copilot', 'skills');
  const extensions = join(home, '.copilot', 'extensions');
  mine(join(skills, 'jarvis.bak-123'), '# old jarvis');
  mine(join(skills, 'grill-me.bak-99'), '# old grill');
  mkdirSync(join(extensions, 'ai-sdlc-console.bak-123'));
  writeFileSync(join(extensions, 'ai-sdlc-console.bak-123', 'extension.mjs'), '// old');
  for (const name of ['my-skill.bak-1', 'jarvis.bak-old', 'jarvis.bak-', 'notes.bak-1']) mine(join(skills, name));
  mkdirSync(join(extensions, 'other.bak-1'));

  const results = copilot(home, skillsDir, { stamp: 9 });
  const movedRows = results.filter(result => result.state === 'moved');
  assert.deepEqual(movedRows.map(result => result.skill).sort(), ['ai-sdlc-console.bak-123', 'grill-me.bak-99', 'jarvis.bak-123']);
  assert.deepEqual(movedRows.map(result => result.harness), ['GitHub Copilot app', 'GitHub Copilot app', 'GitHub Copilot app']);
  const at = name => movedRows.find(result => result.skill === name);
  assert.equal(at('jarvis.bak-123').path, join(skills, 'jarvis.bak-123'));
  assert.equal(at('jarvis.bak-123').movedTo, backups(home, '.copilot', 9, 'skills', 'jarvis.bak-123'));
  assert.equal(at('ai-sdlc-console.bak-123').path, join(extensions, 'ai-sdlc-console.bak-123'));
  assert.equal(at('ai-sdlc-console.bak-123').movedTo, backups(home, '.copilot', 9, 'extensions', 'ai-sdlc-console.bak-123'));
  assert.equal(readFileSync(join(at('jarvis.bak-123').movedTo, 'SKILL.md'), 'utf8'), '# old jarvis');
  assert.equal(readFileSync(join(at('ai-sdlc-console.bak-123').movedTo, 'extension.mjs'), 'utf8'), '// old');
  assert.deepEqual(leftovers(skills).sort(), ['jarvis.bak-', 'jarvis.bak-old', 'my-skill.bak-1', 'notes.bak-1']);
  assert.deepEqual(leftovers(extensions), ['other.bak-1']);
  assert.equal(results.filter(result => result.state !== 'moved').every(result => result.state === 'current'), true);
});

test('a link harness run moves earlier .bak- folders of shipped skills too', t => {
  const { home, skillsDir } = fixture(t);
  install({ home, skillsDir });
  const skills = join(home, '.claude', 'skills');
  mine(join(skills, 'jarvis.bak-123'), '# old jarvis');
  mine(join(skills, 'jarvis.bak-old'));
  const results = install({ home, skillsDir, stamp: 4 });
  const moved = results.filter(result => result.state === 'moved');
  assert.deepEqual(moved.map(result => [result.skill, result.path, result.movedTo]), [['jarvis.bak-123', join(skills, 'jarvis.bak-123'), backups(home, '.claude', 4, 'skills', 'jarvis.bak-123')]]);
  assert.deepEqual(leftovers(skills), ['jarvis.bak-old']);
  assert.equal(readFileSync(join(moved[0].movedTo, 'SKILL.md'), 'utf8'), '# old jarvis');
});

test('the command says how many earlier backups it moved and where', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  mine(join(home, '.claude', 'skills', 'jarvis.bak-1'));
  mine(join(home, '.claude', 'skills', 'jarvis.bak-2'));
  const { status, output } = cli(home, 'claude-code');
  assert.equal(status, 0);
  assert.match(output, /\b2 moved\b/);
  assert.match(output, /jarvis\.bak-1/);
  assert.ok(printedPath(output, join(home, '.claude', 'ai-sdlc-backups')), output);
  assert.deepEqual(leftovers(join(home, '.claude', 'skills')), []);
});

test('checking changes nothing: equal copies are current, differing ones outdated, earlier backups are counted', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  const skills = join(home, '.copilot', 'skills');
  writeFileSync(join(skills, 'jarvis', 'SKILL.md'), '# Changed');
  mine(join(skills, 'grill-me.bak-5'));
  mkdirSync(join(home, '.copilot', 'extensions', 'ai-sdlc-console.bak-5'));
  const before = everything(home);
  const results = copilot(home, skillsDir, { write: false, stamp: 2 });
  assert.deepEqual(results.filter(result => result.state !== 'old-backup').map(result => [result.skill, result.state]), [['extension', 'current'], ['grill-me', 'current'], ['jarvis', 'outdated']]);
  assert.deepEqual(results.filter(result => result.state === 'old-backup').map(result => result.skill).sort(), ['ai-sdlc-console.bak-5', 'grill-me.bak-5']);
  assert.equal(results.some(result => 'movedTo' in result), false);
  assert.deepEqual(everything(home), before);
});

test('the command exits cleanly when checking finds an outdated copy, and counts earlier backups without moving them', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  assert.equal(cli(home, 'copilot').status, 0);
  const skills = join(home, '.copilot', 'skills');
  writeFileSync(join(skills, 'jarvis', 'SKILL.md'), '# Changed');
  mine(join(skills, 'grill-me.bak-5'));
  mine(join(skills, 'jarvis.bak-6'));
  const before = everything(home);
  const { status, output } = cli(home, '--check', 'copilot');
  assert.equal(status, 0);
  assert.match(output, /GitHub Copilot app: .*\b\d+ current\b/);
  assert.match(output, /\b1 outdated\b/);
  assert.match(output, /\b2 old backups\b/);
  assert.deepEqual(everything(home), before);
});

test('a copy kept for the owner stays kept', t => {
  const { home, skillsDir } = copilotFixture(t);
  mkdirSync(join(skillsDir, 'diagram-design'));
  writeFileSync(join(skillsDir, 'diagram-design', 'SKILL.md'), '# Shipped');
  mine(join(home, '.copilot', 'skills', 'diagram-design'));
  const results = copilot(home, skillsDir, { stamp: 3 });
  assert.equal(row(results, 'diagram-design').state, 'kept');
  assert.equal('movedTo' in row(results, 'diagram-design'), false);
  assert.equal(readFileSync(join(home, '.copilot', 'skills', 'diagram-design', 'SKILL.md'), 'utf8'), '# Mine');
  assert.equal(existsSync(join(home, '.copilot', 'ai-sdlc-backups')), false);
  assert.equal(row(copilot(home, skillsDir, { write: false }), 'diagram-design').state, 'kept');
});

test('a backup folder that is a link stops every move for that harness and writes nothing through it', t => {
  const { root, home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  const installed = join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md');
  writeFileSync(installed, '# The owner\'s edit');
  const outside = join(root, 'outside');
  mkdirSync(outside);
  const link = join(home, '.copilot', 'ai-sdlc-backups');
  symlinkSync(outside, link, 'junction');
  mine(join(home, '.copilot', 'skills', 'grill-me.bak-5'));
  const results = copilot(home, skillsDir, { stamp: 2 });
  assert.deepEqual(results.filter(result => result.state === 'backup-is-link').map(result => result.path), [link]);
  assert.equal(readFileSync(installed, 'utf8'), '# The owner\'s edit');
  assert.equal(row(results, 'grill-me').state, 'current');
  assert.equal(row(results, 'extension').state, 'current');
  assert.equal(results.some(result => ['moved', 'updated'].includes(result.state)), false);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(existsSync(join(home, '.copilot', 'skills', 'grill-me.bak-5')), true);
});

test('the command fails and names a backup folder that is a link', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  assert.equal(cli(home, 'copilot').status, 0);
  writeFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), '# The owner\'s edit');
  const outside = join(root, 'outside');
  mkdirSync(outside);
  const link = join(home, '.copilot', 'ai-sdlc-backups');
  symlinkSync(outside, link, 'junction');
  const { status, output } = cli(home, 'copilot');
  assert.equal(status, 1);
  assert.ok(output.includes(link), output);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(readFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), 'utf8'), '# The owner\'s edit');
});

test('a link backup folder does not stop a harness that needs no move', t => {
  const { root, home, skillsDir } = copilotFixture(t);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(home, '.copilot', 'ai-sdlc-backups'), 'junction');
  const results = copilot(home, skillsDir, { stamp: 1 });
  assert.deepEqual(results.map(result => result.state), ['copied', 'copied', 'copied']);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(lstatSync(join(home, '.copilot', 'ai-sdlc-backups')).isSymbolicLink(), true);
});

test('a backup folder for the same stamp that already exists is left alone and a fresh one is used', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  writeFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), '# The owner\'s edit');
  const taken = backups(home, '.copilot', 7, 'skills', 'jarvis');
  mine(taken, '# From an earlier run');
  const results = copilot(home, skillsDir, { stamp: 7 });
  const moved = backups(home, '.copilot', '7-2', 'skills', 'jarvis');
  assert.equal(row(results, 'jarvis').state, 'updated');
  assert.equal(row(results, 'jarvis').movedTo, moved);
  assert.equal(readFileSync(join(moved, 'SKILL.md'), 'utf8'), '# The owner\'s edit');
  assert.equal(readFileSync(join(taken, 'SKILL.md'), 'utf8'), '# From an earlier run');
});

test('every move in one run shares one backup folder, the first free one', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  writeFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), '# Edit');
  writeFileSync(join(home, '.copilot', 'extensions', 'ai-sdlc-console', 'extension.mjs'), '// Edit');
  mine(join(home, '.copilot', 'skills', 'grill-me.bak-3'));
  mkdirSync(backups(home, '.copilot', 7), { recursive: true });
  mkdirSync(backups(home, '.copilot', '7-2'), { recursive: true });
  const results = copilot(home, skillsDir, { stamp: 7 });
  const used = results.filter(result => result.movedTo).map(result => result.movedTo);
  assert.equal(used.length, 3);
  for (const path of used) assert.equal(path.startsWith(join(home, '.copilot', 'ai-sdlc-backups', '7-3')), true, path);
  assert.deepEqual(readdirSync(backups(home, '.copilot', 7)), []);
  assert.deepEqual(readdirSync(backups(home, '.copilot', '7-2')), []);
});

test('nothing in the repository tells the owner to look for a .bak-<time> folder beside the skills', () => {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const read = (...path) => readFileSync(join(here, ...path), 'utf8');
  const adr = readdirSync(join(here, 'docs', 'adr')).find(name => name.startsWith('0008-'));
  for (const text of [read('install.mjs'), read('AGENTS.md'), read('README.md'), read('docs', 'adr', adr)]) assert.doesNotMatch(text, /bak-<time>/);
  for (const text of [read('README.md'), read('docs', 'adr', adr)]) assert.match(text, /ai-sdlc-backups/);
  assert.ok(read('README.md').includes('`~/.copilot/ai-sdlc-backups/<time>/<skills\\|extensions>/<name>`'));
  for (const file of ['README.md', 'AGENTS.md']) {
    const cells = line => line.replaceAll('\\|', '').split('|').length;
    let width = 0;
    for (const line of read(file).split('\n')) {
      if (!line.startsWith('|')) width = 0;
      else {
        width ||= cells(line);
        assert.equal(cells(line), width, line.slice(0, 80));
      }
    }
  }
});

test('a copied skill the owner customizes is kept, and checking changes nothing', t => {
  const { home, skillsDir } = fixture(t);
  mkdirSync(join(skillsDir, 'diagram-design'));
  writeFileSync(join(skillsDir, 'diagram-design', 'SKILL.md'), '# Shipped');
  const mine = join(home, '.copilot', 'skills', 'diagram-design');
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, 'SKILL.md'), '# Mine');
  assert.deepEqual(states(install({ home, skillsDir, only: ['copilot'], write: false })),
    [['GitHub Copilot app', 'extension', 'missing'], ['GitHub Copilot app', 'diagram-design', 'kept'], ['GitHub Copilot app', 'jarvis', 'missing']]);
  assert.equal(existsSync(join(home, '.copilot', 'extensions')), false);
  install({ home, skillsDir, only: ['copilot'] });
  assert.equal(readFileSync(join(mine, 'SKILL.md'), 'utf8'), '# Mine');
});

test('skills copied for a harness find the Command Center in the extension folder beside them', t => {
  const { home } = fixture(t);
  install({ home, only: ['copilot'] });
  const copied = join(home, '.copilot', 'skills', 'ai-sdlc-setup', 'scripts', 'preflight.mjs');
  const facts = JSON.parse(execFileSync(process.execPath, [copied, 'detect', home], { encoding: 'utf8' }));
  assert.equal(realpathSync(facts.commandCenterPath), realpathSync(join(home, '.copilot', 'extensions', 'ai-sdlc-console')));
});

test('the --replace hint is not printed after --replace already ran and failed on a linked backup folder', t => {
  const { root } = fixture(t);
  const home = join(root, 'cli-home');
  mkdirSync(join(home, '.claude', 'skills', 'jarvis'), { recursive: true });
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(home, '.claude', 'ai-sdlc-backups'), 'junction');
  const plain = cli(home, 'claude-code');
  assert.equal(plain.status, 1);
  assert.match(plain.output, /node install\.mjs --replace/);
  const replaced = cli(home, '--replace', 'claude-code');
  assert.equal(replaced.status, 1);
  assert.doesNotMatch(replaced.output, /Run "node install\.mjs --replace"/);
  assert.deepEqual(readdirSync(outside), []);
});

test('a backup folder that is a regular file is reported, not a crash', t => {
  const { home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  writeFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), '# The owner\'s edit');
  const file = join(home, '.copilot', 'ai-sdlc-backups');
  writeFileSync(file, 'not a folder');
  const results = copilot(home, skillsDir, { stamp: 2 });
  assert.deepEqual(results.filter(result => result.state === 'backup-is-file').map(result => result.path), [file]);
  assert.equal(readFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), 'utf8'), '# The owner\'s edit');
  assert.equal(readFileSync(file, 'utf8'), 'not a folder');
});

test('an item that needs a move and meets a linked backup folder still shows in the results', t => {
  const { root, home, skillsDir } = copilotFixture(t);
  copilot(home, skillsDir, { stamp: 1 });
  writeFileSync(join(home, '.copilot', 'skills', 'jarvis', 'SKILL.md'), '# The owner\'s edit');
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(home, '.copilot', 'ai-sdlc-backups'), 'junction');
  const results = copilot(home, skillsDir, { stamp: 2 });
  assert.equal(row(results, 'jarvis').state, 'not-moved');
  assert.equal(row(results, 'grill-me').state, 'current');
});

for (const kind of ['link', 'file']) {
  test('a plain run does not promise to move old backups right after a ' + kind + ' backup folder stopped the move', t => {
    const { root } = fixture(t);
    const home = join(root, 'cli-home');
    mine(join(home, '.claude', 'skills', 'jarvis.bak-5'));
    const base = join(home, '.claude', 'ai-sdlc-backups');
    if (kind === 'link') {
      const outside = join(root, 'outside');
      mkdirSync(outside);
      symlinkSync(outside, base, 'junction');
    } else writeFileSync(base, 'not a folder');
    const promise = /a plain run moves the old \.bak- folders/;
    assert.doesNotMatch(cli(home, 'claude-code').output, promise);
    assert.match(cli(home, '--check', 'claude-code').output, promise);
  });
}

const here = fileURLToPath(new URL('.', import.meta.url));
const programName = name => name + (process.platform === 'win32' ? '.exe' : '');

function bare(t) {
  const made = fixture(t);
  rmSync(join(made.home, '.claude'), { recursive: true });
  return made;
}

function programs(root, ...names) {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const name of names) writeFileSync(join(bin, name), '');
  return bin;
}

function output(t) {
  const lines = [];
  for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, (...parts) => lines.push(parts.join(' ')));
  return () => lines.join('\n');
}

const run = (args, options) => installer.main(args, { version: '24.0.0', env: {}, ...options });
const harnessesOf = results => [...new Set(results.map(result => result.harness))];

test('nodeProblem names the floor for a Node that cannot run the Command Center and says nothing for one that can', () => {
  for (const version of ['20.18.0', '22.13.0', '23.4.0', '23.11.1']) assert.match(installer.nodeProblem(version), /Install Node 24 or later\./, version);
  for (const version of ['24.0.0', '24.18.0', '25.1.0']) assert.equal(installer.nodeProblem(version) ?? null, null, version);
});

test('a Node that is too old is refused before anything is read or written, even when only checking', t => {
  for (const [args, version] of [[['--check'], '22.13.0'], [[], '23.4.0'], [['claude-code'], '20.18.0']]) {
    const { home } = bare(t);
    const printed = output(t);
    assert.equal(installer.main(args, { version, env: {}, home }), 1, version);
    assert.match(printed(), /Install Node 24 or later\./, version);
    assert.deepEqual(everything(home), [], version);
    t.mock.restoreAll();
  }
});

test('the Dashboard line puts the serve.mjs path in double quotes', t => {
  const { home } = bare(t);
  const { status, output: text } = cli(home, 'claude-code');
  assert.equal(status, 0);
  const expected = join(here, 'command-center', 'serve.mjs');
  assert.ok(text.split('\n').some(line => line.trim() === 'Dashboard: node "' + expected + '"'), text);
});

test('a harness whose program is on PATH is found without its folder, and nothing else is set up', t => {
  const { home, skillsDir, root } = bare(t);
  const env = { PATH: programs(root, programName('claude')) };
  const results = install({ home, skillsDir, env });
  assert.deepEqual(harnessesOf(results), ['Claude Code']);
  assert.ok(existsSync(join(home, '.claude', 'skills', 'jarvis')));
  assert.deepEqual(readdirSync(home), ['.claude']);
});

test('checking with a program on PATH reports the skills missing, fails, and creates nothing', t => {
  const { home, root } = bare(t);
  const printed = output(t);
  assert.equal(run(['--check'], { home, env: { PATH: programs(root, programName('claude')) } }), 1);
  assert.match(printed(), /Claude Code: .*missing/);
  assert.deepEqual(everything(home), []);
});

test('Codex is found by its program on PATH and keeps its skills under .agents', t => {
  const { home, skillsDir, root } = bare(t);
  const results = install({ home, skillsDir, env: { PATH: programs(root, programName('codex')) } });
  assert.deepEqual(harnessesOf(results), ['Codex']);
  assert.ok(existsSync(join(home, '.agents', 'skills', 'jarvis')));
});

test('a program that is not on PATH, or no PATH at all, finds nothing', t => {
  const { home, skillsDir, root } = bare(t);
  assert.deepEqual(install({ home, skillsDir, env: { PATH: programs(root, 'node') } }), []);
  assert.deepEqual(install({ home, skillsDir, env: {} }), []);
  assert.deepEqual(everything(home), []);
});

test('install without env never sees the PATH of the process that runs it', t => {
  const { home, skillsDir, root } = bare(t);
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
  const before = process.env[key];
  process.env[key] = programs(root, programName('claude'), programName('codex'));
  t.after(() => { process.env[key] = before; });
  assert.deepEqual(install({ home, skillsDir }), []);
});

test('the PATH key is found in any case on Windows', { skip: process.platform !== 'win32' }, t => {
  const { home, skillsDir, root } = bare(t);
  const results = install({ home, skillsDir, env: { Path: programs(root, 'claude.exe') } });
  assert.deepEqual(harnessesOf(results), ['Claude Code']);
});

test('a program that is only a .cmd script is found, its skills install, and the worker problem is still reported', { skip: process.platform !== 'win32' }, t => {
  const { home, root } = bare(t);
  const printed = output(t);
  assert.equal(run(['--replace'], { home, env: { PATH: programs(root, 'claude.cmd') } }), 0);
  assert.ok(readdirSync(join(home, '.claude', 'skills')).length > 0);
  assert.match(printed(), /Story sessions will not start: Claude Code is installed as a claude\.cmd script the factory cannot read; only npm's script is supported on Windows\./);
});

test('npm installs of Claude Code and Codex report no worker problem', { skip: process.platform !== 'win32' }, t => {
  const { home } = bare(t);
  const { prefix } = npmPrefix(t);
  npmClaude(prefix);
  npmCodex(prefix);
  const printed = output(t);
  assert.equal(run(['--replace'], { home, env: { PATH: prefix } }), 0);
  assert.match(printed(), /Claude Code: \d+ created/);
  assert.match(printed(), /Codex: \d+ /);
  assert.doesNotMatch(printed(), /Story sessions will not start/);
});

test('a broken npm install is reported with what its script points to', { skip: process.platform !== 'win32' }, t => {
  const { home } = bare(t);
  const { prefix } = npmPrefix(t);
  npmClaude(prefix, { program: null });
  const printed = output(t);
  assert.equal(run(['--replace'], { home, env: { PATH: prefix } }), 0);
  assert.match(printed(), /Story sessions will not start: Claude Code's claude\.cmd points to .*claude\.exe, which is missing or is not a program\. Reinstall Claude Code\./);
});

test('CLAUDE_CONFIG_DIR moves Claude Code detection, skills and backups, and leaves the home folder alone', t => {
  const { home, skillsDir, root } = bare(t);
  const config = join(root, 'elsewhere', 'claude');
  mkdirSync(config, { recursive: true });
  mine(join(config, 'skills', 'jarvis'));
  const env = { CLAUDE_CONFIG_DIR: config };
  const blocked = install({ home, skillsDir, env });
  assert.equal(row(blocked, 'jarvis').state, 'blocked');
  assert.equal(row(blocked, 'jarvis').path, join(config, 'skills', 'jarvis'));
  const replaced = install({ home, skillsDir, env, replace: true, stamp: 5 });
  assert.equal(row(replaced, 'jarvis').state, 'replaced');
  assert.ok(existsSync(join(config, 'ai-sdlc-backups', '5', 'skills', 'jarvis', 'SKILL.md')));
  assert.ok(!existsSync(join(home, '.claude')));
  assert.deepEqual(readdirSync(home), []);
});

test('CLAUDE_CONFIG_DIR links skills into its skills folder', t => {
  const { home, skillsDir, root } = bare(t);
  const config = join(root, 'cfg');
  mkdirSync(config);
  const results = install({ home, skillsDir, env: { CLAUDE_CONFIG_DIR: config } });
  assert.deepEqual(harnessesOf(results), ['Claude Code']);
  assert.equal(realpathSync(join(config, 'skills', 'jarvis')), realpathSync(join(skillsDir, 'jarvis')));
  assert.ok(!existsSync(join(home, '.claude')));
});

test('CODEX_HOME makes Codex found, and its skills stay in the home folder\'s .agents', t => {
  const { home, skillsDir, root } = bare(t);
  const config = join(root, 'codex-home');
  mkdirSync(config);
  const results = install({ home, skillsDir, env: { CODEX_HOME: config } });
  assert.deepEqual(harnessesOf(results), ['Codex']);
  assert.ok(existsSync(join(home, '.agents', 'skills', 'jarvis')));
  assert.ok(!existsSync(join(config, 'skills')));
  assert.ok(!existsSync(join(home, '.codex')));
});

for (const value of ['.claude-alt', '~/x', '.']) {
  test('CLAUDE_CONFIG_DIR=' + value + ' is ignored with a message, and detection uses the home folder', t => {
    const { home } = fixture(t);
    const printed = output(t);
    assert.equal(run(['claude-code'], { home, env: { CLAUDE_CONFIG_DIR: value } }), 0);
    const text = printed();
    assert.match(text, /CLAUDE_CONFIG_DIR/);
    assert.match(text, /ignored/);
    assert.match(text, /not an absolute path/);
    assert.deepEqual(readdirSync(home), ['.claude']);
    assert.ok(readdirSync(join(home, '.claude', 'skills')).length > 0);
    if (value !== '.') assert.ok(!existsSync(resolve(value)) && !existsSync(join(here, value)));
    assert.ok(!existsSync(join(home, 'x')));
  });
}

test('an empty CLAUDE_CONFIG_DIR or CODEX_HOME counts as unset', t => {
  const { home } = fixture(t);
  const printed = output(t);
  assert.equal(run(['claude-code'], { home, env: { CLAUDE_CONFIG_DIR: '', CODEX_HOME: '' } }), 0);
  assert.doesNotMatch(printed(), /ignored/);
  assert.ok(readdirSync(join(home, '.claude', 'skills')).length > 0);
});

test('CODEX_HOME that is not an absolute path is ignored with a message', t => {
  const { home } = bare(t);
  const printed = output(t);
  assert.equal(run(['codex'], { home, env: { CODEX_HOME: 'codex-alt' } }), 0);
  assert.match(printed(), /CODEX_HOME/);
  assert.match(printed(), /ignored/);
  assert.match(printed(), /not an absolute path/);
});

for (const [id, says] of [['cursor', true], ['claude-code', false], ['codex', false], ['copilot', false]]) {
  test(id + (says ? ' says stories cannot run there yet' : ' does not say stories cannot run there'), t => {
    const { home } = bare(t);
    const printed = output(t);
    run([id], { home });
    if (says) assert.match(printed(), /Stories cannot run in Cursor yet/);
    else assert.doesNotMatch(printed(), /Stories cannot run in/);
  });
}

test('the only harness without workers today is Cursor, so the no-workers line is keyed on that value', () => {
  assert.deepEqual(Object.entries(harnesses).filter(([, entry]) => entry.workers === 'none').map(([name]) => name), ['Cursor']);
});

test('no tracked file outside the specs, the ADRs and this test mentions the Node 22 flag', { skip: notGit(here) }, () => {
  const flag = '--experimental' + '-sqlite';
  const tracked = execFileSync('git', ['ls-files'], { cwd: here, encoding: 'utf8' }).split('\n').filter(Boolean);
  const mentions = tracked.filter(file => !file.startsWith('docs/specs/') && !file.startsWith('docs/adr/') && file !== 'install.test.mjs')
    .filter(file => existsSync(join(here, file)) && readFileSync(join(here, file), 'utf8').includes(flag));
  assert.deepEqual(mentions, []);
});

const read = file => readFileSync(join(here, file), 'utf8');
const section = (text, heading) => {
  const start = text.indexOf('\n## ' + heading + '\n');
  assert.ok(start >= 0, heading);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};

test('README states the Node floor under Run and test', () => {
  assert.ok(section(read('README.md'), 'Run and test').includes('Node 24 or later. No package installation.'));
});

test('README Install gives the prerequisites, the clone, the stay-in-place note, the backup location and the Cursor limit', () => {
  const text = section(read('README.md'), 'Install');
  assert.match(text, /Node 24 or later/);
  assert.match(text, /\bgit\b/i);
  assert.match(text, /GitHub CLI/);
  assert.match(text, /`gh`/);
  assert.match(text, /signed in/);
  assert.ok(text.includes('git clone https://github.com/Ramanathan10/jarvis-software-factory.git'));
  assert.ok(text.includes('cd jarvis-software-factory'));
  assert.ok(text.indexOf('git clone') < text.indexOf('node install.mjs'));
  assert.match(text, /must stay where it is/);
  assert.match(text, /run the installer again/i);
  assert.match(text, /refuses an older Node/);
  assert.ok(text.includes('CLAUDE_CONFIG_DIR'));
  assert.ok(text.includes('CODEX_HOME'));
  assert.ok(text.includes('`ai-sdlc-backups/<time>/skills/<name>`'));
  assert.ok(text.includes('`~/.claude` or `CLAUDE_CONFIG_DIR`'));
  assert.match(text, /Cursor[^.]*stories cannot run there yet/i);
});

test('the other docs give the same Node floor', () => {
  assert.ok(read('CONTRIBUTING.md').includes('You need Node 24 or later and Git.'));
  assert.ok(read('mission-console/README.md').includes('Use Node.js 24 or later.'));
  assert.ok(read('AGENTS.md').includes('It needs Node 24 or newer and installs no packages.'));
});

test('the runbook says install.mjs sets the skills up even when the worker program cannot start', () => {
  assert.ok(read('skills/jarvis/RUNBOOK.md').includes('`node install.mjs` sets the skills up even then'));
});

test('AGENTS.md tells the agent to pass on the Node refusal and the no-workers line', () => {
  const step = section(read('AGENTS.md'), 'Setting the factory up for someone');
  assert.match(step, /Six results need them/);
  assert.match(step, /"is too old"/);
  assert.match(step, /"Stories cannot run in"/);
});

test('ADR 0005 defines marker with markerEnv and the PATH rule, and ADR 0004 records the .cmd-only install', () => {
  const adr = prefix => read('docs/adr/' + readdirSync(join(here, 'docs', 'adr')).find(file => file.startsWith(prefix)));
  const five = adr('0005-');
  assert.ok(five.includes('`markerEnv`'));
  assert.match(five, /on PATH/);
  assert.ok(adr('0004-').includes('`.cmd`-only program as found'));
});

const factorySkills = readdirSync(join(here, 'skills')).filter(name => existsSync(join(here, 'skills', name, 'SKILL.md'))).length;

function sections(text) {
  const found = {};
  let current;
  for (const line of text.split('\n')) {
    if (/^\S[^:]*: /.test(line) && !line.startsWith('Dashboard:')) {
      current = line.slice(0, line.indexOf(':'));
      (found[current] ??= []).push(line);
    } else if (current && line.startsWith('  ')) found[current].push(line);
    else current = undefined;
  }
  return found;
}

function manyHarnesses(t, env) {
  const { home } = bare(t);
  for (const folder of ['.claude', '.codex', '.cursor', '.copilot']) mkdirSync(join(home, folder), { recursive: true });
  const printed = output(t);
  const status = run([], { home, env });
  return { status, text: printed() };
}

test('the Node message names the version and the floor in full', () => {
  assert.equal(
    installer.nodeProblem('22.12.0'),
    'Node 22.12.0 is too old to run the Command Center. Install Node 24 or later. Then run this again.',
  );
});

test('with several harnesses, each is reported on its own and only the one with a bad CLAUDE_CONFIG_DIR gets the ignored note', t => {
  const { status, text } = manyHarnesses(t, { CLAUDE_CONFIG_DIR: 'relative/dir' });
  assert.equal(status, 0);
  const found = sections(text);
  assert.deepEqual(Object.keys(found).sort(), ['Claude Code', 'Codex', 'Cursor', 'GitHub Copilot app']);
  const ignored = 'Claude Code: CLAUDE_CONFIG_DIR is set to "relative/dir", which is not an absolute path, so it was ignored and ~/.claude is used.';
  assert.equal(text.split('\n').filter(line => line === ignored).length, 1, text);
  assert.equal(found['Claude Code'][0], ignored);
  assert.equal(found['Claude Code'][1], 'Claude Code: ' + factorySkills + ' created');
  assert.equal(found.Codex[0], 'Codex: ' + factorySkills + ' created');
  assert.equal(found.Cursor[0], 'Cursor: ' + factorySkills + ' created');
  assert.equal(found['GitHub Copilot app'][0], 'GitHub Copilot app: ' + (factorySkills + 1) + ' copied');
});

test('only command-line harnesses whose program is missing are told their story sessions will not start', t => {
  const { text } = manyHarnesses(t, {});
  const found = sections(text);
  const warned = name => found[name].some(line => line.startsWith('  Story sessions will not start: '));
  assert.equal(warned('Claude Code'), true, text);
  assert.equal(warned('Codex'), true, text);
  assert.equal(warned('Cursor'), false, text);
  assert.equal(warned('GitHub Copilot app'), false, text);
  assert.equal(text.split('Story sessions will not start').length - 1, 2, text);
  assert.ok(found.Cursor.some(line => line.startsWith('  Stories cannot run in Cursor yet')), text);
});

test('a command-line harness whose program is on PATH is not told its story sessions will not start', t => {
  const { root } = bare(t);
  const { text } = manyHarnesses(t, { PATH: programs(root, programName('claude')) });
  const found = sections(text);
  assert.ok(!found['Claude Code'].some(line => line.includes('Story sessions will not start')), text);
  assert.ok(found.Codex.some(line => line.includes('Story sessions will not start')), text);
});

test('a successful run prints the restart line and the quoted Dashboard line', t => {
  const { status, text } = manyHarnesses(t, {});
  assert.equal(status, 0);
  const lines = text.split('\n');
  assert.ok(lines.includes('Dashboard: node "' + join(here, 'command-center', 'serve.mjs') + '"'), text);
  assert.ok(lines.includes('Restart open agent sessions, then say "Be Jarvis. Run AI SDLC." The first run asks the setup questions once.'), text);
  assert.equal(lines.filter(line => line.startsWith('Dashboard:')).length, 1);
});

for (const extension of ['.com', '.bat']) {
  test('a program that is only a ' + extension + ' file is found on Windows', { skip: process.platform !== 'win32' }, t => {
    const { home, skillsDir, root } = bare(t);
    const results = install({ home, skillsDir, env: { PATH: programs(root, 'claude' + extension) } });
    assert.deepEqual(harnessesOf(results), ['Claude Code']);
  });
}

test('a program with no extension is not found on Windows, and is the only kind found elsewhere', t => {
  const { home, skillsDir, root } = bare(t);
  const results = install({ home, skillsDir, env: { PATH: programs(root, 'claude') } });
  assert.deepEqual(harnessesOf(results), process.platform === 'win32' ? [] : ['Claude Code']);
});

test('a .exe file is not found on a platform that runs programs without an extension', { skip: process.platform === 'win32' }, t => {
  const { home, skillsDir, root } = bare(t);
  assert.deepEqual(install({ home, skillsDir, env: { PATH: programs(root, 'claude.exe', 'claude.cmd') } }), []);
});

test('a skills folder that is a single link is reported as such even when the config variable was ignored', t => {
  const { home, root } = bare(t);
  const elsewhere = join(root, 'elsewhere');
  mkdirSync(elsewhere);
  mkdirSync(join(home, '.claude'));
  symlinkSync(elsewhere, join(home, '.claude', 'skills'), 'junction');
  const printed = output(t);
  assert.equal(run(['claude-code'], { home, env: { CLAUDE_CONFIG_DIR: 'relative/dir' } }), 1);
  const text = printed();
  assert.match(text, /Claude Code: .*skills is a single link to another folder, so nothing was changed/);
  assert.doesNotMatch(text, /\d+ created/);
});

async function installerOn(platform) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...original, value: platform });
  try {
    return await import('./install.mjs?platform=' + platform);
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
}

for (const [platform, file, expected] of [
  ['linux', 'claude', ['Claude Code']],
  ['linux', 'claude.exe', []],
  ['win32', 'claude.com', ['Claude Code']],
  ['win32', 'claude.bat', ['Claude Code']],
  ['win32', 'claude', []],
]) {
  test('an installer loaded on ' + platform + (expected.length ? ' finds ' : ' does not find ') + file + ' on PATH', async t => {
    const { home, skillsDir, root } = bare(t);
    const loaded = await installerOn(platform);
    const results = loaded.install({ home, skillsDir, env: { PATH: programs(root, file) } });
    assert.deepEqual(harnessesOf(results), expected);
  });
}

const adrFiles = () => readdirSync(join(here, 'docs', 'adr'));
const adrText = file => read('docs/adr/' + file);
const npmAdr = () => {
  const file = adrFiles().find(name => /^\d{4}-.*\.md$/.test(name) && /^# \d{4}\. A worker program installed by npm starts from its shim's target$/m.test(adrText(name)));
  assert.ok(file, 'an ADR titled "A worker program installed by npm starts from its shim\'s target"');
  const number = file.slice(0, 4);
  assert.ok(adrText(file).includes('# ' + number + '. '), file + ' has a heading numbered ' + number);
  return { file, number };
};
const adrStarting = prefix => adrText(adrFiles().find(name => name.startsWith(prefix)));

test('a new ADR records how an npm install is started, and the index lists it', () => {
  const { file, number } = npmAdr();
  assert.ok(read('docs/adr/README.md').includes(`| [${number}](${file}) |`));
});

test('ADR 0004 and ADR 0025 say an npm shim is resolved, never run, and point to the new ADR', () => {
  const { number } = npmAdr();
  const four = adrStarting('0004-');
  assert.ok(four.includes(`On Windows only an \`.exe\` or \`.com\` is started directly. An npm \`.cmd\` shim is resolved to the program it runs (${number}); any other \`.cmd\` or \`.bat\` is refused by \`launchProblem\` instead of being run through a shell`));
  assert.match(four, /^- `adapters\/harnesses\.mjs` .*`program`/m);
  assert.ok(four.includes('for any other `.cmd` or `.bat`, or an npm shim whose target is missing or is not a program, it also reports that workers cannot start'));
  assert.ok(adrStarting('0025-').includes(`The worker launcher faces the same limit and never runs a \`.cmd\`; it starts an npm shim's target instead (0004, ${number}).`));
});

test('the runbook names the .cmd script the factory cannot read', () => {
  assert.ok(read('skills/jarvis/RUNBOOK.md').includes('on Windows that it is installed as a `.cmd` script the factory cannot read, tell the owner the fix it names'));
});

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Factory Test', '-c', 'user.email=factory-test@example.invalid',
  '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function put(root, file, text = file) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const filesUnder = root => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => !entry.isDirectory())
  .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\', '/'))
  .sort();

const extensionSources = ['command-center', 'mission-console', 'readiness-sync'];

function gitCheckout(t) {
  const made = copilotFixture(t);
  const repoDir = join(made.root, 'repo');
  for (const part of [...extensionSources, 'adapters']) cpSync(join(here, part), join(repoDir, part), { recursive: true });
  put(repoDir, 'skills/jarvis/references/deep/café notes.md');
  gitIn(repoDir, 'init', '-q');
  gitIn(repoDir, 'add', '.');
  gitIn(repoDir, 'commit', '-q', '-m', 'checkout');
  const extension = join(made.home, '.copilot', 'extensions', 'ai-sdlc-console');
  const skills = join(made.home, '.copilot', 'skills');
  return { ...made, repoDir, extension, skills, options: { repoDir } };
}

const untracked = ['mission-console/--leftover', 'skills/jarvis/local.sqlite'];
const everyState = (results, state) => assert.deepEqual(results.map(result => [result.skill, result.state]), [['extension', state], ['grill-me', state], ['jarvis', state]]);

test('copies from a git checkout hold the tracked files and none of the untracked ones, and check as current', t => {
  const { home, skillsDir, repoDir, extension, skills, options } = gitCheckout(t);
  for (const file of untracked) put(repoDir, file);
  put(repoDir, 'readiness-sync/ignored.log');
  writeFileSync(join(repoDir, '.git', 'info', 'exclude'), 'ignored.log\n');
  everyState(copilot(home, skillsDir, { ...options, stamp: 1 }), 'copied');
  for (const part of extensionSources) {
    const tracked = gitIn(join(repoDir, part), 'ls-files', '-z').split('\0').filter(Boolean).sort();
    assert.ok(tracked.length > 0, part);
    assert.deepEqual(filesUnder(join(extension, part)), tracked, part);
  }
  assert.deepEqual(filesUnder(join(skills, 'jarvis')), ['SKILL.md', 'references/deep/café notes.md']);
  assert.ok(existsSync(join(extension, 'extension.mjs')));
  assert.ok(existsSync(join(extension, 'adapters', 'harnesses.mjs')));
  everyState(copilot(home, skillsDir, { ...options, write: false }), 'current');
});

test('a staged file that is not committed yet is copied', t => {
  const { home, skillsDir, repoDir, extension, skills, options } = gitCheckout(t);
  put(repoDir, 'mission-console/staged.mjs');
  put(repoDir, 'skills/jarvis/staged.md');
  gitIn(repoDir, 'add', 'mission-console/staged.mjs', 'skills/jarvis/staged.md');
  copilot(home, skillsDir, { ...options, stamp: 1 });
  assert.ok(existsSync(join(extension, 'mission-console', 'staged.mjs')));
  assert.ok(existsSync(join(skills, 'jarvis', 'staged.md')));
});

test('a tracked file deleted from disk is left out, and the copy still checks as current', t => {
  const { home, skillsDir, repoDir, skills, options } = gitCheckout(t);
  rmSync(join(repoDir, 'skills', 'jarvis', 'references'), { recursive: true });
  everyState(copilot(home, skillsDir, { ...options, stamp: 1 }), 'copied');
  assert.deepEqual(filesUnder(join(skills, 'jarvis')), ['SKILL.md']);
  everyState(copilot(home, skillsDir, { ...options, write: false }), 'current');
});

test('a folder git tracks nothing in, or whose tracked files are all gone, is copied whole', t => {
  const { home, skillsDir, repoDir, skills, options } = gitCheckout(t);
  put(repoDir, 'skills/new-skill/SKILL.md');
  put(repoDir, 'skills/new-skill/notes.md');
  put(repoDir, 'skills/moved/old.md');
  gitIn(repoDir, 'add', 'skills/moved/old.md');
  rmSync(join(repoDir, 'skills', 'moved', 'old.md'));
  put(repoDir, 'skills/moved/SKILL.md');
  copilot(home, skillsDir, { ...options, stamp: 1 });
  assert.deepEqual(filesUnder(join(skills, 'new-skill')), ['SKILL.md', 'notes.md']);
  assert.deepEqual(filesUnder(join(skills, 'moved')), ['SKILL.md']);
});

test('when git cannot be run, every file is copied', t => {
  const { root, home, skillsDir, repoDir, extension, skills, options } = gitCheckout(t);
  for (const file of untracked) put(repoDir, file);
  const keys = Object.keys(process.env).filter(name => name.toUpperCase() === 'PATH');
  const before = keys.map(key => [key, process.env[key]]);
  for (const key of keys) process.env[key] = join(root, 'no-programs');
  t.after(() => { for (const [key, value] of before) process.env[key] = value; });
  everyState(copilot(home, skillsDir, { ...options, stamp: 1 }), 'copied');
  assert.ok(existsSync(join(extension, 'mission-console', '--leftover')));
  assert.ok(existsSync(join(skills, 'jarvis', 'local.sqlite')));
});

test('a copy made the old way, holding an untracked file, is outdated and then updated without it', t => {
  const { home, skillsDir, repoDir, extension, skills, options } = gitCheckout(t);
  copilot(home, skillsDir, { ...options, stamp: 1 });
  for (const file of untracked) put(repoDir, file);
  for (const part of extensionSources) cpSync(join(repoDir, part), join(extension, part), { recursive: true });
  cpSync(join(skillsDir, 'jarvis'), join(skills, 'jarvis'), { recursive: true });
  assert.deepEqual(copilot(home, skillsDir, { ...options, write: false }).map(result => [result.skill, result.state]),
    [['extension', 'outdated'], ['grill-me', 'current'], ['jarvis', 'outdated']]);
  const results = copilot(home, skillsDir, { ...options, stamp: 2 });
  assert.deepEqual(results.map(result => [result.skill, result.state]), [['extension', 'updated'], ['grill-me', 'current'], ['jarvis', 'updated']]);
  assert.equal(existsSync(join(extension, 'mission-console', '--leftover')), false);
  assert.equal(existsSync(join(skills, 'jarvis', 'local.sqlite')), false);
  assert.ok(existsSync(join(backups(home, '.copilot', 2, 'extensions', 'ai-sdlc-console'), 'mission-console', '--leftover')));
  assert.ok(existsSync(join(backups(home, '.copilot', 2, 'skills', 'jarvis'), 'local.sqlite')));
});

test('ADR 0008 says a copy holds only the files git tracks', () => {
  const adr = adrStarting('0008-');
  assert.ok(adr.includes('equals the files git tracks in the source byte for byte (every file, when git tracks none there or cannot be run)'));
  assert.doesNotMatch(adr, /equals the source byte for byte/);
  const added = adr.split('\n').find(line => line.startsWith('- ') && line.includes('`git add`'));
  assert.ok(added, 'a bullet naming `git add`');
  assert.match(added, /only the files git tracks/);
  assert.match(added, /staged/);
});

test('the README row for the GitHub Copilot app says untracked files are not copied', () => {
  const line = read('README.md').split('\n').find(text => text.startsWith('| GitHub Copilot app |'));
  assert.ok(line.includes('go under `~\\.copilot`'));
  assert.ok(line.includes('Untracked files, such as a local story database, are not copied (ADR 0008).'));
});

test('AGENTS.md tells a maintainer to stage a new file before the tests install this checkout', () => {
  assert.ok(section(read('AGENTS.md'), 'Changing the factory').includes('- `install.mjs` copies only the files git tracks (ADR 0008). Stage a new file under `command-center`, `mission-console`, `readiness-sync` or a skill with `git add` before running the tests, or `adapters/copilot/extension.test.mjs`, which installs this checkout, cannot load it.\n'));
});

const winHeld = { skip: process.platform !== 'win32' && 'a held folder is a Windows behaviour' };

const wait = ms => new Promise(done => setTimeout(done, ms));

function heldRoot(t) {
  const held = { fds: [], children: [], restore: [] };
  const root = mkdtempSync(join(tmpdir(), 'factory-held-'));
  t.after(async () => {
    for (const fd of held.fds) { try { closeSync(fd); } catch {} }
    for (const child of held.children) {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise(done => { child.once('exit', done); child.once('error', done); });
        child.kill();
        await exited;
      }
    }
    for (const undo of held.restore) undo();
    for (let attempt = 0; ; attempt++) {
      try { return rmSync(root, { recursive: true, force: true }); } catch (error) {
        if (attempt === 20) throw error;
        await wait(100);
      }
    }
  });
  return { root, held };
}

function copySkills(skillsDir, names) {
  for (const name of names) {
    mkdirSync(join(skillsDir, name), { recursive: true });
    writeFileSync(join(skillsDir, name, 'SKILL.md'), '# ' + name);
  }
}

const briefHold = [
  "const fs = require('node:fs');",
  "const [file, trigger] = process.argv.slice(1);",
  "const fd = fs.openSync(file, 'r');",
  "console.log('held');",
  "const poll = setInterval(() => {",
  "  if (!fs.existsSync(trigger)) return;",
  "  clearInterval(poll);",
  "  setTimeout(() => fs.closeSync(fd), 300);",
  "}, 10);",
  "setInterval(() => {}, 1000);",
].join('\n');

function heldCopilot(t, { real = false } = {}) {
  const { root, held } = heldRoot(t);
  const home = join(root, 'home');
  const skillsDir = real ? join(here, 'skills') : join(root, 'repo', 'skills');
  mkdirSync(join(home, '.copilot'), { recursive: true });
  if (!real) copySkills(skillsDir, ['grill-me', 'jarvis']);
  const first = real ? install({ home, only: ['copilot'], stamp: 1 }) : copilot(home, skillsDir, { stamp: 1 });
  assert.ok(first.every(result => result.state === 'copied'));
  const extension = join(home, '.copilot', 'extensions', 'ai-sdlc-console');
  const skills = join(home, '.copilot', 'skills');
  const tree = folder => readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => join(entry.parentPath, entry.name))
    .sort()
    .map(file => [file, readFileSync(file, 'utf8')]);
  return {
    root, home, skillsDir, extension, skills, tree,
    holdOpen: file => { held.fds.push(openSync(file, 'r')); },
    holdCwd: async folder => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: folder, stdio: 'ignore' });
      held.children.push(child);
      await new Promise((done, fail) => { child.once('spawn', done); child.once('error', fail); });
    },
    holdBriefly: async (file, trigger) => {
      const child = spawn(process.execPath, ['-e', briefHold, file, trigger], { stdio: ['ignore', 'pipe', 'ignore'] });
      held.children.push(child);
      await new Promise((done, fail) => {
        child.once('error', fail);
        child.once('exit', code => fail(new Error('the holding child exited with ' + code + ' before it held the file')));
        child.stdout.once('data', done);
      });
    },
    held,
  };
}

const changeExtension = extension => appendFileSync(join(extension, 'extension.mjs'), '\n// changed\n');
const created = (folder, text = 'keep') => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, 'note.txt'), text); };
const heldFile = extension => join(extension, 'mission-console', 'jarvis.mjs');

const extensionLine = path => 'NOT UPDATED: the Command Center extension is running, so ' + path + ' could not be moved aside and nothing else was installed for GitHub Copilot app. Quit the GitHub Copilot app, run the installer again, then start the app and open the Command Center canvas.';
const genericLine = (path, name) => 'NOT UPDATED: a program has a file open in ' + path + ', so nothing else was installed for ' + name + '. Close it, then run this again.';

function assertExtensionHeld(results, setup, before, stale) {
  assert.equal(row(results, 'extension').state, 'in-use');
  assert.equal(row(results, 'extension').path, setup.extension);
  assert.deepEqual(setup.tree(setup.extension), before);
  assert.deepEqual(results.filter(result => ['copied', 'updated', 'moved', 'replaced'].includes(result.state)), []);
  assert.equal(readFileSync(join(setup.skills, 'jarvis', 'SKILL.md'), 'utf8'), '# jarvis');
  for (const folder of stale) assert.ok(existsSync(folder), folder + ' is left where it was');
}

const timed = run => { const began = Date.now(); const result = run(); return { result, took: Date.now() - began }; };

function assertWaitOption(took0, took1000, label) {
  assert.ok(took1000 >= 1000, label + ': a wait of 1000 waits at least 1000 ms, took ' + took1000);
  assert.ok(took0 < took1000 - 500, label + ': a wait of 0 makes one attempt and does not wait (0: ' + took0 + ' ms, 1000: ' + took1000 + ' ms)');
}

for (const [how, hold, waits] of [['an open file in it', (setup, file) => setup.holdOpen(file), true], ['a program running inside it', (setup, file) => setup.holdCwd(dirname(file)), false]]) {
  test('a Command Center extension held by ' + how + ' is reported in-use, left as it was, with no skill touched and no backup folder left', winHeld, async t => {
    const setup = heldCopilot(t);
    changeExtension(setup.extension);
    writeFileSync(join(setup.skillsDir, 'jarvis', 'SKILL.md'), '# changed upstream');
    const stale = [join(setup.skills, 'jarvis.bak-123'), join(dirname(setup.extension), 'ai-sdlc-console.bak-456')];
    for (const folder of stale) created(folder);
    await hold(setup, heldFile(setup.extension));
    const before = setup.tree(setup.extension);
    const { result: results, took: took0 } = timed(() => copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 }));
    if (waits) assertWaitOption(took0, timed(() => copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 1000 })).took, 'install');
    assertExtensionHeld(results, setup, before, stale);
    assert.equal(existsSync(join(setup.home, '.copilot', 'ai-sdlc-backups')), false);
  });
}

test('a held extension leaves an ai-sdlc-backups folder from an earlier run, and its older stamp, untouched', winHeld, t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  const older = join(setup.home, '.copilot', 'ai-sdlc-backups', '1000', 'skills', 'jarvis');
  created(older, 'older backup');
  setup.holdOpen(heldFile(setup.extension));
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 });
  assert.equal(row(results, 'extension').state, 'in-use');
  assert.deepEqual(readdirSync(join(setup.home, '.copilot', 'ai-sdlc-backups')), ['1000']);
  assert.equal(readFileSync(join(older, 'note.txt'), 'utf8'), 'older backup');
});

test('a held extension leaves an empty ai-sdlc-backups folder that existed before the run, and removes only what the run made', winHeld, t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  const backups = join(setup.home, '.copilot', 'ai-sdlc-backups');
  mkdirSync(backups);
  setup.holdOpen(heldFile(setup.extension));
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 });
  assert.equal(row(results, 'extension').state, 'in-use');
  assert.ok(existsSync(backups), 'the ai-sdlc-backups folder that existed before the run is still there');
  assert.deepEqual(readdirSync(backups), []);
});

const uncHome = home => /^[A-Za-z]:\\/.test(home) ? '\\\\localhost\\' + home[0].toUpperCase() + '$\\' + home.slice(3) : null;

test('a held extension reached through a UNC home leaves an empty ai-sdlc-backups folder that existed before the run', winHeld, t => {
  const setup = heldCopilot(t);
  const unc = uncHome(setup.home);
  if (!unc || !existsSync(unc)) return t.skip('the administrative share of the home drive does not reach the home here');
  changeExtension(setup.extension);
  const backups = join(setup.home, '.copilot', 'ai-sdlc-backups');
  mkdirSync(backups);
  setup.holdOpen(heldFile(setup.extension));
  const results = copilot(unc, setup.skillsDir, { stamp: 2, waitMs: 0 });
  assert.equal(row(results, 'extension').state, 'in-use');
  assert.ok(existsSync(backups), 'the ai-sdlc-backups folder that existed before the run is still there');
  assert.deepEqual(readdirSync(backups), []);
});

test('the command exits 1 for a held extension, prints the extension line, and shows no stack trace', winHeld, t => {
  const setup = heldCopilot(t, { real: true });
  changeExtension(setup.extension);
  setup.holdOpen(heldFile(setup.extension));
  const began = Date.now();
  const ran = spawnSync(process.execPath, [installScript, 'copilot'], { encoding: 'utf8', env: isolatedEnv(setup.home) });
  assert.ok(Date.now() - began >= 2000, 'the command waits the default 2 s for a held file before it gives up');
  assert.equal(ran.status, 1, ran.stderr);
  assert.ok(ran.stdout.includes(extensionLine(setup.extension)), ran.stdout);
  assert.ok(ran.stdout.includes('in-use'), ran.stdout);
  assert.doesNotMatch(ran.stderr + ran.stdout, /EPERM|EBUSY|\n\s+at /);
  assert.equal(existsSync(join(setup.home, '.copilot', 'ai-sdlc-backups')), false);
});

test('a held skill with the extension current is reported in-use, later skills stay as they were, and no sweep runs', winHeld, t => {
  const setup = heldCopilot(t);
  appendFileSync(join(setup.skills, 'grill-me', 'SKILL.md'), ' changed');
  writeFileSync(join(setup.skillsDir, 'jarvis', 'SKILL.md'), '# changed upstream');
  const stale = join(setup.skills, 'jarvis.bak-123');
  created(stale);
  setup.holdOpen(join(setup.skills, 'grill-me', 'SKILL.md'));
  const before = setup.tree(setup.skills);
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 });
  assert.equal(row(results, 'extension').state, 'current');
  assert.equal(row(results, 'grill-me').state, 'in-use');
  assert.equal(row(results, 'jarvis'), undefined);
  assert.deepEqual(results.filter(result => ['copied', 'updated', 'moved'].includes(result.state)), []);
  assert.deepEqual(setup.tree(setup.skills), before);
  assert.ok(existsSync(stale));
  assert.equal(existsSync(join(setup.home, '.copilot', 'ai-sdlc-backups')), false);
});

test('the command prints the generic line for a held skill and exits 1', winHeld, t => {
  const setup = heldCopilot(t, { real: true });
  const names = readdirSync(setup.skillsDir).filter(name => existsSync(join(setup.skillsDir, name, 'SKILL.md')) && name !== 'diagram-design');
  const name = names[0];
  appendFileSync(join(setup.skills, name, 'SKILL.md'), '\nchanged\n');
  setup.holdOpen(join(setup.skills, name, 'SKILL.md'));
  const ran = spawnSync(process.execPath, [installScript, 'copilot'], { encoding: 'utf8', env: isolatedEnv(setup.home) });
  assert.equal(ran.status, 1, ran.stderr);
  assert.ok(ran.stdout.includes(genericLine(join(setup.skills, name), 'GitHub Copilot app')), ran.stdout);
  assert.doesNotMatch(ran.stderr + ran.stdout, /EPERM|EBUSY|\n\s+at /);
});

test('--replace on a link harness reports a held blocking skill as in-use, links nothing, and leaves its contents', winHeld, t => {
  const { root, held } = heldRoot(t);
  const home = join(root, 'home');
  const skillsDir = join(root, 'repo', 'skills');
  copySkills(skillsDir, ['grill-me', 'jarvis']);
  const skills = join(home, '.claude', 'skills');
  mine(join(skills, 'grill-me'), '# Mine grill');
  mine(join(skills, 'jarvis'), '# Mine jarvis');
  held.fds.push(openSync(join(skills, 'grill-me', 'SKILL.md'), 'r'));
  const results = install({ home, skillsDir, replace: true, stamp: 5, waitMs: 0 });
  assert.equal(row(results, 'grill-me').state, 'in-use');
  assert.equal(row(results, 'grill-me').path, join(skills, 'grill-me'));
  for (const name of ['grill-me', 'jarvis']) {
    assert.equal(lstatSync(join(skills, name)).isSymbolicLink(), false, name);
    assert.equal(readFileSync(join(skills, name, 'SKILL.md'), 'utf8'), '# Mine ' + (name === 'grill-me' ? 'grill' : 'jarvis'));
  }
  assert.deepEqual(results.filter(result => ['replaced', 'created'].includes(result.state)), []);
  assert.equal(existsSync(join(home, '.claude', 'ai-sdlc-backups')), false);
});

test('a held folder on one harness does not stop another harness', winHeld, t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  setup.holdOpen(heldFile(setup.extension));
  mkdirSync(join(setup.home, '.claude'), { recursive: true });
  const results = install({ home: setup.home, skillsDir: setup.skillsDir, stamp: 2, waitMs: 0 });
  assert.equal(row(results.filter(result => result.harness === 'GitHub Copilot app'), 'extension').state, 'in-use');
  assert.deepEqual(results.filter(result => result.harness === 'Claude Code').map(result => result.state), ['created', 'created']);
});

const backupsOf = home => join(home, '.copilot', 'ai-sdlc-backups');

test('a file held for about 300 ms in a changed extension is waited out and the extension is updated', winHeld, async t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  const trigger = join(backupsOf(setup.home), '2', 'extensions');
  await setup.holdBriefly(heldFile(setup.extension), trigger);
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2 });
  assert.equal(row(results, 'extension').state, 'updated');
  assert.equal(readFileSync(join(setup.extension, 'extension.mjs'), 'utf8').includes('// changed'), false);
  assert.deepEqual(readdirSync(trigger), ['ai-sdlc-console']);
});

test('a file held for about 300 ms in an old backup in the skills folder is waited out and the backup is moved', winHeld, async t => {
  const setup = heldCopilot(t);
  const stale = join(setup.skills, 'jarvis.bak-123');
  created(stale);
  const trigger = join(backupsOf(setup.home), '2', 'skills');
  await setup.holdBriefly(join(stale, 'note.txt'), trigger);
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2 });
  assert.equal(results.find(result => result.skill === 'jarvis.bak-123').state, 'moved');
  assert.equal(existsSync(stale), false);
  assert.equal(readFileSync(join(trigger, 'jarvis.bak-123', 'note.txt'), 'utf8'), 'keep');
});

test('main waits out a file held for about 300 ms and returns 0', winHeld, async t => {
  const setup = heldCopilot(t, { real: true });
  changeExtension(setup.extension);
  await setup.holdBriefly(heldFile(setup.extension), backupsOf(setup.home));
  const { code, logs } = runMain(['copilot'], setup.home);
  assert.equal(code, 0, logs.join('\n'));
  assert.equal(logs.some(line => line.includes('NOT UPDATED')), false);
});

test('a file held for the whole run is reported in-use no sooner than 2 s and no later than 8 s with the default wait, leaving no backup folder', winHeld, t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  setup.holdOpen(heldFile(setup.extension));
  const began = Date.now();
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2 });
  const took = Date.now() - began;
  assert.equal(row(results, 'extension').state, 'in-use');
  assert.ok(took >= 2000, 'waited ' + took + ' ms');
  assert.ok(took <= 8000, 'waited ' + took + ' ms');
  assert.equal(existsSync(backupsOf(setup.home)), false);
});

function runMain(args, home, options = {}) {
  const logs = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...parts) => { logs.push(parts.join(' ')); };
  console.warn = () => {};
  console.error = (...parts) => { logs.push(parts.join(' ')); };
  try {
    const code = installer.main(args, { env: isolatedEnv(home), home, ...options });
    return { code, logs };
  } finally {
    Object.assign(console, original);
  }
}

const realSkillNames = () => readdirSync(join(here, 'skills')).filter(name => existsSync(join(here, 'skills', name, 'SKILL.md'))).sort();

test('main run on a held extension returns 1 and prints the summary and the extension line only', winHeld, t => {
  const setup = heldCopilot(t, { real: true });
  changeExtension(setup.extension);
  setup.holdOpen(heldFile(setup.extension));
  const { result: { code, logs }, took: took0 } = timed(() => runMain(['copilot'], setup.home, { waitMs: 0 }));
  assertWaitOption(took0, timed(() => runMain(['copilot'], setup.home, { waitMs: 1000 })).took, 'main passes the wait option on to install');
  assert.equal(code, 1);
  assert.equal(logs[0], 'GitHub Copilot app: 1 in-use');
  assert.ok(logs.includes('  ' + extensionLine(setup.extension)), logs.join('\n'));
  assert.equal(logs.filter(line => line.includes('NOT UPDATED')).length, 1);
  assert.equal(logs.some(line => line.includes('a program has a file open')), false);
  assert.equal(logs.some(line => line.startsWith('\nRestart') || line.startsWith('Dashboard')), false);
});

test('main run on a held skill returns 1 and prints the summary and the generic line only', winHeld, t => {
  const setup = heldCopilot(t, { real: true });
  const name = realSkillNames().find(skill => skill !== 'diagram-design');
  appendFileSync(join(setup.skills, name, 'SKILL.md'), '\nchanged\n');
  setup.holdOpen(join(setup.skills, name, 'SKILL.md'));
  const { code, logs } = runMain(['copilot'], setup.home, { waitMs: 0 });
  assert.equal(code, 1);
  assert.ok(/^GitHub Copilot app: (\d+ current, )?1 in-use$/.test(logs[0]), logs[0]);
  assert.ok(logs.includes('  ' + genericLine(join(setup.skills, name), 'GitHub Copilot app')), logs.join('\n'));
  assert.equal(logs.filter(line => line.includes('NOT UPDATED')).length, 1);
  assert.equal(logs.some(line => line.includes('the Command Center extension is running')), false);
});

test('main --replace run on a link harness with a held blocking skill returns 1 and prints the generic line', winHeld, t => {
  const { root, held } = heldRoot(t);
  const home = join(root, 'home');
  const name = realSkillNames()[0];
  const skills = join(home, '.claude', 'skills');
  mine(join(skills, name), '# Mine');
  held.fds.push(openSync(join(skills, name, 'SKILL.md'), 'r'));
  const { code, logs } = runMain(['--replace', 'claude-code'], home, { waitMs: 0 });
  assert.equal(code, 1);
  assert.ok(logs.includes('  ' + genericLine(join(skills, name), 'Claude Code')), logs.join('\n'));
  assert.ok(/^Claude Code: 1 in-use$/.test(logs[0]), logs[0]);
  assert.equal(readFileSync(join(skills, name, 'SKILL.md'), 'utf8'), '# Mine');
});

test('main run without --replace on a blocked skill returns 1 and says nothing of yours is deleted', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-blocked-'));
  try {
    const home = join(root, 'home');
    const name = realSkillNames()[0];
    mine(join(home, '.claude', 'skills', name), '# Mine');
    const { code, logs } = runMain(['claude-code'], home);
    assert.equal(code, 1);
    assert.ok(logs.includes('\nSome skills are blocked by ones already there. Run "node install.mjs --replace" to move those aside (into each harness\'s ai-sdlc-backups folder, nothing of yours is deleted) and install these.'), logs.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a held --replace link run leaves an older .bak- folder where it was and runs no sweep', winHeld, t => {
  const { root, held } = heldRoot(t);
  const home = join(root, 'home');
  const skillsDir = join(root, 'repo', 'skills');
  copySkills(skillsDir, ['grill-me', 'jarvis']);
  const skills = join(home, '.claude', 'skills');
  mine(join(skills, 'grill-me'), '# Mine grill');
  const stale = join(skills, 'jarvis.bak-123');
  created(stale);
  held.fds.push(openSync(join(skills, 'grill-me', 'SKILL.md'), 'r'));
  const results = install({ home, skillsDir, replace: true, stamp: 5, waitMs: 0 });
  assert.equal(row(results, 'grill-me').state, 'in-use');
  assert.equal(results.some(result => result.state === 'moved' || result.state === 'old-backup'), false);
  assert.ok(existsSync(stale));
  assert.equal(existsSync(join(home, '.claude', 'ai-sdlc-backups')), false);
});

test('a held old .bak- folder in the skills folder is reported in-use, stays, and stops the harness before the extension sweep', winHeld, t => {
  const setup = heldCopilot(t);
  const stale = join(setup.skills, 'jarvis.bak-123');
  const staleExtension = join(dirname(setup.extension), 'ai-sdlc-console.bak-456');
  created(stale);
  created(staleExtension);
  setup.holdOpen(join(stale, 'note.txt'));
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 });
  const old = results.find(result => result.skill === 'jarvis.bak-123');
  assert.equal(old.state, 'in-use');
  assert.equal(old.path, stale);
  assert.equal(results.some(result => result.state === 'moved'), false);
  assert.ok(existsSync(stale));
  assert.ok(existsSync(staleExtension));
  assert.equal(existsSync(join(setup.home, '.copilot', 'ai-sdlc-backups')), false);
});

test('a held skill after one that moved keeps the skills backup folder and the moved skill', winHeld, t => {
  const setup = heldCopilot(t);
  writeFileSync(join(setup.skillsDir, 'grill-me', 'SKILL.md'), '# changed upstream');
  appendFileSync(join(setup.skills, 'jarvis', 'SKILL.md'), ' changed');
  setup.holdOpen(join(setup.skills, 'jarvis', 'SKILL.md'));
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 });
  assert.equal(row(results, 'grill-me').state, 'updated');
  assert.equal(row(results, 'jarvis').state, 'in-use');
  const moved = join(setup.home, '.copilot', 'ai-sdlc-backups', '2', 'skills');
  assert.deepEqual(readdirSync(moved), ['grill-me']);
  assert.equal(readFileSync(join(moved, 'grill-me', 'SKILL.md'), 'utf8'), '# grill-me');
});

test('a held skill after the extension moved keeps the extension backup and removes the empty skills folder', winHeld, t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  appendFileSync(join(setup.skills, 'grill-me', 'SKILL.md'), ' changed');
  setup.holdOpen(join(setup.skills, 'grill-me', 'SKILL.md'));
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 0 });
  assert.equal(row(results, 'extension').state, 'updated');
  assert.equal(row(results, 'grill-me').state, 'in-use');
  const stamp = join(setup.home, '.copilot', 'ai-sdlc-backups', '2');
  assert.deepEqual(readdirSync(stamp), ['extensions']);
  assert.deepEqual(readdirSync(join(stamp, 'extensions')), ['ai-sdlc-console']);
});

test('a Command Center extension held by a program running in its own folder is reported in-use', winHeld, async t => {
  const setup = heldCopilot(t);
  changeExtension(setup.extension);
  await setup.holdCwd(setup.extension);
  const began = Date.now();
  const results = copilot(setup.home, setup.skillsDir, { stamp: 2, waitMs: 10000 });
  assert.ok(Date.now() - began < 5000, 'a program running inside the folder is reported at once, not after the wait');
  assert.equal(row(results, 'extension').state, 'in-use');
  assert.equal(existsSync(join(setup.home, '.copilot', 'ai-sdlc-backups')), false);
});

for (const [label, arrange, args] of [
  ['a harness skills folder that is a link', (home, root) => { mkdirSync(join(root, 'elsewhere')); mkdirSync(join(home, '.claude')); symlinkSync(join(root, 'elsewhere'), join(home, '.claude', 'skills'), 'junction'); }, ['claude-code']],
  ['--check with a skill missing', (home) => { mkdirSync(join(home, '.claude')); }, ['--check', 'claude-code']],
  ['an ai-sdlc-backups folder that is a link', (home, root, setup) => { changeExtension(setup.extension); mkdirSync(join(root, 'elsewhere')); symlinkSync(join(root, 'elsewhere'), join(home, '.copilot', 'ai-sdlc-backups'), 'junction'); }, ['copilot']],
  ['an ai-sdlc-backups folder that is a file', (home, root, setup) => { changeExtension(setup.extension); writeFileSync(join(home, '.copilot', 'ai-sdlc-backups'), 'x'); }, ['copilot']],
]) {
  test('main returns 1 for ' + label, t => {
    const setup = heldCopilot(t, { real: true });
    if (label.includes('claude') || label.includes('--check') || label.includes('skills folder')) rmSync(join(setup.home, '.copilot'), { recursive: true, force: true });
    arrange(setup.home, setup.root, setup);
    const { code, logs } = runMain(args, setup.home);
    assert.equal(code, 1, logs.join('\n'));
  });
}

const staleSkill = setup => created(join(setup.skills, 'jarvis.bak-123'));
const linkBackups = setup => {
  mkdirSync(join(setup.root, 'elsewhere'));
  symlinkSync(join(setup.root, 'elsewhere'), join(setup.home, '.copilot', 'ai-sdlc-backups'), 'junction');
};
const fileBackups = setup => writeFileSync(join(setup.home, '.copilot', 'ai-sdlc-backups'), 'x');

for (const [label, arrange, args, summary, code] of [
  ['an unchanged install', () => {}, ['copilot'], /^GitHub Copilot app: \d+ current, 1 kept$/, 0],
  ['a changed extension', setup => changeExtension(setup.extension), ['copilot'], /^GitHub Copilot app: 1 updated, \d+ current, 1 kept$/, 0],
  ['a changed extension on --check', setup => changeExtension(setup.extension), ['--check', 'copilot'], /^GitHub Copilot app: \d+ current, 1 outdated, 1 kept$/, 0],
  ['an old backup folder', staleSkill, ['copilot'], /^GitHub Copilot app: \d+ current, 1 moved, 1 kept$/, 0],
  ['an old backup folder on --check', staleSkill, ['--check', 'copilot'], /^GitHub Copilot app: \d+ current, 1 kept, 1 old backup$/, 0],
  ['a changed extension and a backups folder that is a link', setup => { changeExtension(setup.extension); linkBackups(setup); }, ['copilot'], /^GitHub Copilot app: \d+ current, 1 kept, 1 not-moved, 1 backup-is-link$/, 1],
  ['a changed extension and a backups folder that is a file', setup => { changeExtension(setup.extension); fileBackups(setup); }, ['copilot'], /^GitHub Copilot app: \d+ current, 1 kept, 1 not-moved, 1 backup-is-file$/, 1],
  ['an old backup folder and a backups folder that is a link', setup => { staleSkill(setup); linkBackups(setup); }, ['copilot'], /^GitHub Copilot app: \d+ current, 1 kept, 1 old backup, 1 backup-is-link$/, 1],
  ['an old backup folder and a backups folder that is a file', setup => { staleSkill(setup); fileBackups(setup); }, ['copilot'], /^GitHub Copilot app: \d+ current, 1 kept, 1 old backup, 1 backup-is-file$/, 1],
]) {
  test('main prints the exact summary and returns ' + code + ' for ' + label, t => {
    const setup = heldCopilot(t, { real: true });
    arrange(setup);
    const { code: got, logs } = runMain(args, setup.home);
    assert.ok(summary.test(logs[0]), logs.join('\n'));
    assert.equal(got, code, logs.join('\n'));
  });
}

test('main prints linked, created, replaced and blocked counts in the summary for a link harness', t => {
  const { root } = heldRoot(t);
  const home = join(root, 'home');
  const names = realSkillNames();
  const skills = join(home, '.claude', 'skills');
  mine(join(skills, names[0]), '# Mine');
  const blocked = runMain(['claude-code'], home);
  assert.equal(logs0(blocked), 'Claude Code: ' + (names.length - 1) + ' created, 1 blocked');
  assert.equal(blocked.code, 1);
  const again = runMain(['claude-code'], home);
  assert.equal(logs0(again), 'Claude Code: ' + (names.length - 1) + ' linked, 1 blocked');
  const replaced = runMain(['--replace', 'claude-code'], home);
  assert.equal(logs0(replaced), 'Claude Code: ' + (names.length - 1) + ' linked, 1 replaced');
  assert.equal(replaced.code, 0);
});

const logs0 = ran => ran.logs[0];

test('a rename error that is not a held folder still throws', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const { root, held } = heldRoot(t);
  const home = join(root, 'home');
  const skillsDir = join(root, 'repo', 'skills');
  copySkills(skillsDir, ['jarvis']);
  mkdirSync(join(home, '.copilot'), { recursive: true });
  copilot(home, skillsDir, { stamp: 1 });
  writeFileSync(join(skillsDir, 'jarvis', 'SKILL.md'), '# changed upstream');
  const skills = join(home, '.copilot', 'skills');
  chmodSync(skills, 0o555);
  held.restore.push(() => chmodSync(skills, 0o755));
  assert.throws(() => copilot(home, skillsDir, { stamp: 2 }), { code: 'EACCES' });
});

const readmeRow = prefix => read('README.md').split('\n').find(line => line.startsWith(prefix));

test('README row for the GitHub Copilot app says to quit the app, reinstall, then reopen the canvas, and that nothing of yours is deleted', () => {
  const line = readmeRow('| GitHub Copilot app |');
  assert.ok(line.includes('After updating this repository, quit the GitHub Copilot app, run the installer again, then start the app and open the Command Center canvas. While the app runs, its extension holds its folder, and the installer stops and says so.'));
  assert.ok(line.includes('nothing of yours is deleted'));
  assert.doesNotMatch(line, /nothing is deleted/);
});

test('README row for the link harnesses says nothing of yours is deleted', () => {
  const line = readmeRow('| Codex, Claude Code, Cursor |');
  assert.ok(line.includes('nothing of yours is deleted'));
  assert.doesNotMatch(line, /nothing is deleted/);
});

test('AGENTS.md names the running-extension result and its fix', () => {
  const step = section(read('AGENTS.md'), 'Setting the factory up for someone');
  assert.match(step, /Six results need them/);
  assert.match(step, /Command Center extension is running/);
  assert.match(step, /quit the GitHub Copilot app, run `node install\.mjs copilot` again, then start the app and open the Command Center canvas/);
});

test('ADR 0008 and its index row say nothing of yours is deleted, and the ADR names in-use', () => {
  const adr = adrStarting('0008-');
  assert.match(adr.split('\n')[0], /and nothing of yours is deleted$/);
  assert.doesNotMatch(adr, /Nothing is deleted/);
  const index = read('docs/adr/README.md').split('\n').find(line => line.startsWith('| [0008]'));
  assert.ok(index.endsWith('and nothing of yours is deleted |'), index);
  const moved = adr.split('\n').find(line => line.startsWith('- Everything moved aside'));
  assert.ok(moved.includes('Nothing of yours is deleted: the only thing the installer removes is an empty backup folder it made for a move that failed.'));
  assert.ok(moved.includes('On Windows, a folder another program holds (EPERM or EBUSY on the rename) is not moved; the installer first waits up to 2 seconds for a held file to close (EPERM), and a folder still held after that, or one a program is running in (EBUSY), is `in-use`, a failure, and nothing more is installed for that harness this run.'));
  const failures = adr.split('\n').find(line => line.startsWith('- A skill the harness will not actually use'));
  assert.ok(failures.includes('`in-use`'));
});
