import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { imports } from './affected-tests.mjs';
import { notGit } from './git-checkout.mjs';

const repo = fileURLToPath(new URL('.', import.meta.url));
const skip = notGit(repo);
const tracked = skip ? [] : execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(path => path && existsSync(repo + path));
const read = path => readFileSync(repo + path, 'utf8');
const self = 'repo-rules.test.mjs';
const sources = () => tracked.filter(path => /\.(?:[cm]?[jt]s)$/.test(path) && path !== self).map(path => [path, read(path)]);

const counts = (files, pattern) => Object.fromEntries(files
  .map(([path, text]) => [path, text.match(pattern)?.length ?? 0])
  .filter(([, count]) => count));
const over = (found, allowed) => Object.entries(found)
  .filter(([path, count]) => count > (allowed[path] ?? 0))
  .map(([path, count]) => `${path}: ${count}, allowed ${allowed[path] ?? 0}`);

const treeKill = /['"]taskkill(?:\.exe)?['"]\s*[,\]]/gi;
const allowedTreeKill = {
  'adapters/harnesses.mjs': 1,
  'command-center/browser-launch.mjs': 1,
  'command-center/browser-launch.test.mjs': 7,
};
const signalByPid = /\bprocess\s*\.\s*kill\s*\(\s*(?!\s)(?!process\s*\.\s*pid\s*,)(?![a-zA-Z_$][\w$.]*\s*,\s*0\s*\))/g;
const allowedSignalByPid = {
  'adapters/harnesses.mjs': 1,
  'adapters/harnesses.test.mjs': 1,
  'command-center/browser-launch.test.mjs': 1,
  'demo/daemon.mjs': 1,
  'demo/turn-proof.mjs': 1,
  'e2e/rig.mjs': 1,
  'evals/ablation/owned-process.mjs': 1,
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
const powershellTempGlob = /\b(?:Remove-Item|rm|ri)\s+(?=[^\r\n;|]*-Recurse\b)[^\r\n;|]*\$(?:env:(?:TEMP|TMP|TMPDIR)|\{env:(?:TEMP|TMP|TMPDIR)\})[\\/][^\r\n;|]*\*/gi;
const hostImports = {
  'adapters/copilot/extension.mjs': '@github/copilot-sdk/extension',
  'skills/self-improvement/hooks/openclaw/handler.ts': 'openclaw/hooks',
};
const staticModule = /^[ \t]*(?:import|export)\s+(?:[\w$,*{}\s]+?\s+from\s+)?(['"])([^'"\r\n]+)\1/gm;
const loadedModule = /\b(?:import|require)\s*\(\s*(['"])([^'"\r\n]+)\1/g;
const packageName = /^(?:@[\w.-]+\/)?[\w][\w.-]*(?:\/[\w.@*-]+)*$/;
const packagesOf = text => [...text.matchAll(staticModule), ...text.matchAll(loadedModule)]
  .map(match => match[2])
  .filter(name => packageName.test(name) && !isBuiltin(name));

const skillProblems = (yaml, explicitOnly) => [
  ...['display_name', 'short_description'].filter(field => !new RegExp(`\\b${field}:\\s*\\S`).test(yaml)).map(field => 'no ' + field),
  ...(explicitOnly && !/allow_implicit_invocation:\s*false\b/.test(yaml) ? ['needs allow_implicit_invocation: false'] : []),
];
const explicitOnlySkills = new Set(['ai-sdlc', 'ai-sdlc-setup', 'ponytail', 'pull-request']);
const privateAdapterImports = (file, text) => imports(text)
  .map(specifier => posix.join(posix.dirname(file), specifier))
  .filter(path => /^adapters\//.test(path) && path !== 'adapters/harnesses.mjs');

const AGENTS_BYTES = 1200;

test('no new taskkill call or direct signal by PID (ADR 0047)', { skip }, () => {
  assert.deepEqual(over(counts(sources(), treeKill), allowedTreeKill), []);
  assert.deepEqual(over(counts(sources(), signalByPid), allowedSignalByPid), []);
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
  assert.deepEqual(Object.keys(counts(files, powershellTempGlob)), []);
});

test('the application has no package dependencies', { skip }, () => {
  assert.deepEqual(tracked.filter(path => /(^|\/)package(-lock)?\.json$/.test(path)), []);
  assert.deepEqual(sources().flatMap(([path, text]) =>
    packagesOf(text).filter(name => name !== hostImports[path]).map(name => path + ' imports ' + name)), []);
});

test('the story store and Command Center use the shared harness adapter entry point', { skip }, () => {
  const offenders = sources()
    .filter(([file]) => /^(command-center|mission-console)\//.test(file) && !file.endsWith('.test.mjs'))
    .flatMap(([file, text]) => privateAdapterImports(file, text).map(path => file + ' imports ' + path));
  assert.deepEqual(offenders, []);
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
  assert.deepEqual(over(counts(bad, treeKill), {}), ['x.mjs: 1, allowed 0']);
  assert.deepEqual(over(counts(bad, signalByPid), {}), ['x.mjs: 1, allowed 0']);
  assert.deepEqual(counts([['x.mjs', 'process.kill(pid); process . kill ( saved.pid, "SIGTERM");']], signalByPid),
    { 'x.mjs': 2 });
  assert.deepEqual(counts([['x.mjs', 'process.kill( pid, 0); process.kill( process.pid, signal ); child.kill();']], signalByPid), {});
  assert.deepEqual(over(counts(bad, retryOption), {}), ['x.mjs: 1, allowed 0']);
  assert.deepEqual(Object.keys(counts(bad, onceExit)), ['x.mjs']);
  assert.deepEqual(Object.keys(counts([['x.sh', 'rm -rf $TEMP/story-*']], tempGlob)), ['x.sh']);
  assert.deepEqual(Object.keys(counts([['x.ps1', 'Remove-Item "$env:TEMP\\story-*" -Recurse']], powershellTempGlob)), ['x.ps1']);
  assert.deepEqual(counts([['x.ps1', 'Remove-Item -Recurse -LiteralPath $ownedFolder']], powershellTempGlob), {});
  assert.deepEqual(packagesOf("import a from 'left-pad';\nimport b from './b.mjs';\nimport c from 'node:fs';"), ['left-pad']);
  assert.deepEqual(packagesOf("import {\n  read,\n} from '@vendor/client';\nimport('here/pkg'); require('thing'); require('fs'); import('./local.mjs');"),
    ['@vendor/client', 'here/pkg', 'thing']);
  assert.deepEqual(privateAdapterImports('command-center/ui/x.js',
    "import('../../adapters/copilot/extension.mjs'); import('../../adapters/harnesses.mjs');"), ['adapters/copilot/extension.mjs']);
  assert.deepEqual(skillProblems('display_name: "X"', true), ['no short_description', 'needs allow_implicit_invocation: false']);
});
