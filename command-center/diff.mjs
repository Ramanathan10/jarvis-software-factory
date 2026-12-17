import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PATCH_LIMIT = 5 * 1024 * 1024;
const LINE_LIMIT = 3000;
const UNTRACKED_LIMIT = 200;
const READ = ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false'];
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-relative', '--submodule=short', '-M'];

async function git(cwd, ...args) {
  const { stdout } = await run('git', [...READ, ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: PATCH_LIMIT });
  return stdout;
}
const line = async (...args) => (await git(...args)).trim();
const attempt = promise => promise.catch(() => undefined);
const real = path => { try { return realpathSync.native(path); } catch { return undefined; } };
const same = (a, b) => (process.platform === 'win32' ? a?.toLowerCase() === b?.toLowerCase() : a === b);

async function isCheckout(path) {
  if (typeof path !== 'string' || !existsSync(path)) return false;
  const top = await attempt(line(path, 'rev-parse', '--show-toplevel'));
  return Boolean(top) && same(real(top), real(path));
}

async function defaultBranch(cwd) {
  for (const ref of [await attempt(line(cwd, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD')), 'refs/remotes/origin/main', 'refs/remotes/origin/master']) {
    const commit = ref && await attempt(line(cwd, 'rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}'));
    if (commit) return commit;
  }
  return undefined;
}

async function baseOf(cwd, branch, head) {
  const base = await attempt(line(cwd, 'merge-base', branch, head));
  if (base !== head) return base;
  const merge = (await git(cwd, 'rev-list', '--first-parent', '--ancestry-path', head + '..' + branch)).trim().split('\n').at(-1);
  return merge ? attempt(line(cwd, 'merge-base', merge + '^1', head)) : undefined;
}

export function parseNumstat(text) {
  const parts = text.split('\0');
  const files = [];
  for (let index = 0; index < parts.length - 1; index++) {
    const [added, removed, path] = parts[index].split('\t');
    const file = { path, added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' };
    if (!path) { file.from = parts[++index]; file.path = parts[++index]; }
    files.push(file);
  }
  return files;
}

export function withPatches(files, text) {
  const patches = text.split(/^(?=diff --git )/m).filter(patch => patch.startsWith('diff --git '));
  if (patches.length !== files.length) return null;
  return files.map((file, index) => {
    const start = patches[index].search(/^@@ /m);
    const head = start < 0 ? patches[index] : patches[index].slice(0, start);
    const lines = start < 0 ? [] : patches[index].slice(start).replace(/\n$/, '').split('\n');
    const status = /^new file mode/m.test(head) ? 'added' : /^deleted file mode/m.test(head) ? 'deleted' : file.from ? 'renamed' : /^old mode/m.test(head) && !lines.length && !file.binary ? 'mode' : 'modified';
    return { ...file, status, patch: lines.slice(0, LINE_LIMIT).join('\n'), ...(lines.length > LINE_LIMIT ? { cut: lines.length - LINE_LIMIT } : {}) };
  });
}

async function read(cwd, base, head) {
  const range = ['--end-of-options', base, ...(head ? [head] : []), '--'];
  const files = parseNumstat(await git(cwd, 'diff', ...PLAIN, '--numstat', '-z', ...range));
  try {
    const patched = withPatches(files, await git(cwd, 'diff', ...PLAIN, '-p', '-U3', ...range));
    if (patched) return { files: patched };
  } catch (error) {
    if (error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && !error.killed) throw error;
  }
  return { files, listOnly: true };
}

const none = reason => ({ files: [], reason });

async function recorded(story, others, head) {
  const tried = new Set();
  for (const path of [story.worktree, ...others.filter(other => story.repo && other.repo === story.repo).map(other => other.worktree)]) {
    if (tried.has(path) || !await isCheckout(path)) continue;
    tried.add(path);
    if (!await attempt(git(path, 'cat-file', '-e', head + '^{commit}').then(() => true))) continue;
    const branch = await defaultBranch(path);
    const base = branch && await baseOf(path, branch, head);
    if (!base) return none('The commit this work started from could not be found.');
    return { base, head, ...await read(path, base, head) };
  }
  return none('The commits of this story are no longer on this machine.');
}

export async function storyDiff(story, others = []) {
  const merged = Boolean(story.retro?.mergedAt) || story.prObservation?.status === 'merged' || story.phase === 'closed';
  const head = [story.prObservation?.head, story.readyHead].find(value => HASH.test(value ?? ''));
  try {
    if (merged || !await isCheckout(story.worktree)) return head ? await recorded(story, others, head) : none(merged ? 'No commit was recorded for this story.' : 'The story has no worktree yet.');
    if (await attempt(line(story.worktree, 'symbolic-ref', '--quiet', '--short', 'HEAD')) !== story.branch) return none("The story's worktree is on another branch.");
    const at = await line(story.worktree, 'rev-parse', 'HEAD');
    const branch = await defaultBranch(story.worktree);
    const base = branch && await attempt(line(story.worktree, 'merge-base', branch, at));
    if (!base) return none('The commit this work started from could not be found.');
    const changed = (await git(story.worktree, 'status', '--porcelain', '-z', '--untracked-files=no')).length > 0;
    const untracked = (await git(story.worktree, 'ls-files', '--others', '--exclude-standard', '-z')).split('\0').filter(Boolean);
    return { base, head: at, uncommitted: changed || untracked.length > 0, untracked: untracked.slice(0, UNTRACKED_LIMIT), ...await read(story.worktree, base) };
  } catch {
    return none('Git could not read the changes.');
  }
}
