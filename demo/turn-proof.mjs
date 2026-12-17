import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const scripted = fileURLToPath(new URL('../e2e/scripted.mjs', import.meta.url));

const quoted = text => (process.platform === 'win32' && /[ \t]/.test(text) ? '"' + text + '"' : text);

export function isTurn(found, { session, at }) {
  if (!found || typeof session !== 'string' || !/^[A-Za-z0-9-]+$/.test(session)) return false;
  return found.line.startsWith(quoted(process.execPath) + ' ' + quoted(scripted) + ' ') &&
    new RegExp(' (--session-id|--resume) ' + session + '( |$)').test(found.line) &&
    found.created <= Date.parse(at);
}

export function readProcess(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return undefined;
  if (process.platform === 'win32') {
    const query = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter 'ProcessId=" + pid + "' | " +
      "ForEach-Object { @{ line = $_.CommandLine; created = $_.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress }";
    const listed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    if (listed.status !== 0) return undefined;
    try {
      const { line, created } = JSON.parse(listed.stdout);
      return line ? { line, created: Date.parse(created) } : undefined;
    } catch {
      return undefined;
    }
  }
  const listed = spawnSync('ps', ['-ww', '-o', 'lstart=,args=', '-p', String(pid)], { encoding: 'utf8', timeout: 30000, env: { ...process.env, LC_ALL: 'C' } });
  const found = /^\s*(\w{3} \w{3} +\d+ [\d:]{8} \d{4}) +(.*)$/m.exec(listed.status === 0 ? listed.stdout : '');
  return found ? { line: found[2].trimEnd(), created: Date.parse(found[1]) } : undefined;
}

const proofScript = [
  "$ErrorActionPreference = 'Stop'",
  '$id = [int]$env:DEMO_PID',
  '$p = Get-Process -Id $id -ErrorAction SilentlyContinue',
  'if (-not $p) { exit 3 }',
  'try { $null = $p.Handle } catch { exit 4 }',
  '$started = $p.StartTime.ToUniversalTime()',
  '$started = $started.AddTicks(-($started.Ticks % 10000))',
  "$c = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id)",
  'if (-not $c -or -not $c.CommandLine) { exit 4 }',
  '$line = $c.CommandLine',
  '$at = [DateTimeOffset]::Parse($env:DEMO_AT, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime',
  '$apart = [Math]::Abs(($c.CreationDate.ToUniversalTime() - $started).TotalSeconds)',
  "if (-not $line.StartsWith($env:DEMO_PREFIX, [StringComparison]::Ordinal) -or $line -cnotmatch (' (--session-id|--resume) ' + $env:DEMO_SESSION + '( |$)') -or $started -gt $at -or $apart -gt 2) { exit 4 }",
  'try { $p.Kill() } catch { if ($p.HasExited) { exit 3 } else { exit 5 } }',
  'exit 0',
].join('; ');

function stopOnWindows(pid, { session, at }) {
  const time = Date.parse(at);
  if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isFinite(time) || typeof session !== 'string' || !/^[A-Za-z0-9-]+$/.test(session)) return 'unproven';
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', proofScript], {
    encoding: 'utf8', timeout: 30000, windowsHide: true,
    env: { ...process.env, DEMO_PID: String(pid), DEMO_SESSION: session, DEMO_AT: new Date(time).toISOString(), DEMO_PREFIX: quoted(process.execPath) + ' ' + quoted(scripted) + ' ' },
  });
  if (run.status === 0) return 'stopped';
  return run.status === 3 ? 'gone' : 'unproven';
}

export function stopTurn(pid, proof) {
  if (process.platform === 'win32') return stopOnWindows(pid, proof);
  if (!isTurn(readProcess(pid), proof)) return 'unproven';
  try {
    process.kill(-pid, 'SIGKILL');
    return 'stopped';
  } catch (error) {
    return error.code === 'ESRCH' ? 'gone' : 'unproven';
  }
}
