import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const head = ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0'];
const lines = all => all.join('\r\n') + '\r\n';

export const directShim = target => lines([...head, `"%dp0%\\${target}"   %*`]);

export const nodeShim = target => lines([...head, '',
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*`]);

export const claudeTarget = 'node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
export const codexTarget = 'node_modules\\@openai\\codex\\bin\\codex.js';

export const platformPackages = { x64: ['codex-win32-x64', 'x86_64-pc-windows-msvc'], arm64: ['codex-win32-arm64', 'aarch64-pc-windows-msvc'] };

export function put(file, content = '') {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

export function npmPrefix(t) {
  const root = mkdtempSync(join(tmpdir(), 'factory-npm-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const prefix = join(root, 'npm prefix (x86)');
  mkdirSync(prefix);
  return { root, prefix };
}

export function npmClaude(prefix, { program = 'MZ', copy } = {}) {
  put(join(prefix, 'claude.cmd'), directShim(claudeTarget));
  const exe = join(prefix, ...claudeTarget.split('\\'));
  if (copy) {
    mkdirSync(dirname(exe), { recursive: true });
    copyFileSync(copy, exe);
  } else if (program !== null) put(exe, program);
  return exe;
}

export function npmCodex(prefix, { layout = 'nested', arch = process.arch, program = 'MZ', copy } = {}) {
  put(join(prefix, 'codex.cmd'), nodeShim(codexTarget));
  const root = join(prefix, 'node_modules', '@openai', 'codex');
  put(join(root, 'package.json'), '{"name":"@openai/codex","type":"module"}');
  put(join(prefix, ...codexTarget.split('\\')), 'throw new Error("codex.js must never run");\n');
  const [name, triple] = platformPackages[arch] ?? platformPackages.x64;
  const holder = {
    nested: join(root, 'node_modules', '@openai', name),
    beside: join(prefix, 'node_modules', '@openai', name),
    own: root,
  }[layout];
  if (layout !== 'own') put(join(holder, 'package.json'), `{"name":"@openai/${name}"}`);
  const exe = join(holder, 'vendor', triple, 'bin', 'codex.exe');
  if (copy) {
    mkdirSync(dirname(exe), { recursive: true });
    copyFileSync(copy, exe);
  } else if (program !== null) put(exe, program);
  return { root, exe };
}
