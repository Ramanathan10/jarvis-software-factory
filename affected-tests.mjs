#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMain } from './mission-console/is-main.mjs';
import { takeSlot } from './run-slot.mjs';

const TEST = /\.test\.mjs$/;
const END_TO_END = 'e2e/run.mjs';
const MODELS = new Set(['mission-console/lifecycle-model.test.mjs', 'command-center/delivery-model.test.mjs']);
const KEPT = 12;
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\1/g;

const sha = text => createHash('sha1').update(text).digest('hex');
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const names = text => text.split('\0').filter(Boolean);

export function imports(source) {
  return [...source.matchAll(IMPORT)].map(match => match[2]);
}

export function importClosure(root, start) {
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let source;
    try {
      source = readFileSync(join(root, file), 'utf8');
    } catch {
      continue;
    }
    for (const specifier of imports(source)) {
      const path = posix.normalize(posix.join(posix.dirname(file), specifier));
      if (!path.startsWith('..')) queue.push(path);
    }
  }
  return [...seen];
}

export function states(root, preview = new Set()) {
  const memo = new Map();
  const once = (key, work) => {
    if (!memo.has(key)) memo.set(key, work());
    return memo.get(key);
  };
  const file = name => once('f' + name, () => {
    try {
      const path = join(root, name);
      if (statSync(path).isDirectory()) return 'folder';
      return sha(preview.has(name) ? lf(path) : readFileSync(path));
    } catch {
      return 'absent';
    }
  });
  const list = name => once('d' + name, () => {
    try {
      return sha(readdirSync(join(root, name)).filter(entry => entry !== '.git' && entry !== 'node_modules').sort().join('\n'));
    } catch {
      return 'absent';
    }
  });
  const tracked = () => once('t', () => names(git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')));
  const deep = name => once('r' + name, () => {
    const under = name === '.' ? tracked() : tracked().filter(each => each.startsWith(name + '/'));
    return sha(under.map(each => each + '\t' + file(each)).join('\n'));
  });
  return { file, list, deep, known: name => memo.has('f' + name) };
}

export function settled(root, trace, before, after, started) {
  const touched = name => {
    try {
      return statSync(join(root, name)).mtimeMs > started;
    } catch {
      return false;
    }
  };
  for (const [kind, name] of trace) {
    if (kind === 'd' ? touched(name) : kind === 'r' || kind === 'w' ? before.deep(name) !== after.deep(name)
      : before.known(name) ? before.file(name) !== after.file(name) : touched(name)) return false;
  }
  return true;
}

export function recordOf(root, trace, state) {
  const record = { node: process.versions.node.split('.')[0], platform: process.platform, files: {}, lists: {}, deep: {} };
  for (const [kind, name] of trace) {
    if (kind === 'c') for (const each of importClosure(root, name)) record.files[each] = state.file(each);
    else if (kind === 'f') record.files[name] = state.file(name);
    else if (kind === 'd') record.lists[name] = state.list(name);
    else if (kind === 'r') record.deep[name] = state.deep(name);
    else if (kind === 'w') record.deep['.'] = state.deep('.');
  }
  return record;
}

export function stale(record, state) {
  if (record.node !== process.versions.node.split('.')[0] || record.platform !== process.platform) return 'it last passed on another Node.js version or system';
  for (const [name, was] of Object.entries(record.files)) if (state.file(name) !== was) return name + ' changed';
  for (const [name, was] of Object.entries(record.lists)) if (state.list(name) !== was) return 'the files in ' + name + ' changed';
  for (const [name, was] of Object.entries(record.deep)) if (state.deep(name) !== was) return (name === '.' ? 'a file in the repository' : 'a file under ' + name) + ' changed';
  return undefined;
}

export function verdict(records, state) {
  if (!records.length) return 'it has not passed here before';
  let reason;
  for (const record of records) {
    const why = stale(record, state);
    if (!why) return undefined;
    reason ??= why;
  }
  return reason;
}

function store(root) {
  const common = git(root, 'rev-parse', '--git-common-dir').trim();
  const folder = join(isAbsolute(common) ? common : resolve(root, common), 'affected-tests');
  const path = target => join(folder, sha('raw-v1:' + target) + '.json');
  return {
    load(target) {
      try {
        const saved = JSON.parse(readFileSync(path(target), 'utf8'));
        return saved.target === target && Array.isArray(saved.records) ? saved : { records: [] };
      } catch {
        return { records: [] };
      }
    },
    read(target) {
      return this.load(target).records;
    },
    took(target) {
      return this.load(target).ms ?? 0;
    },
    add(target, record, ms) {
      mkdirSync(folder, { recursive: true });
      const same = JSON.stringify(record);
      const records = [record, ...this.read(target).filter(each => JSON.stringify(each) !== same)].slice(0, KEPT);
      const draft = path(target) + '.' + process.pid;
      writeFileSync(draft, JSON.stringify({ target, ms, records }));
      renameSync(draft, path(target));
    },
  };
}

function traces(folder) {
  const byOwner = new Map();
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.log')) continue;
    const rows = readFileSync(join(folder, name), 'utf8').split('\n').filter(Boolean).map(row => row.split('\t'));
    const owner = rows.find(row => row[0] === 'o')?.[1];
    if (!owner) continue;
    const kept = byOwner.get(owner) ?? [];
    kept.push(...rows.filter(row => row[0] !== 'o'));
    byOwner.set(owner, kept);
  }
  return byOwner;
}

const lf = path => Buffer.from(readFileSync(path, 'latin1').replaceAll('\r\n', '\n'), 'latin1');

export function normalizeLineEndings(root, preview = false) {
  const fixed = [];
  for (const line of git(root, 'ls-files', '--eol', '--cached', '--others', '--exclude-standard').split('\n')) {
    const match = /^i\/\S*\s+w\/(crlf|mixed)\s+attr\/(.*?)\s*\t(.*)$/.exec(line);
    if (!match || match[2].includes('-text') || !/\beol=lf\b/.test(match[2])) continue;
    const path = join(root, match[3]);
    if (!preview) writeFileSync(path, lf(path));
    fixed.push(match[3]);
  }
  return fixed;
}

export default async function* reporter(source) {
  for await (const event of source) {
    if (event.type === 'test:summary' && event.data.file) yield [event.data.success ? 'pass' : 'fail', Math.round(event.data.duration_ms), event.data.file].join('\t') + '\n';
  }
}

function tracedEnv(root, folder, owner) {
  const preload = '--import ' + pathToFileURL(fileURLToPath(new URL('./affected-tests-trace.mjs', import.meta.url))).href;
  const env = { ...process.env, AFFECTED_TESTS_ROOT: root, AFFECTED_TESTS_TRACE: folder, RUN_SLOT_HELD: '1', SF_MODEL_CHECK: '1', NODE_OPTIONS: [process.env.NODE_OPTIONS, preload].filter(Boolean).join(' ') };
  delete env.AFFECTED_TESTS_OWNER;
  delete env.NODE_TEST_CONTEXT;
  if (owner) env.AFFECTED_TESTS_OWNER = owner;
  return env;
}

const usage = 'Usage: node affected-tests.mjs [test file ...] [--list] [--why] [--all] [--e2e] [--quick]\n' +
  'Runs each test file unless every file it read is the same as when it last passed here.\n' +
  '  test file  run these files whatever has changed\n' +
  '  --list     print the test files that would run, and run nothing\n' +
  '  --why      say what changed for each test file that runs\n' +
  '  --all      run every test file (add --e2e to force the end-to-end run too)\n' +
  '  --quick    leave out the two model tests; not with --e2e or --all\n' +
  '  --e2e      also run node e2e/run.mjs, unless --all is absent and everything it read is the same as when it last passed';

function runTests(root, folder, run, finished) {
  const results = join(folder, 'results.txt');
  const self = pathToFileURL(fileURLToPath(import.meta.url)).href;
  let read = 0;
  const drain = () => {
    if (!existsSync(results)) return;
    const text = readFileSync(results, 'utf8');
    const end = text.lastIndexOf('\n') + 1;
    for (const row of text.slice(read, end).split('\n').filter(Boolean)) {
      const [outcome, ms, file] = row.split('\t');
      finished(relative(root, file).split(sep).join('/'), outcome === 'pass', Number(ms));
    }
    read = end;
  };
  return new Promise(done => {
    const child = spawn(process.execPath, [
      '--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
      '--test-reporter=' + self, '--test-reporter-destination=' + results, ...run,
    ], { cwd: root, stdio: 'inherit', env: tracedEnv(root, folder) });
    const timer = setInterval(drain, 1000);
    const end = status => {
      clearInterval(timer);
      drain();
      done(status);
    };
    child.on('error', () => end(1));
    child.on('close', code => end(code ?? 1));
  });
}

export async function main(argv, root = fileURLToPath(new URL('.', import.meta.url))) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      list: { type: 'boolean' }, all: { type: 'boolean' }, e2e: { type: 'boolean' }, why: { type: 'boolean' }, quick: { type: 'boolean' },
    } }));
  } catch (error) {
    console.error(error.message + '\n' + usage);
    return 2;
  }
  if (values.quick && (values.e2e || values.all)) {
    console.error('--quick leaves out the models and the end-to-end run; drop --e2e and --all');
    return 1;
  }
  root = resolve(root);
  const normalized = normalizeLineEndings(root, values.list);
  if (!values.list) for (const file of normalized) console.log('Line endings set to LF: ' + file);
  const tests = names(git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')).filter(file => TEST.test(file) && existsSync(join(root, file)) && !(values.quick && MODELS.has(file))).sort();
  const asked = positionals.map(file => relative(root, resolve(root, file)).split(sep).join('/'));
  const left = values.quick ? asked.filter(file => MODELS.has(file)) : [];
  if (left.length) {
    console.error('--quick leaves out ' + left.join(', ') + '; drop --quick to run it');
    return 1;
  }
  const unknown = asked.filter(file => !tests.includes(file));
  if (unknown.length) {
    console.error('Not a test file in this repository: ' + unknown.join(', ') + '\n' + usage);
    return 2;
  }
  const saved = store(root);
  let state = states(root, new Set(values.list ? normalized : []));
  state.deep('.');
  const reasons = new Map();
  for (const test of tests) {
    const reason = asked.includes(test) ? 'you named it' : values.all ? '--all' : asked.length ? undefined : verdict(saved.read(test), state);
    if (reason) reasons.set(test, reason);
  }
  const endToEnd = values.e2e && existsSync(join(root, END_TO_END)) ? (values.all ? '--all' : verdict(saved.read(END_TO_END), state)) : undefined;
  if (values.list) {
    for (const test of reasons.keys()) console.log(test);
    if (endToEnd) console.log(END_TO_END);
    return 0;
  }
  const run = [...reasons.keys()].sort((a, b) => saved.took(a) - saved.took(b));
  console.log(`Running ${run.length} of ${tests.length} test files; ${tests.length - run.length} read nothing that changed since they last passed.`);
  if (values.why) for (const [test, reason] of reasons) console.log('  ' + test + ': ' + reason);
  let status = 0;
  const release = run.length || endToEnd ? await takeSlot() : () => {};
  const folder = mkdtempSync(join(tmpdir(), 'affected-tests-'));
  try {
    if (run.length) {
      const started = Date.now();
      const before = state;
      status = await runTests(root, folder, run, (test, passed, ms) => {
        const traced = traces(folder).get(test);
        if (!passed || !traced) return;
        const after = states(root);
        if (settled(root, traced, before, after, started)) saved.add(test, recordOf(root, traced, after), ms);
        else console.log('Not recorded, a file it read changed during the run: ' + test);
      });
      state = states(root);
    }
    if (values.e2e && status === 0) {
      if (!endToEnd) console.log('node ' + END_TO_END + ' read nothing that changed since it last passed.');
      else {
        console.log('Running node ' + END_TO_END + ': ' + endToEnd + '.');
        const trace = mkdtempSync(join(folder, 'e2e-'));
        const before = state;
        const started = Date.now();
        status = spawnSync(process.execPath, [END_TO_END], { cwd: root, stdio: 'inherit', env: tracedEnv(root, trace, END_TO_END) }).status ?? 1;
        const traced = traces(trace).get(END_TO_END);
        const after = states(root);
        if (status === 0 && traced && settled(root, traced, before, after, started)) saved.add(END_TO_END, recordOf(root, [['c', END_TO_END], ...traced], after), 0);
      }
    }
  } finally {
    release();
    rmSync(folder, { recursive: true, force: true });
  }
  return status;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
