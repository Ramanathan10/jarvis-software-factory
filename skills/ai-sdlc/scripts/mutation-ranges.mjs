#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const passRef = branch => 'refs/worktree/ai-sdlc/mutation-pass/' + branch;

function run(repoDir, args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', '-C', repoDir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (result.error) throw result.error;
  return result;
}

function git(repoDir, args) {
  const result = run(repoDir, args);
  if (result.status !== 0) throw new Error('git ' + args.join(' ') + ' failed: ' + result.stderr.trim());
  return result.stdout;
}

const bytewise = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

const escapes = { t: 9, n: 10, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, '\\': 92 };

function unquote(text) {
  if (!text.startsWith('"')) return text;
  const bytes = [];
  const inner = text.slice(1, -1);
  for (let index = 0; index < inner.length; index++) {
    if (inner[index] !== '\\') bytes.push(...Buffer.from(inner[index]));
    else if (/^[0-7]{3}/.test(inner.slice(index + 1))) {
      bytes.push(parseInt(inner.slice(index + 1, index + 4), 8));
      index += 3;
    } else bytes.push(escapes[inner[++index]]);
  }
  return Buffer.from(bytes).toString('utf8');
}

const field = text => unquote(text.replace(/\t$/, ''));

function parse(diff) {
  const files = [];
  let file;
  let old;
  let inHunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = { path: '', hunks: [], body: [] };
      files.push(file);
      inHunk = false;
    } else if (!inHunk && line.startsWith('--- ')) {
      old = field(line.slice(4)).replace(/^a\//, '');
    } else if (!inHunk && line.startsWith('+++ ')) {
      const path = field(line.slice(4));
      file.path = path === '/dev/null' ? old : path.replace(/^b\//, '');
    } else if (line.startsWith('@@ ')) {
      inHunk = true;
      const [, , , start, count] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      file.hunks.push({ start: Number(start), count: count === undefined ? 1 : Number(count) });
    } else if (inHunk && (line.startsWith('+') || line.startsWith('-'))) {
      file.body.push(line);
    }
  }
  return files.filter(entry => entry.hunks.length);
}

const diff = (repoDir, from, to) => parse(git(repoDir, ['diff', '-U0', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', from + (to ? '...' + to : ''), ...(to ? [] : ['HEAD'])]));

function addedLines(files) {
  const byPath = new Map();
  for (const { path, hunks } of files) {
    const set = byPath.get(path) ?? new Set();
    for (const { start, count } of hunks) for (let line = start; line < start + count; line++) set.add(line);
    byPath.set(path, set);
  }
  return byPath;
}

function patches(files) {
  const byPath = new Map();
  for (const { path, body } of files) byPath.set(path, (byPath.get(path) ?? '') + body.join('\n') + '\n');
  return byPath;
}

function ownLines(repoDir, path, exclude) {
  const blame = run(repoDir, ['blame', '--porcelain', 'HEAD', ...exclude.map(ref => '^' + ref), '--', path]);
  if (blame.status !== 0) return null;
  const own = new Set();
  const boundary = new Set();
  const finals = [];
  for (const row of blame.stdout.split('\n')) {
    const header = /^([0-9a-f]{40}) \d+ (\d+)/.exec(row);
    if (header) finals.push([header[1], Number(header[2])]);
    else if (row === 'boundary') boundary.add(finals.at(-1)[0]);
  }
  for (const [sha, line] of finals) if (!boundary.has(sha)) own.add(line);
  return own;
}

function removals(files) {
  return files.flatMap(({ path, hunks }) => hunks.filter(hunk => hunk.count === 0).map(hunk => ({ path, after: hunk.start })));
}

function toRanges(byPath) {
  const out = [];
  for (const path of [...byPath.keys()].sort(bytewise)) {
    let first;
    let last;
    for (const line of [...byPath.get(path)].sort((a, b) => a - b)) {
      if (last !== undefined && line === last + 1) {
        last = line;
        continue;
      }
      if (first !== undefined) out.push(`${path}:${first}-${last}`);
      first = last = line;
    }
    if (first !== undefined) out.push(`${path}:${first}-${last}`);
  }
  return out;
}

const count = list => list.reduce((sum, item) => {
  const [first, last] = item.slice(item.lastIndexOf(':') + 1).split('-').map(Number);
  return sum + last - first + 1;
}, 0);

const listRemoved = items => items
  .sort((a, b) => bytewise(a.path, b.path) || a.after - b.after)
  .map(({ path, after }) => `${path}:${after}`);

function lastPass(repoDir, head) {
  const branch = run(repoDir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (branch.status !== 0) return { reason: 'no branch checked out' };
  const found = run(repoDir, ['rev-parse', '--verify', '--quiet', passRef(branch.stdout.trim())]);
  if (found.status !== 0) return { reason: 'no last pass' };
  const sha = found.stdout.trim();
  if (run(repoDir, ['cat-file', '-t', sha]).stdout.trim() !== 'commit') return { reason: `last pass ${sha} is not a commit` };
  if (run(repoDir, ['merge-base', '--is-ancestor', sha, head]).status !== 0) return { reason: `last pass ${sha} is not an ancestor of ${head}` };
  return { sha };
}

export function ranges(repoDir, base, { full } = {}) {
  if (run(repoDir, ['rev-parse', '--verify', '--quiet', base + '^{commit}']).status !== 0) throw new Error(`${base} is not a commit`);
  const head = git(repoDir, ['rev-parse', 'HEAD']).trim();
  const pass = full ? { reason: full } : lastPass(repoDir, head);
  const story = diff(repoDir, base, 'HEAD');
  const storyLines = addedLines(story);
  if (!pass.sha) {
    const list = toRanges(storyLines);
    return { run: 'full', reason: pass.reason, ranges: list, lines: count(list), removed: listRemoved(removals(story)) };
  }
  const since = diff(repoDir, pass.sha);
  const sinceLines = addedLines(since);
  const kept = new Map();
  const keep = (path, line) => kept.set(path, (kept.get(path) ?? new Set()).add(line));
  for (const [path, lines] of sinceLines) {
    if (!lines.size) continue;
    const story = ownLines(repoDir, path, [base]);
    const post = ownLines(repoDir, path, [pass.sha, base]);
    if (!story || !post) lines.forEach(line => keep(path, line));
    else {
      for (const line of lines) if (story.has(line)) keep(path, line);
      post.forEach(line => keep(path, line));
    }
  }
  const owned = new Map();
  const storyOwn = path => owned.has(path) ? owned.get(path) : owned.set(path, ownLines(repoDir, path, [base])).get(path);
  const removed = [];
  for (const { path, after } of removals(since)) {
    const own = storyOwn(path);
    const near = [after, after + 1].filter(line => storyLines.get(path)?.has(line) || own?.has(line));
    near.forEach(line => keep(path, line));
    if (near.length) removed.push({ path, after });
  }
  const atPass = patches(diff(repoDir, base, pass.sha));
  const atHead = patches(story);
  const list = toRanges(kept);
  return {
    run: 'incremental',
    from: pass.sha,
    to: head,
    ranges: list,
    lines: count(list),
    removed: listRemoved(removed),
    changed: [...new Set(since.map(file => file.path))].filter(path => atPass.get(path) !== atHead.get(path)).sort(bytewise),
  };
}

export function format(result) {
  const head = result.run === 'full' ? `run: full (${result.reason})` : `run: incremental from ${result.from} to ${result.to}`;
  const rows = [head, `ranges: ${result.ranges.join(',')}`, `lines: ${result.lines}`, `removed: ${result.removed.join(',')}`];
  if (result.run === 'incremental') rows.push(`changed: ${result.changed.join(',')}`);
  return rows.map(row => row.trimEnd()).join('\n') + '\n';
}

export function record(repoDir) {
  const head = git(repoDir, ['rev-parse', 'HEAD']).trim();
  const branch = run(repoDir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (branch.status !== 0) throw new Error('no branch checked out');
  git(repoDir, ['update-ref', passRef(branch.stdout.trim()), head]);
  return head;
}

const usage = 'Usage: node mutation-ranges.mjs ranges <base> [--full <reason>] | record';

function main(args) {
  const [command, base, flag, reason] = args;
  if (command === 'record' && args.length === 1) {
    process.stdout.write(record(process.cwd()) + '\n');
  } else if (command === 'ranges' && base && (args.length === 2 || (args.length === 4 && flag === '--full' && reason))) {
    process.stdout.write(format(ranges(process.cwd(), base, { full: reason })));
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
