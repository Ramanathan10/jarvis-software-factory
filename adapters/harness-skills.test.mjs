import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as harnesses from './harnesses.mjs';

const cli = fileURLToPath(new URL('./harnesses.mjs', import.meta.url));
const three = ['ai-sdlc', 'jarvis', 'pull-request'];
const files = {
  'ai-sdlc/SKILL.md': 'ai-sdlc skill\nsecond line\n',
  'ai-sdlc/references/plan-template.md': 'template\n',
  'jarvis/SKILL.md': 'jarvis skill\n',
  'jarvis/RUNBOOK.md': 'runbook\n',
  'jarvis/BACKGROUND.md': 'background\n',
  'pull-request/SKILL.md': 'pull request skill\n',
  'grill-me/SKILL.md': 'grill me\n',
};

const fingerprint = folder => {
  assert.equal(typeof harnesses.skillsFingerprint, 'function', 'adapters/harnesses.mjs exports skillsFingerprint');
  return harnesses.skillsFingerprint(folder);
};

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'harness-skills-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(path, content) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

function checkout(t, edit = {}) {
  const root = join(folder(t), 'checkout');
  for (const [name, content] of Object.entries({ ...files, ...edit })) if (content !== null) write(join(root, 'skills', name), content);
  return join(root, 'skills');
}

function linked(t, source = checkout(t), names = three) {
  const install = join(folder(t), 'installed');
  mkdirSync(install, { recursive: true });
  for (const name of names) symlinkSync(join(source, name), join(install, name), 'junction');
  return { install, source };
}

function copied(t, source = checkout(t), names = three) {
  const install = join(folder(t), 'installed');
  mkdirSync(install, { recursive: true });
  for (const name of names) cpSync(join(source, name), join(install, name), { recursive: true });
  return install;
}

const hashOf = folderPath => {
  const found = fingerprint(folderPath);
  assert.match(found.skills, /^[0-9a-f]{12}$/, 'a 12 digit lowercase hex hash');
  assert.equal('missing' in found, false, 'nothing is missing');
  return found.skills;
};

test('the fingerprint is the same for two runs over unchanged files', t => {
  const { install } = linked(t);
  assert.equal(hashOf(install), hashOf(install));
});

test('files that differ only in CRLF against LF give the same fingerprint', t => {
  const lf = linked(t).install;
  const crlf = linked(t, checkout(t, Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replace(/\n/g, '\r\n')])))).install;
  assert.equal(hashOf(crlf), hashOf(lf));
});

test('the same skill files reached through two install folders, linked or copied, give the same fingerprint', t => {
  const first = linked(t).install;
  const second = linked(t).install;
  const third = copied(t);
  assert.equal(hashOf(second), hashOf(first));
  assert.equal(hashOf(third), hashOf(first));
});

for (const [what, edit] of [
  ['a file in ai-sdlc changes', { 'ai-sdlc/SKILL.md': 'ai-sdlc skill changed\n' }],
  ['a file in jarvis changes', { 'jarvis/RUNBOOK.md': 'runbook changed\n' }],
  ['a file in pull-request changes', { 'pull-request/SKILL.md': 'pull request skill changed\n' }],
  ['a file is added to a skill', { 'jarvis/NEW.md': 'new\n' }],
  ['a file is added in a subfolder of a skill', { 'ai-sdlc/references/more/extra.md': 'extra\n' }],
  ['a file in a subfolder of a skill changes', { 'ai-sdlc/references/plan-template.md': 'template changed\n' }],
  ['a file is removed from a skill', { 'jarvis/BACKGROUND.md': null }],
]) test('the fingerprint changes when ' + what, t => {
  const before = hashOf(linked(t).install);
  assert.notEqual(hashOf(linked(t, checkout(t, edit)).install), before);
});

test('the fingerprint changes when a file is renamed without changing its bytes', t => {
  const before = hashOf(linked(t).install);
  const source = checkout(t);
  renameSync(join(source, 'jarvis', 'BACKGROUND.md'), join(source, 'jarvis', 'OTHER.md'));
  assert.notEqual(hashOf(linked(t, source).install), before);
});

test('a change in another skill folder leaves the fingerprint unchanged', t => {
  const before = hashOf(linked(t).install);
  const source = checkout(t, { 'grill-me/SKILL.md': 'grill me changed\n', 'grill-me/extra.md': 'extra\n' });
  assert.equal(hashOf(linked(t, source, [...three, 'grill-me']).install), before);
  assert.equal(hashOf(linked(t, source).install), before);
});

test('a missing skill folder is named, and the fingerprint does not throw', t => {
  const install = copied(t);
  rmSync(join(install, 'pull-request'), { recursive: true });
  assert.deepEqual(fingerprint(install), { skills: null, missing: ['pull-request'] });
  rmSync(join(install, 'ai-sdlc'), { recursive: true });
  assert.deepEqual(fingerprint(install), { skills: null, missing: ['ai-sdlc', 'pull-request'] });
});

test('a junction whose target is gone counts as missing', t => {
  const { install, source } = linked(t);
  rmSync(join(source, 'jarvis'), { recursive: true });
  assert.deepEqual(fingerprint(install), { skills: null, missing: ['jarvis'] });
});

test('a folder that does not exist names all three skills', t => {
  assert.deepEqual(fingerprint(join(folder(t), 'nowhere')), { skills: null, missing: three });
});

function home(t) {
  const dir = folder(t);
  const config = join(dir, 'claude-config');
  const env = { ...process.env, USERPROFILE: dir, HOME: dir };
  delete env.CLAUDE_CONFIG_DIR;
  return { dir, config, env };
}

function run(env, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
}

test('skills claude-code prints one JSON line with the hash and the folder, from linked skills', t => {
  const { dir, env } = home(t);
  const where = join(dir, '.claude', 'skills');
  const source = checkout(t);
  mkdirSync(where, { recursive: true });
  for (const name of three) symlinkSync(join(source, name), join(where, name), 'junction');
  const result = run(env, 'skills', 'claude-code');
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const out = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(out).sort(), ['folder', 'skills']);
  assert.match(out.skills, /^[0-9a-f]{12}$/);
  assert.equal(resolve(out.folder), resolve(where));
  assert.equal(out.skills, hashOf(where));
});

test('skills claude-code reads the folder under CLAUDE_CONFIG_DIR when it is set', t => {
  const { config, env } = home(t);
  const where = join(config, 'skills');
  const source = checkout(t);
  mkdirSync(where, { recursive: true });
  for (const name of three) symlinkSync(join(source, name), join(where, name), 'junction');
  const result = run({ ...env, CLAUDE_CONFIG_DIR: config }, 'skills', 'Claude Code');
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(resolve(out.folder), resolve(where));
  assert.equal(out.skills, hashOf(where));
});

test('skills copilot reads copied folders under ~/.copilot/skills', t => {
  const { dir, env } = home(t);
  const where = join(dir, '.copilot', 'skills');
  const source = copied(t);
  mkdirSync(where, { recursive: true });
  for (const name of three) cpSync(join(source, name), join(where, name), { recursive: true });
  const result = run(env, 'skills', 'copilot');
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(resolve(out.folder), resolve(where));
  assert.equal(out.skills, hashOf(source));
});

test('skills codex reads ~/.agents/skills', t => {
  const { dir, env } = home(t);
  const where = join(dir, '.agents', 'skills');
  const source = copied(t);
  mkdirSync(where, { recursive: true });
  for (const name of three) cpSync(join(source, name), join(where, name), { recursive: true });
  const result = run({ ...env, CODEX_HOME: join(dir, 'elsewhere') }, 'skills', 'codex');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(resolve(JSON.parse(result.stdout).folder), resolve(where));
});

test('skills exits 1 naming each missing folder and node install.mjs, and prints nothing on stdout', t => {
  const { dir, env } = home(t);
  const where = join(dir, '.claude', 'skills');
  const source = checkout(t);
  mkdirSync(where, { recursive: true });
  symlinkSync(join(source, 'ai-sdlc'), join(where, 'ai-sdlc'), 'junction');
  symlinkSync(join(source, 'jarvis'), join(where, 'jarvis'), 'junction');
  rmSync(join(source, 'jarvis'), { recursive: true });
  const result = run(env, 'skills', 'claude-code');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.ok(result.stderr.includes('Missing installed skills in ' + where), result.stderr);
  assert.match(result.stderr, /jarvis/);
  assert.match(result.stderr, /pull-request/);
  assert.ok(result.stderr.includes('node install.mjs'), result.stderr);
});

test('skills with no skills installed at all exits 1 and names all three', t => {
  const { env } = home(t);
  const result = run(env, 'skills', 'copilot');
  assert.equal(result.status, 1);
  for (const name of three) assert.ok(result.stderr.includes(name), result.stderr);
  assert.ok(result.stderr.includes('node install.mjs'));
});

test('skills with an unknown harness exits 1 and says so', t => {
  const { env } = home(t);
  const result = run(env, 'skills', 'nope');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not a known harness/);
});

test('the usage text lists the skills mode', t => {
  const { env } = home(t);
  const result = run(env);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /skills <harness>/);
});

function expectedHash(root) {
  const hash = createHash('sha256');
  for (const name of three) {
    const names = [];
    const walk = (dir, prefix) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name), prefix + entry.name + '/');
        else names.push(prefix + entry.name);
      }
    };
    walk(join(root, name), '');
    for (const file of names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      hash.update(Buffer.from(name + '/' + file + '\n', 'utf8'));
      const bytes = readFileSync(join(root, name, file));
      const kept = [];
      for (let i = 0; i < bytes.length; i += 1) if (!(bytes[i] === 0x0d && bytes[i + 1] === 0x0a)) kept.push(bytes[i]);
      hash.update(Buffer.from(kept));
    }
  }
  return hash.digest('hex').slice(0, 12);
}

test('the fingerprint is the SHA-256 of each path, a newline and the LF-normalised bytes, in code point order', t => {
  const root = checkout(t, {
    'ai-sdlc/a.md': 'file a\n',
    'ai-sdlc/a/x.md': 'file under a\n',
    'ai-sdlc/B.md': 'file B\r\nsecond\r\n',
    'jarvis/accents.md': Buffer.from([0x63, 0x61, 0x66, 0xc3, 0xa9, 0x20, 0x80, 0xff, 0x0d, 0x0a, 0xe9, 0x0a]),
  });
  assert.equal(hashOf(root), expectedHash(root));
});

test('a byte above 0x7f is hashed as itself, not as its UTF-8 encoding', t => {
  const root = checkout(t, { 'jarvis/accents.md': Buffer.from([0x80, 0xc3, 0xa9, 0xff]) });
  assert.equal(hashOf(root), expectedHash(root));
});

const usage = /^Usage: node harnesses\.mjs start <harness> <worktree>/;

function usageRun(t, ...args) {
  const { env } = home(t);
  return spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', input: 'kickoff', timeout: 20000 });
}

for (const args of [[], ['skills'], ['models'], ['start'], ['start', 'nope'], ['bogus', 'nope'], ['bogus', 'nope', 'somewhere'], ['bogus']]) {
  test('node harnesses.mjs ' + args.join(' ') + ' is refused with the usage text and exit code 2', t => {
    const result = usageRun(t, ...args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, usage);
    assert.equal(result.stdout, '');
  });
}

for (const args of [['skills', 'nope'], ['models', 'nope'], ['start', 'nope', 'somewhere']]) {
  test('node harnesses.mjs ' + args.join(' ') + ' passes the usage check', t => {
    const result = usageRun(t, ...args);
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stderr, /Usage:/);
    assert.match(result.stderr, /not a known harness/);
  });
}

test('the usage text lists the harnesses separated by a comma and a space', t => {
  const result = usageRun(t);
  const names = Object.keys(harnesses.harnesses);
  assert.ok(names.length > 1);
  assert.ok(result.stderr.includes('Harnesses: ' + names.join(', ')), result.stderr);
});

test('skills names two missing folders separated by a comma and a space', t => {
  const { dir, env } = home(t);
  const where = join(dir, '.claude', 'skills');
  const source = checkout(t);
  mkdirSync(where, { recursive: true });
  symlinkSync(join(source, 'pull-request'), join(where, 'pull-request'), 'junction');
  const result = run(env, 'skills', 'claude-code');
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(': ai-sdlc, jarvis. Run node install.mjs'), result.stderr);
});

test('skills with an unknown harness reports the error once, exits 1 and writes nothing to stdout', t => {
  const result = usageRun(t, 'skills', 'nope');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr.trim().split('\n').length, 1, result.stderr);
  assert.match(result.stderr, /"nope" is not a known harness/);
});
