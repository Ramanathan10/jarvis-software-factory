import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { program } from '../../adapters/harnesses.mjs';
import { isMain } from '../../mission-console/is-main.mjs';

const self = fileURLToPath(import.meta.url);
const windowsJob = fileURLToPath(new URL('./windows-job.ps1', import.meta.url));
const supervise = '"$@" </dev/null 3>&-; printf "%s\n" "$?" >&3; IFS= read -r release';
const win = process.platform === 'win32';

export function harnessProcess(harness, env = process.env) {
  const executable = program(harness, env);
  if (executable.problem) throw new Error(executable.problem);
  return { command: executable.command, env: { ...env, ...executable.env } };
}

export function runOwned(executable, args, { cwd, env, timeout, onOutput = () => {}, onError = () => {} }) {
  const child = win
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', windowsJob], {
      cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, ABLATION_NODE: process.execPath, ABLATION_CHILD: self, ABLATION_COMMAND: JSON.stringify([executable, ...args]) },
    })
    : spawn('sh', ['-c', supervise, 'ablation-worker', executable, ...args], {
      cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onError);
  child.on('error', error => onError(String(error)));

  return new Promise(resolve => {
    let workerCode;
    let timedOut = false;
    let fallback;
    let exited = false;
    child.on('exit', () => { exited = true; });
    const finish = result => {
      clearTimeout(timer);
      clearTimeout(fallback);
      resolve(result);
    };
    function stop() {
      if (fallback) return;
      fallback = setTimeout(() => {
        child.stdio.forEach(stream => stream?.destroy());
        child.unref();
        finish({ code: null, cleanupIncomplete: true });
      }, 5000);
      if (exited || !child.pid) return;
      try {
        if (win) child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        onError(String(error));
      }
    }
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    if (!win) {
      let status = '';
      child.stdio[3].setEncoding('utf8').on('data', chunk => {
        status += chunk;
        if (/^\d+\n$/.test(status)) {
          workerCode = Number(status);
          stop();
        }
      });
    }
    child.once('close', code => {
      const result = win ? code : workerCode ?? code;
      finish({ code: timedOut ? null : result, cleanupIncomplete: false });
    });
  });
}

if (isMain(import.meta.url)) {
  if (process.argv[2] !== '--windows-job-child' || !process.env.ABLATION_COMMAND) {
    console.error('Usage: node owned-process.mjs --windows-job-child (started by the Windows job wrapper)');
    process.exit(125);
  }
  const [command, ...args] = JSON.parse(process.env.ABLATION_COMMAND);
  const env = { ...process.env };
  for (const name of ['ABLATION_NODE', 'ABLATION_CHILD', 'ABLATION_COMMAND']) delete env[name];
  const child = spawn(command, args, { env, stdio: 'inherit', windowsHide: true });
  child.on('error', error => {
    console.error(error.message);
    process.exitCode = 125;
  });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
