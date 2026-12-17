import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isRecorded, readLines } from './kill-guard.mjs';

export const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));
export const sleep = ms => new Promise(done => setTimeout(done, ms));
const listening = /http:\/\/127\.0\.0\.1:(\d+)/;

export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function commandLines() {
  const [command, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.CommandLine }"]]
    : ['ps', ['-A', '-ww', '-o', 'pid=,args=']];
  const listed = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (listed.status !== 0) throw new Error('The processes could not be listed: ' + (listed.error?.message ?? listed.stderr));
  const lines = new Map();
  for (const line of listed.stdout.split(/\r?\n/)) {
    const found = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (found) lines.set(Number(found[1]), found[2]);
  }
  if (!lines.has(process.pid)) throw new Error('The process list does not hold the test itself.');
  return lines;
}

export function sandbox(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'stage-demo-')));
  const user = join(root, 'a-long-user-folder-name');
  const factory = join(root, 'factory-home');
  mkdirSync(user);
  mkdirSync(factory);
  const sentinel = join(factory, 'sentinel.sqlite');
  writeFileSync(sentinel, 'untouched');
  const registry = join(root, 'processes.jsonl');
  const stops = join(root, 'stop');
  mkdirSync(stops);
  const preload = join(root, 'guard-preload.mjs');
  writeFileSync(preload, 'import { install } from ' + JSON.stringify(new URL('./kill-guard.mjs', import.meta.url).href) + ';\ninstall(' + JSON.stringify(root) + ');\n');
  const preloads = [process.env.NODE_OPTIONS, '--import=' + pathToFileURL(preload).href].filter(Boolean).join(' ');
  const opened = () => readLines(join(root, 'opened.jsonl'));
  const kills = () => readLines(join(root, 'kills.jsonl'));
  const end = pid => writeFileSync(join(stops, String(pid)), '');
  const env = { ...process.env, NODE_OPTIONS: preloads, HOME: user, USERPROFILE: user, AI_SDLC_HOME: factory, AI_SDLC_CONSOLE_DB: sentinel };
  const children = new Set();
  const started = () => readLines(registry);
  const leftovers = (context = t) => {
    const lines = commandLines();
    return started().filter(({ pid, args }) => {
      if (!lines.has(pid)) return false;
      const ours = isRecorded(args, lines.get(pid));
      if (!ours) context.diagnostic('pid ' + pid + ' is not proven to be the process recorded under it and is ignored');
      return ours;
    });
  };
  t.after(async () => {
    writeFileSync(join(stops, 'all'), '');
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && started().some(({ pid }) => alive(pid))) await sleep(200);
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  });
  const untouched = () => readFileSync(sentinel, 'utf8') === 'untouched' && readdirSync(factory).join() === 'sentinel.sqlite';

  const check = spawnSync(process.execPath, ['--input-type=module', '-e', 'import { spawn, spawnSync } from "node:child_process"; process.stdout.write([spawn.name, spawnSync.name, process.kill.name].join())'],
    { env, encoding: 'utf8', windowsHide: true });
  if (check.stdout !== 'stubbedSpawn,stubbedSpawnSync,guardedKill') throw new Error('The kill guard is not in place: ' + check.stderr);

  function launch(args, extra = {}) {
    const child = spawn(process.execPath, [runner, ...args], { env: { ...env, ...extra, NODE_OPTIONS: [preloads, extra.NODE_OPTIONS].filter(Boolean).join(' ') }, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    children.add(child);
    const demo = { child, output: '' };
    child.stdin.on('error', () => {});
    demo.closed = new Promise(resolve => child.on('close', code => resolve(code)));
    demo.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The demo printed no URL in 60 s:\n' + demo.output)), 60000);
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', chunk => {
          demo.output += chunk;
          const found = listening.exec(demo.output);
          if (!found) return;
          clearTimeout(timer);
          demo.origin = 'http://127.0.0.1:' + found[1];
          resolve(demo);
        });
      }
      child.on('close', code => {
        clearTimeout(timer);
        reject(new Error('The demo exited ' + code + ' before printing its URL:\n' + demo.output));
      });
    });
    demo.ready.catch(() => {});
    demo.stories = async () => {
      return (await fetch(demo.origin + '/api/stories')).json();
    };
    demo.history = async story => (await (await fetch(demo.origin + '/api/history?story=' + story)).json()).toSorted((a, b) => a.seq - b.seq);
    demo.decide = async body => {
      const response = await fetch(demo.origin + '/api/decision', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: demo.origin }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error('The decision was refused: ' + result.error);
      return result;
    };
    demo.stop = () => {
      child.stdin.write('q\n');
      return Promise.race([demo.closed, sleep(60000).then(() => 'still running')]);
    };
    return demo;
  }

  return { root, user, factory, env, launch, untouched, started, leftovers, opened, kills, end };
}
