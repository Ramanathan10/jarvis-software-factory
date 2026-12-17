import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

const same = (a, b) => {
  try {
    const [left, right] = [a, b].map(path => realpathSync.native(path));
    return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
  } catch {
    return false;
  }
};

export function notGit(root, run = spawnSync) {
  const top = run('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', windowsHide: true });
  return top.status === 0 && same(top.stdout.trim(), root) ? false : 'not a git checkout, so this check of the repository did not run.';
}
