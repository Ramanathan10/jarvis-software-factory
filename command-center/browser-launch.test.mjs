import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'browser-launch-'));
  t.after(async () => {
    for (let tries = 0; ; tries += 1) {
      try {
        rmSync(root, { recursive: true, force: true });
        return;
      } catch (error) {
        if (tries === 50) throw error;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
  });
  return root;
}

function sleeper(t) {
  const process = spawn(globalThis.process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => { process.kill(); });
  return process;
}

function fake({ exit, error, stderr = 'a line on stderr\n', port, portAfterMs = 0, pid, exitAfterKill = true } = {}) {
  const calls = [];
  const children = [];
  const start = (path, args, options) => {
    const child = new EventEmitter();
    child.pid = pid;
    child.stderr = new EventEmitter();
    child.kill = signal => {
      calls.push({ kill: signal });
      if (exitAfterKill) setTimeout(() => child.emit('exit', null, signal), 10);
    };
    children.push(child);
    calls.push({ path, args, options });
    const profile = args.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
    setTimeout(() => {
      if (stderr) child.stderr.emit('data', stderr);
      if (error) child.emit('error', error);
      if (exit) child.emit('exit', exit.code, exit.signal ?? null);
    }, 20);
    if (port) setTimeout(() => { mkdirSync(profile, { recursive: true }); writeFileSync(join(profile, 'DevToolsActivePort'), port + '\n/devtools/browser/x'); }, portAfterMs);
    return child;
  };
  return { start, calls, children };
}

function runner(log, { taskkill = () => {}, taskkillThrows = null, query = '', queryError = null, queryStderr = '', queryThrows = null, queryMs = 0 } = {}) {
  const calls = [];
  const run = (file, args, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    calls.push({ file, args, options });
    if (file === 'taskkill') {
      log.push('taskkill');
      if (taskkillThrows) throw taskkillThrows;
      taskkill();
      callback(null, '', '');
      return;
    }
    log.push('query');
    if (queryThrows) throw queryThrows;
    setTimeout(() => {
      log.push('query-done');
      callback(queryError, queryError ? '' : query, queryStderr);
    }, queryMs);
  };
  return { run, calls };
}

const querying = calls => calls.filter(call => call.file !== 'taskkill');

test('findBrowser prefers CHROME_PATH, then an installed browser, then one on PATH', () => {
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const onPath = join('tools', 'chromium');
  assert.equal(findBrowser({ CHROME_PATH: 'named.exe', PATH: 'tools' }, () => true), 'named.exe');
  assert.equal(findBrowser({ CHROME_PATH: 'named.exe', PATH: 'tools' }, path => path !== 'named.exe'), chrome);
  assert.equal(findBrowser({ PATH: ['other', 'tools'].join(delimiter) }, path => path === onPath), onPath);
  assert.equal(findBrowser({ Path: 'tools' }, path => path === onPath + '.exe'), onPath + '.exe');
  assert.equal(findBrowser({}, () => false), null);
});

test('a browser that hands over to another process and exits with 0 is still waited for', async t => {
  const root = folder(t);
  const { start, calls } = fake({ exit: { code: 0 }, port: 9, portAfterMs: 400 });
  const { run, calls: runs } = runner([]);
  const launched = await launchBrowser('browser.exe', root, { size: '800,600', deadlineMs: 5000, closeMs: 100, platform: 'win32', start, run });
  assert.equal(launched.debugPort, 9);
  assert.equal(calls[0].path, 'browser.exe');
  assert.deepEqual(calls[0].args, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + join(root, 'browser-profile'), '--no-first-run',
    '--disable-gpu', '--window-size=800,600', 'about:blank']);
  assert.deepEqual(calls[0].options, { stdio: ['ignore', 'ignore', 'pipe'] });
  assert.deepEqual(await launched.close(), []);
  assert.equal(calls.length, 1);
  assert.deepEqual(runs, []);
});

test('on Linux the browser starts without its sandbox', async t => {
  const { start, calls } = fake({ port: 9 });
  await launchBrowser('browser', folder(t), { deadlineMs: 5000, closeMs: 100, platform: 'linux', start });
  assert.deepEqual(calls[0].args.slice(5), ['--window-size=1440,900', '--no-sandbox', '--disable-dev-shm-usage', 'about:blank']);
});

test('a browser that fails to start is reported at once, with its exit and stderr', async t => {
  const { start } = fake({ exit: { code: 3 } });
  const { run, calls } = runner([]);
  const began = Date.now();
  await assert.rejects(launchBrowser('browser.exe', folder(t), { deadlineMs: 20000, closeMs: 100, platform: 'win32', start, run }),
    /^Error: the browser never reported a DevTools port: it exited with \{"code":3,"signal":null\} after 20 s; browser\.exe --headless=new .*; stderr: a line on stderr$/);
  assert.ok(Date.now() - began < 5000);
  assert.deepEqual(calls, []);
});

test('a browser that exits with 0 and never writes a port fails at the deadline', async t => {
  const { start } = fake({ exit: { code: 0 } });
  const { run, calls } = runner([]);
  await assert.rejects(launchBrowser('browser.exe', folder(t), { deadlineMs: 600, closeMs: 100, platform: 'win32', start, run }), /it exited with \{"code":0,"signal":null\} after 1 s/);
  assert.deepEqual(calls, []);
});

test('a browser that never writes a port and keeps running is stopped and reported', async t => {
  const { start, calls } = fake();
  const { run } = runner([]);
  const started = (path, args, options) => Object.assign(start(path, args, options), { pid: sleeper(t).pid });
  await assert.rejects(launchBrowser('browser', folder(t), { deadlineMs: 300, closeMs: 100, platform: 'linux', start: started, run }), /still running after 0 s; .*; stderr: a line on stderr$/);
  assert.deepEqual(calls.at(-1), { kill: 'SIGKILL' });
});

const browserPath = findBrowser();

test('a real browser reports its port, and close leaves nothing listening on it', { skip: browserPath ? false : 'No Chrome or Edge was found.' }, async t => {
  const root = folder(t);
  const launched = await launchBrowser(browserPath, root);
  const version = await fetch('http://127.0.0.1:' + launched.debugPort + '/json/version').then(response => response.json());
  assert.ok(version.webSocketDebuggerUrl);
  assert.deepEqual(await launched.close(), []);
  rmSync(root, { recursive: true });
  await assert.rejects(fetch('http://127.0.0.1:' + launched.debugPort + '/json/version'));
});

const profileOf = root => join(root, 'browser-profile');

async function launchOnWindows(t, { query = '', queryError = null, queryStderr = '', queryThrows = null, taskkillThrows = null, queryMs = 0, exitMs = 0, launch = {}, ...options } = {}) {
  const root = folder(t);
  const log = [];
  const held = sleeper(t);
  const { start, calls, children } = fake({ port: 9, pid: held.pid, ...options });
  const { run, calls: runs } = runner(log, {
    taskkill: () => setTimeout(() => { log.push('exit'); children[0].emit('exit', 1, null); }, exitMs),
    taskkillThrows,
    query,
    queryError,
    queryStderr,
    queryThrows,
    queryMs,
  });
  const launched = await launchBrowser('browser.exe', root, { deadlineMs: 5000, closeMs: 50, platform: 'win32', start, run, ...launch });
  return { root, log, calls, children, runs, launched, pid: held.pid };
}

test('on Windows close waits for the main process to exit after taskkill, then for the process query', async t => {
  const { log, launched, runs, pid } = await launchOnWindows(t, { exitMs: 300, queryMs: 200 });
  await launched.close();
  log.push('closed');
  assert.deepEqual(log, ['taskkill', 'exit', 'query', 'query-done', 'closed']);
  assert.equal(runs[0].file, 'taskkill');
  assert.deepEqual(runs[0].options, { timeout: 30000, windowsHide: true });
  assert.deepEqual(runs[0].args, ['/pid', String(pid), '/T', '/F']);
});

test('on Windows close goes on when the main process reports an error instead of an exit', async t => {
  const log = [];
  const { start, children } = fake({ port: 9, pid: sleeper(t).pid });
  const { run, calls } = runner(log, { taskkill: () => setTimeout(() => children[0].emit('error', new Error('gone')), 100) });
  const launched = await launchBrowser('browser.exe', folder(t), { deadlineMs: 5000, closeMs: 50, platform: 'win32', start, run });
  const began = Date.now();
  assert.deepEqual(await launched.close(), []);
  assert.ok(Date.now() - began < 5000);
  assert.deepEqual(log, ['taskkill', 'query', 'query-done']);
  assert.equal(querying(calls).length, 1);
});

test('on Windows the process query is one PowerShell call that names the profile only in its environment', async t => {
  const { root, launched, runs } = await launchOnWindows(t, { exitMs: 10 });
  await launched.close();
  const [query] = querying(runs);
  const profile = profileOf(root);
  assert.equal(query.file, 'powershell');
  assert.equal(query.options.timeout, 60000);
  assert.deepEqual(Object.entries(query.options.env ?? {}).filter(([, value]) => value === profile).length, 1);
  const script = query.args.join('\n');
  assert.ok(!script.includes(profile));
  for (const needle of ['Win32_Process', 'Get-CimInstance', 'CommandLine', 'IndexOf', 'OrdinalIgnoreCase', '--type=', '200', '30']) assert.ok(script.includes(needle), needle);
  assert.ok(!/-like|-match/i.test(script));
});

test('on Windows close resolves to one entry per leftover process the query lists', async t => {
  const { launched } = await launchOnWindows(t, { exitMs: 10, query: '4120 renderer\r\n4188 browser\n\n' });
  assert.deepEqual(await launched.close(), ['4120 renderer', '4188 browser']);
});

test('on Windows close resolves to one entry per query failure shape and never repeats the script', async t => {
  const command = 'Command failed: powershell -NoProfile -NonInteractive -Command ' + expectedScript;
  const realStderr = 'Get-CimInstance : Invalid class \r\nAt line:2 char:12\r\n+ $found = @(Get-CimInstance Win32_ProcessNope | Where-Object { $_.Proc ...\r\n+            ~~~~...\r\n    + CategoryInfo : MetadataError: ...\r\n    + FullyQualifiedErrorId : HRESULT 0x80041010,...\r\n \r\n';
  for (const [failure, stderr, entry] of [
    [Object.assign(new Error('spawn powershell ENOENT'), { code: 'ENOENT' }), '', 'process query failed: spawn powershell ENOENT'],
    [Object.assign(new Error(command), { code: null, killed: true, signal: 'SIGTERM' }), '', 'process query failed: timed out after 60 s'],
    [Object.assign(new Error(command + ' Get-CimInstance : Invalid class'), { code: 1, killed: false, signal: null }), realStderr, 'process query failed: exit 1: Get-CimInstance : Invalid class'],
    [Object.assign(new Error(command), { code: 1, killed: false, signal: null }), '\r\n  \r\nfirst real line\r\nsecond', 'process query failed: exit 1: first real line'],
    [Object.assign(new Error(command), { code: 1, killed: false, signal: null }), '\nfirst real line\nsecond', 'process query failed: exit 1: first real line'],
  ]) {
    const { launched } = await launchOnWindows(t, { exitMs: 10, queryError: failure, queryStderr: stderr });
    const left = await launched.close();
    assert.deepEqual(left, [entry]);
    assert.ok(!left[0].includes('ErrorActionPreference'));
  }
});

test('on Windows a query failure with only killed or only a signal is reported as a timeout', async t => {
  const command = 'Command failed: powershell -NoProfile -NonInteractive -Command ' + expectedScript;
  for (const extra of [{ killed: true }, { killed: true, signal: null }, { signal: 'SIGTERM' }, { killed: false, signal: 'SIGTERM' }]) {
    const { launched } = await launchOnWindows(t, { exitMs: 10, queryError: Object.assign(new Error(command), { code: null, ...extra }) });
    assert.deepEqual(await launched.close(), ['process query failed: timed out after 60 s']);
  }
});

test('on Windows a query that exits non-zero with no stderr anywhere is reported with an empty reason', async t => {
  const command = 'Command failed: powershell -NoProfile -NonInteractive -Command ' + expectedScript;
  for (const failure of [Object.assign(new Error(command), { code: 1 }), Object.assign(new Error(command), { code: 1, killed: false, signal: null })]) {
    const { launched } = await launchOnWindows(t, { exitMs: 10, queryError: failure });
    assert.deepEqual(await launched.close(), ['process query failed: exit 1: ']);
  }
});

test('on Windows the query runs when the main process exited before close was called', async t => {
  const log = [];
  const { start, children, calls } = fake({ port: 9, pid: sleeper(t).pid });
  const { run, calls: runs } = runner(log, { query: '77 utility' });
  const launched = await launchBrowser('browser.exe', folder(t), { deadlineMs: 5000, closeMs: 50, platform: 'win32', start, run });
  children[0].emit('exit', 0, null);
  assert.deepEqual(await launched.close(), ['77 utility']);
  assert.deepEqual(log, ['query', 'query-done']);
  assert.deepEqual(runs.map(call => call.file), ['powershell']);
  assert.equal(calls.filter(call => 'kill' in call).length, 0);
});

test('on Windows a browser that never got a PID runs no query', async t => {
  const { start } = fake({ port: 9 });
  const { run, calls } = runner([]);
  const launched = await launchBrowser('browser.exe', folder(t), { deadlineMs: 5000, closeMs: 50, platform: 'win32', start, run });
  assert.deepEqual(await launched.close(), []);
  assert.deepEqual(calls, []);
});

test('on Windows a launch failure keeps its message and appends what the query found', async t => {
  const prefix = 'the browser never reported a DevTools port: ';
  for (const [query, queryError, appended] of [['91 gpu-process', null, '91 gpu-process'], ['', new Error('boom'), 'process query failed: boom']]) {
    const log = [];
    const { start, children } = fake({ pid: sleeper(t).pid });
    const { run } = runner(log, { taskkill: () => setTimeout(() => { log.push('exit'); children[0].emit('exit', 1, null); }, 10), query, queryError });
    await assert.rejects(launchBrowser('browser.exe', folder(t), { deadlineMs: 300, closeMs: 50, platform: 'win32', start, run }), error => {
      assert.ok(error.message.startsWith(prefix));
      assert.ok(error.message.includes('stderr: a line on stderr'));
      assert.ok(error.message.includes(appended));
      return true;
    });
    assert.deepEqual(log, ['taskkill', 'exit', 'query', 'query-done']);
  }
});

for (const platform of ['linux', 'darwin']) {
  test('on ' + platform + ' close kills the browser, waits for its exit and runs no query', async t => {
    const { start, calls } = fake({ port: 9, pid: sleeper(t).pid });
    const { run, calls: runs } = runner([]);
    const launched = await launchBrowser('browser', folder(t), { deadlineMs: 5000, closeMs: 50, platform, start, run });
    await launched.close();
    assert.deepEqual(calls.filter(call => 'kill' in call), [{ kill: 'SIGKILL' }]);
    assert.deepEqual(runs, []);
  });
}

function holder(t, args) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], { stdio: 'ignore' });
  const gone = new Promise(resolve => child.once('exit', resolve));
  t.after(async () => { child.kill(); await gone; });
  return { child, gone };
}

async function closeAgainst(t, holderArgs, rewrite = script => script) {
  const root = folder(t);
  const children = [];
  const { start } = fake({ port: 9, pid: sleeper(t).pid });
  const started = (path, args, options) => { const child = start(path, args, options); children.push(child); return child; };
  const run = (file, args, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    if (file !== 'taskkill') return execFile(file, args.map(rewrite), options, callback);
    children[0].emit('exit', 1, null);
    callback(null, '', '');
  };
  const launched = await launchBrowser('browser.exe', root, { deadlineMs: 5000, closeMs: 50, platform: 'win32', start: started, run });
  return { launched, held: holder(t, holderArgs(profileOf(root))) };
}

test('on Windows the real process query waits while a process names the profile in any letter case, then lets go', { skip: process.platform !== 'win32' }, async t => {
  const { launched, held } = await closeAgainst(t, profile => ['--type=gpu-process', '--user-data-dir="' + profile.toUpperCase() + '"']);
  let result = null;
  const closing = launched.close().then(value => { result = value; });
  await wait(4000);
  assert.equal(result, null);
  held.child.kill();
  await held.gone;
  await closing;
  assert.deepEqual(result, []);
});

test('on Windows a failing CIM query through the real query path resolves to one process query failed entry', { skip: process.platform !== 'win32' }, async t => {
  const { launched } = await closeAgainst(t, profile => ['--type=gpu-process', '--user-data-dir="' + profile + '"'], script => script.replace('Win32_Process', 'Win32_ProcessNope'));
  const left = await launched.close();
  assert.equal(left.length, 1);
  assert.match(left[0], /^process query failed: exit 1: /);
  assert.ok(left[0].includes('Invalid class'));
  assert.ok(!left[0].includes('$ErrorActionPreference'));
  assert.ok(!/\r|\n|\$found|Where-Object/.test(left[0]));
});

test('on Windows the real process query ignores a process that names another folder', { skip: process.platform !== 'win32' }, async t => {
  const { launched } = await closeAgainst(t, profile => ['--type=renderer', '--user-data-dir="' + join(dirname(profile), 'elsewhere') + '"']);
  assert.deepEqual(await launched.close(), []);
});

const expectedScript = [
  "$ErrorActionPreference = 'Stop'",
  '$p = $env:SF_BROWSER_PROFILE; $me = $PID; $until = (Get-Date).AddSeconds(30)',
  'do {',
  '  $found = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -and $_.CommandLine.IndexOf($p, [StringComparison]::OrdinalIgnoreCase) -ge 0 })',
  '  if ($found.Count -eq 0) { break }',
  '  Start-Sleep -Milliseconds 200',
  '} while ((Get-Date) -lt $until)',
  'foreach ($x in $found) {',
  `  $t = [regex]::Match($x.CommandLine, '--type=([^ "]+)')`,
  '  $kind = if ($t.Success) { $t.Groups[1].Value } else { "browser" }',
  '  "$($x.ProcessId) $kind"',
  '}',
].join('\n');

const flagsOf = root => ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profileOf(root), '--no-first-run', '--disable-gpu', '--window-size=1440,900'].join(' ');

function timersWatch(t, delays) {
  const pending = new Map();
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  globalThis.setTimeout = (callback, ms, ...rest) => {
    const timer = set(callback, ms, ...rest);
    if (delays.includes(ms)) pending.set(timer, ms);
    return timer;
  };
  globalThis.clearTimeout = timer => {
    pending.delete(timer);
    return clear(timer);
  };
  t.after(() => {
    globalThis.setTimeout = set;
    globalThis.clearTimeout = clear;
    for (const timer of pending.keys()) clear(timer);
  });
  return pending;
}

function fetchWatch(t) {
  const urls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    urls.push(String(url));
    return { json: async () => ({}) };
  };
  t.after(() => { globalThis.fetch = original; });
  return urls;
}

test('on Windows the process query is exactly one PowerShell call with the full script, its arguments and its options', async t => {
  const { root, launched, runs } = await launchOnWindows(t, { exitMs: 10 });
  await launched.close();
  assert.equal(querying(runs).length, 1);
  const [query] = querying(runs);
  assert.equal(query.file, 'powershell');
  assert.deepEqual(query.args, ['-NoProfile', '-NonInteractive', '-Command', expectedScript]);
  assert.deepEqual(query.options, { env: { ...process.env, SF_BROWSER_PROFILE: profileOf(root) }, timeout: 60000, windowsHide: true });
});

test('on Windows the query output is split on CRLF and LF and each line is trimmed', async t => {
  const { launched } = await launchOnWindows(t, { exitMs: 10, query: '  4120 renderer  \r\n\t4188 browser\t\r\n\r\n91 gpu-process\n  \n' });
  assert.deepEqual(await launched.close(), ['4120 renderer', '4188 browser', '91 gpu-process']);
});

test('on Windows a run that throws while starting the query is reported as a query failure', async t => {
  const { launched } = await launchOnWindows(t, { exitMs: 10, queryThrows: new Error('no powershell') });
  assert.deepEqual(await launched.close(), ['process query failed: no powershell']);
});

test('on Windows close never rejects when taskkill cannot run', async t => {
  const { launched, runs } = await launchOnWindows(t, { taskkillThrows: new Error('taskkill broke') });
  assert.deepEqual(await launched.close(), ['close failed: taskkill broke']);
  assert.deepEqual(querying(runs), []);
});

test('a browser that reports an error instead of an exit is reported at once with that error', async t => {
  const { start } = fake({ error: new Error('spawn browser.exe ENOENT') });
  const root = folder(t);
  const began = Date.now();
  await assert.rejects(launchBrowser('browser.exe', root, { deadlineMs: 20000, closeMs: 100, platform: 'win32', start }), error => {
    assert.equal(error.message, 'the browser never reported a DevTools port: it exited with {"code":null,"signal":null,"error":"Error: spawn browser.exe ENOENT"} after 20 s; browser.exe ' +
      flagsOf(root) + '; stderr: a line on stderr');
    return true;
  });
  assert.ok(Date.now() - began < 5000);
});

test('a launch failure of a browser still running with nothing on stderr says so', async t => {
  const { start } = fake({ stderr: null });
  const root = folder(t);
  await assert.rejects(launchBrowser('browser.exe', root, { deadlineMs: 500, closeMs: 50, platform: 'win32', start }), error => {
    assert.equal(error.message, 'the browser never reported a DevTools port: still running after 1 s; browser.exe ' + flagsOf(root) + '; stderr: (empty)');
    return true;
  });
});

test('a launch failure lists every leftover process, joined by a comma and a space', async t => {
  const root = folder(t);
  const { start, children } = fake({ pid: sleeper(t).pid });
  const { run } = runner([], { taskkill: () => setTimeout(() => children[0].emit('exit', 1, null), 10), query: '91 gpu-process\n92 renderer\n' });
  await assert.rejects(launchBrowser('browser.exe', root, { deadlineMs: 300, closeMs: 50, platform: 'win32', start, run }), error => {
    assert.equal(error.message, 'the browser never reported a DevTools port: still running after 0 s; browser.exe ' + flagsOf(root) +
      '; stderr: a line on stderr; still on the profile: 91 gpu-process, 92 renderer');
    return true;
  });
});

test('the browser is asked to close only when it reported a DevTools port', async t => {
  const urls = fetchWatch(t);
  const { launched } = await launchOnWindows(t, { exitMs: 10 });
  await launched.close();
  assert.deepEqual(urls, ['http://127.0.0.1:9/json/version']);
  urls.length = 0;
  const { start } = fake({ exit: { code: 3 } });
  await assert.rejects(launchBrowser('browser.exe', folder(t), { deadlineMs: 5000, closeMs: 50, platform: 'win32', start }), /exited with/);
  assert.deepEqual(urls, []);
});

test('on Windows a DevTools answer that is not JSON still ends in the kill, the exit wait and the process query', async t => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
  t.after(() => { globalThis.fetch = original; });
  const { launched, runs } = await launchOnWindows(t, { exitMs: 10, query: '91 gpu-process\n' });
  assert.deepEqual(await launched.close(), ['91 gpu-process']);
  assert.deepEqual(runs.map(call => call.file), ['taskkill', 'powershell']);
});

test('a launch failure of a browser that was never asked to close is killed at once, not after closeMs', async t => {
  const { start, calls } = fake({ pid: sleeper(t).pid });
  const { run } = runner([]);
  const began = Date.now();
  await assert.rejects(launchBrowser('browser', folder(t), { deadlineMs: 300, closeMs: 20000, platform: 'linux', start, run }), /still running after 0 s/);
  assert.ok(Date.now() - began < 5000);
  assert.deepEqual(calls.at(-1), { kill: 'SIGKILL' });
});

test('a launch failure of a browser killed after hanging still says it was running', async t => {
  const { start, children } = fake({ pid: sleeper(t).pid });
  const { run } = runner([], { taskkill: () => setTimeout(() => children[0].emit('exit', 1, null), 10), query: '91 gpu-process' });
  await assert.rejects(launchBrowser('browser.exe', folder(t), { deadlineMs: 300, closeMs: 50, platform: 'win32', start, run }), /port: still running after 0 s; .*; still on the profile: 91 gpu-process$/);
});

test('close leaves no timer pending when the main process exits first', async t => {
  const pending = timersWatch(t, [123457]);
  const { start, children } = fake({ port: 9, pid: sleeper(t).pid });
  const { run } = runner([]);
  const launched = await launchBrowser('browser.exe', folder(t), { deadlineMs: 5000, closeMs: 123457, platform: 'win32', start, run });
  children[0].emit('exit', 0, null);
  await launched.close();
  assert.equal(pending.size, 0);
});

test('close leaves no timer pending when the main process exits after taskkill', async t => {
  const pending = timersWatch(t, [30000]);
  const { launched } = await launchOnWindows(t, { exitMs: 10 });
  await launched.close();
  assert.equal(pending.size, 0);
});

function stubFetch(t, stub) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  t.after(() => { globalThis.fetch = original; });
}

test('on Windows a DevTools answer with a bad socket address still ends in the kill, the exit wait and the process query', async t => {
  stubFetch(t, async () => ({ json: async () => ({ webSocketDebuggerUrl: 'not a socket address' }) }));
  const { launched, runs } = await launchOnWindows(t, { exitMs: 10, query: '91 gpu-process\n' });
  assert.deepEqual(await launched.close(), ['91 gpu-process']);
  assert.deepEqual(runs.map(call => call.file), ['taskkill', 'powershell']);
});

test('on Windows a browser that exits within closeMs of the close request is not killed', async t => {
  let children;
  stubFetch(t, async () => {
    setTimeout(() => children[0].emit('exit', 0, null), 20);
    return { json: async () => ({}) };
  });
  const started = await launchOnWindows(t, { exitMs: 10, launch: { closeMs: 2000 } });
  children = started.children;
  const began = Date.now();
  assert.deepEqual(await started.launched.close(), []);
  assert.ok(Date.now() - began < 1500);
  assert.deepEqual(started.runs.map(call => call.file), ['powershell']);
});

test('on Windows a DevTools port that never answers is given up on after closeMs, then the kill, the exit wait and the process query run', { timeout: 10000 }, async t => {
  const signals = [];
  stubFetch(t, (url, init) => {
    const signal = init?.signal;
    signals.push(signal);
    if (!(signal instanceof AbortSignal)) return new Promise(() => {});
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  const { launched, runs } = await launchOnWindows(t, { exitMs: 10, query: '91 gpu-process\n' });
  const began = Date.now();
  assert.deepEqual(await launched.close(), ['91 gpu-process']);
  assert.ok(Date.now() - began < 3000);
  assert.ok(signals.length > 0 && signals.every(signal => signal instanceof AbortSignal));
  assert.deepEqual(runs.map(call => call.file), ['taskkill', 'powershell']);
});
