import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { notGit } from './git-checkout.mjs';

const repo = fileURLToPath(new URL('.', import.meta.url));
const skip = notGit(repo);
const tracked = skip ? [] : execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(path => path && existsSync(repo + path));
const read = path => readFileSync(repo + path, 'utf8');
const self = 'repo-rules.test.mjs';
const sources = () => tracked.filter(path => path.endsWith('.mjs') && path !== self).map(path => [path, read(path)]);

const counts = (files, pattern) => Object.fromEntries(files
  .map(([path, text]) => [path, text.match(pattern)?.length ?? 0])
  .filter(([, count]) => count));
const over = (found, allowed) => Object.entries(found)
  .filter(([path, count]) => count > (allowed[path] ?? 0))
  .map(([path, count]) => `${path}: ${count}, allowed ${allowed[path] ?? 0}`);

const treeKill = /taskkill'\s*,|'taskkill'\]|process\.kill\(\s*-/g;
const allowedTreeKill = {
  'adapters/harnesses.mjs': 2,
  'command-center/browser-launch.mjs': 1,
  'command-center/browser-launch.test.mjs': 7,
  'demo/daemon.mjs': 1,
  'demo/turn-proof.mjs': 1,
};

const retryOption = /\bmaxRetries\s*:/g;
const allowedRetry = {
  'adapters/copilot/extension.test.mjs': 3,
  'adapters/harnesses.test.mjs': 1,
  'adapters/npm-shim-fixture.mjs': 1,
  'command-center/diff.test.mjs': 1,
  'command-center/restart-delivery.test.mjs': 2,
  'command-center/serve.test.mjs': 2,
  'demo/run.test.mjs': 1,
  'demo/test-demo.mjs': 1,
  'e2e/gh-stand-in.test.mjs': 2,
  'e2e/in-app.mjs': 1,
  'e2e/rig.mjs': 1,
  'e2e/scripted.test.mjs': 2,
  'mission-console/jarvis.test.mjs': 1,
  'mission-console/read-stdin.test.mjs': 1,
};

const onceExit = /\bonce\(\s*[\w.]+,\s*['"]exit['"]\s*\)/g;
const tempGlob = /\brm\s+-[a-z]*r[a-z]*\s+["']?(\$\{?(TEMP|TMP|TMPDIR)\}?|\/tmp)\/[^\s"']*\*/g;
const allowedPackages = new Set(['@github/copilot-sdk/extension']);
const packagesOf = text => [...text.matchAll(/^\s*(?:import|export)\s+(?:[^'"\n]*?\s+from\s+)?['"]([^'"\n]+)['"];?\s*$/gm)]
  .map(match => match[1])
  .filter(name => !name.startsWith('node:') && !name.startsWith('.') && !allowedPackages.has(name));

const skillProblems = (yaml, explicitOnly) => [
  ...['display_name', 'short_description'].filter(field => !new RegExp(`\\b${field}:\\s*\\S`).test(yaml)).map(field => 'no ' + field),
  ...(explicitOnly && !/allow_implicit_invocation:\s*false\b/.test(yaml) ? ['needs allow_implicit_invocation: false'] : []),
];
const explicitOnlySkills = new Set(['ai-sdlc', 'ai-sdlc-setup', 'ponytail', 'pull-request']);

const AGENTS_BYTES = 14000;

test('no new process-tree kill: signal only a ChildProcess you hold (ADR 0047)', { skip }, () => {
  assert.deepEqual(over(counts(sources(), treeKill), allowedTreeKill), []);
});

test('no new rmSync maxRetries: it does not wait on Windows, retry with a real wait (ADR 0047)', { skip }, () => {
  assert.deepEqual(over(counts(sources(), retryOption), allowedRetry), []);
});

test("no once(child, 'exit'): it throws on a failed spawn and skips the cleanup after it", { skip }, () => {
  assert.deepEqual(Object.keys(counts(sources(), onceExit)), []);
});

test('no recursive delete by name pattern in a shared temp folder', { skip }, () => {
  const files = tracked.filter(path => /\.(mjs|sh|ps1|ya?ml)$/.test(path) && path !== self).map(path => [path, read(path)]);
  assert.deepEqual(Object.keys(counts(files, tempGlob)), []);
});

test('the application has no package dependencies', { skip }, () => {
  assert.deepEqual(tracked.filter(path => /(^|\/)package(-lock)?\.json$/.test(path)), []);
  assert.deepEqual(sources().flatMap(([path, text]) => packagesOf(text).map(name => path + ' imports ' + name)), []);
});

test('every skill names itself for Codex, and lifecycle skills are explicit only', { skip }, () => {
  const skills = tracked.map(path => /^skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1]).filter(Boolean);
  assert.deepEqual(skills.flatMap(name => {
    const path = `skills/${name}/agents/openai.yaml`;
    return skillProblems(tracked.includes(path) ? read(path) : '', explicitOnlySkills.has(name)).map(problem => `${name}: ${problem}`);
  }), []);
});

test('AGENTS.md stays within its byte budget', () => {
  const size = Buffer.byteLength(read('AGENTS.md').replace(/\r\n/g, '\n'));
  assert.ok(size <= AGENTS_BYTES, `${size} bytes, budget ${AGENTS_BYTES}. Turn the new rule into a check instead.`);
});

test('each rule catches what it names', () => {
  const bad = [['x.mjs', "spawn('taskkill', ['/T']); process.kill(-child.pid); rm(a, { maxRetries: 3 }); await once(child, 'exit');"]];
  assert.deepEqual(over(counts(bad, treeKill), {}), ['x.mjs: 2, allowed 0']);
  assert.deepEqual(over(counts(bad, retryOption), {}), ['x.mjs: 1, allowed 0']);
  assert.deepEqual(Object.keys(counts(bad, onceExit)), ['x.mjs']);
  assert.deepEqual(Object.keys(counts([['x.sh', 'rm -rf $TEMP/story-*']], tempGlob)), ['x.sh']);
  assert.deepEqual(packagesOf("import a from 'left-pad';\nimport b from './b.mjs';\nimport c from 'node:fs';"), ['left-pad']);
  assert.deepEqual(skillProblems('display_name: "X"', true), ['no short_description', 'needs allow_implicit_invocation: false']);
});
