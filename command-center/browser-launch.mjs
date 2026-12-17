import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function findBrowser(env = process.env, exists = existsSync) {
  const named = env.CHROME_PATH && exists(env.CHROME_PATH) ? [env.CHROME_PATH] : [];
  const installed = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ].filter(exists);
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'chrome', 'msedge'];
  const onPath = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
    .flatMap(dir => names.flatMap(name => [join(dir, name), join(dir, name + '.exe')])).filter(exists);
  return [...named, ...installed, ...onPath][0] ?? null;
}

const answers = (port, ms) => fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(ms) }).then(response => response.json()).catch(() => null);

async function askToClose(port, waitMs) {
  const version = await answers(port, waitMs);
  if (!version?.webSocketDebuggerUrl) return;
  await new Promise(resolve => {
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    const done = () => { try { socket.close(); } catch {} resolve(); };
    const timer = setTimeout(done, waitMs);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Browser.close' })), { once: true });
    socket.addEventListener('close', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); done(); }, { once: true });
  });
  for (const until = Date.now() + waitMs; Date.now() < until && await answers(port, waitMs);) await sleep(100);
}

const within = (promise, ms) => new Promise(resolve => {
  const timer = setTimeout(resolve, ms);
  promise.then(() => { clearTimeout(timer); resolve(); });
});

const profileScript = [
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
].join(String.fromCharCode(10));

function queryFailure(error, stderr) {
  if (error.killed || error.signal) return 'process query failed: timed out after 60 s';
  if (typeof error.code === 'number') return 'process query failed: exit ' + error.code + ': ' + (String(stderr || '').split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? '');
  return 'process query failed: ' + error.message;
}

async function leftovers(run, profile) {
  try {
    return await new Promise(resolve => run('powershell', ['-NoProfile', '-NonInteractive', '-Command', profileScript],
      { env: { ...process.env, SF_BROWSER_PROFILE: profile }, timeout: 60000, windowsHide: true },
      (error, stdout, stderr) => resolve(error ? [queryFailure(error, stderr)] : String(stdout).split(/\r?\n/).map(line => line.trim()).filter(Boolean))));
  } catch (error) {
    return [queryFailure(error)];
  }
}

export async function launchBrowser(browserPath, root, { size = '1440,900', deadlineMs = 60000, closeMs = 5000, platform = process.platform, start = spawn, run = execFile } = {}) {
  const profile = join(root, 'browser-profile');
  const flags = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--disable-gpu', '--window-size=' + size];
  if (platform === 'linux') flags.push('--no-sandbox', '--disable-dev-shm-usage');
  const child = start(browserPath, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  let exit = null;
  const exited = new Promise(resolve => {
    child.once('exit', (code, signal) => { exit = { code, signal }; resolve(); });
    child.once('error', error => { exit = { code: null, signal: null, error: String(error) }; resolve(); });
  });
  child.stderr?.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
  const running = () => exit === null;
  const failed = () => exit !== null && exit.code !== 0;
  let debugPort;
  const deadline = Date.now() + deadlineMs;
  while (!debugPort && !failed() && Date.now() < deadline) {
    try { debugPort = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(100); }
  }
  const close = async () => {
    try {
      if (debugPort) {
        await askToClose(debugPort, closeMs).catch(() => {});
        await within(exited, closeMs);
      }
      if (running() && child.pid) {
        if (platform === 'win32') await new Promise(resolve => run('taskkill', ['/pid', String(child.pid), '/T', '/F'], { timeout: 30000, windowsHide: true }, () => resolve()));
        else child.kill('SIGKILL');
        await within(exited, 30000);
      }
      return platform === 'win32' && child.pid ? await leftovers(run, profile) : [];
    } catch (error) {
      return ['close failed: ' + error.message];
    }
  };
  if (!debugPort) {
    const seen = exit;
    const left = await close();
    throw new Error('the browser never reported a DevTools port: ' + (seen ? 'it exited with ' + JSON.stringify(seen) : 'still running') + ' after ' +
      Math.round(deadlineMs / 1000) + ' s; ' + browserPath + ' ' + flags.join(' ') + '; stderr: ' + (errors.trim() || '(empty)') + (left.length ? '; still on the profile: ' + left.join(', ') : ''));
  }
  return { debugPort, close };
}
