import childProcess from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const plain = text => text.replaceAll('\\', '/').toLowerCase();

export function isRecorded(args, line) {
  const [script] = args;
  if (!script || script.includes('"') || !isAbsolute(script)) return false;
  const found = plain(line);
  return args.filter(arg => !arg.includes('"')).every(arg => found.includes(plain(arg)));
}

export function stopTargets(records, pid, tree) {
  if (!records.some(record => record.pid === pid)) return [];
  const found = new Set([pid]);
  for (let size = 0; tree && size !== found.size;) {
    size = found.size;
    for (const record of records) if (found.has(record.ppid)) found.add(record.pid);
  }
  return [...found];
}

export function taskkillRequest(command, args) {
  if (!/(^|[\\/])taskkill(\.exe)?$/i.test(String(command))) return undefined;
  const list = Array.isArray(args) ? args.map(String) : [];
  const flag = name => list.findIndex(arg => arg.toUpperCase() === name);
  return { pid: flag('/PID') < 0 ? 0 : Number(list[flag('/PID') + 1]), tree: flag('/T') >= 0 };
}

export function turnStop(command, options) {
  return /(^|[\\/])powershell(\.exe)?$/i.test(String(command)) && options?.env?.DEMO_PID !== undefined;
}

export function readLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line));
}

export function install(root) {
  const registry = join(root, 'processes.jsonl');
  const kills = join(root, 'kills.jsonl');
  const opened = join(root, 'opened.jsonl');
  const stop = join(root, 'stop');
  const own = join(stop, String(process.pid));
  const realKill = process.kill.bind(process);
  const real = { ...childProcess };
  const children = new Set();

  mkdirSync(stop, { recursive: true });
  rmSync(own, { force: true });
  appendFileSync(registry, JSON.stringify({ pid: process.pid, ppid: process.ppid, args: process.argv.slice(1) }) + '\n');
  setInterval(() => {
    if (!existsSync(root) || existsSync(join(stop, 'all')) || existsSync(own)) realKill(process.pid, 'SIGKILL');
  }, 100).unref();

  const running = pid => {
    try {
      realKill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const owns = pid => [...children].some(child => child.pid === pid && child.exitCode === null && child.signalCode === null);

  function deliver(via, { pid, tree }) {
    const targets = stopTargets(readLines(registry), pid, tree);
    const owned = owns(pid);
    appendFileSync(kills, JSON.stringify({ from: process.pid, caller: process.argv.at(1) ?? '', via, target: pid, tree, owned, delivered: targets }) + '\n');
    for (const target of targets) writeFileSync(join(stop, String(target)), '');
    const waited = targets.filter(target => target !== process.pid && !owns(target));
    for (let tries = 0; tries < 100 && waited.some(running); tries += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }

  const nothing = () => real.spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });

  childProcess.spawn = function stubbedSpawn(command, args, options) {
    const request = taskkillRequest(command, args);
    if (request) {
      deliver('spawn', request);
      return nothing();
    }
    const opener = command === 'open' || command === 'xdg-open' || (command === 'cmd.exe' && args.includes('start'));
    if (opener) appendFileSync(opened, JSON.stringify([command, ...args]) + '\n');
    const child = opener ? nothing() : real.spawn.apply(this, arguments);
    children.add(child);
    return child;
  };

  childProcess.spawnSync = function stubbedSpawnSync(command, args, options) {
    const request = taskkillRequest(command, args);
    if (request) {
      deliver('spawnSync', request);
      return { pid: 0, status: 0, signal: null, stdout: '', stderr: '', output: [null, '', ''] };
    }
    if (!turnStop(command, options)) return real.spawnSync.apply(this, arguments);
    const proof = args.map(arg => String(arg).replace('$p.Kill()', '$null = 0'));
    if (proof.some(arg => /\.Kill\(|Stop-Process|taskkill/i.test(arg))) throw new Error('A demo test process may not stop a process through powershell.exe.');
    const run = real.spawnSync(command, proof, options);
    if (run.status === 0) deliver('powershell', { pid: Number(options.env.DEMO_PID), tree: false });
    return run;
  };

  for (const name of ['exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const guard = run => function guarded(...args) {
      if (/taskkill|pkill|killall/i.test(JSON.stringify(args))) throw new Error('A demo test process may not run a kill program through ' + name + '.');
      return run.apply(this, args);
    };
    childProcess[name] = guard(real[name]);
    if (real[name][promisify.custom]) childProcess[name][promisify.custom] = guard(real[name][promisify.custom]);
  }

  process.kill = function guardedKill(pid, signal) {
    if (signal === 0 || Number(pid) === process.pid) return realKill(pid, signal);
    deliver('process.kill', { pid: Math.abs(Number(pid)), tree: Number(pid) < 0 });
    return true;
  };

  syncBuiltinESMExports();
}
