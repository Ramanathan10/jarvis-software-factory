import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { imports, stale, verdict } from './affected-tests.mjs';

const runner = pathToFileURL(fileURLToPath(new URL('./affected-tests.mjs', import.meta.url))).href;
const root = realpathSync(mkdtempSync(join(tmpdir(), 'affected-tests-fixture-')));
after(() => rmSync(root, { recursive: true, force: true }));

const put = (name, text) => writeFileSync(join(root, name), text);
let slots = {};
const command = args => {
  const code = `const { main } = await import(${JSON.stringify(runner)}); process.exitCode = await main(${JSON.stringify(args)}, ${JSON.stringify(root)});`;
  return [process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 120000, env: { ...process.env, RUN_SLOT_HELD: '', RUN_SLOT_DIR: join(root, '.git', 'run-slots'), ...slots } }];
};
const drive = (...args) => {
  const run = spawnSync(...command(args));
  return { status: run.status, out: run.stdout + run.stderr };
};
const start = (args, seen = () => {}) => {
  const child = spawn(...command(args));
  let out = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => seen(out += chunk));
  const done = new Promise((resolve, reject) => child.on('error', reject).on('close', status => resolve({ status, out })));
  return { child, done };
};
const listed = () => drive('--list').out.split('\n').filter(Boolean).sort();
const passes = name => `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\n${name}\n`;

execFileSync('git', ['init', '-q'], { cwd: root });
put('.gitattributes', '* text=auto eol=lf\n');
put('lib.mjs', 'export const double = n => n * 2;\n');
put('lib.test.mjs', passes(`import { double } from './lib.mjs';\ntest('doubles', () => assert.equal(double(2), 4));`));
put('words.txt', 'one\ntwo\n');
put('words.test.mjs', passes(`import { readFileSync } from 'node:fs';\ntest('reads words', () => assert.match(readFileSync(new URL('./words.txt', import.meta.url), 'utf8'), /one/));`));
mkdirSync(join(root, 'notes'));
put('notes/a.md', 'a\n');
put('notes.test.mjs', passes(`import { readdirSync } from 'node:fs';\ntest('lists notes', () => assert.ok(readdirSync(new URL('./notes/', import.meta.url)).length > 0));`));
put('helper.mjs', 'export const word = () => "tool";\n');
put('tool.mjs', 'import { word } from "./helper.mjs";\nconsole.log(word());\n');
put('tool.test.mjs', passes(`import { spawnSync } from 'node:child_process';\nimport { fileURLToPath } from 'node:url';\ntest('runs the tool', () => {\n  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };\n  assert.match(spawnSync(process.execPath, [fileURLToPath(new URL('./tool.mjs', import.meta.url))], { env, encoding: 'utf8' }).stdout, /tool/);\n});`));
put('tracked.test.mjs', passes(`import { execFileSync } from 'node:child_process';\nimport { fileURLToPath } from 'node:url';\ntest('lists the repository', () => assert.match(execFileSync('git', ['ls-files', '--others'], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8' }), /lib\\.mjs/));`));
put('alone.test.mjs', passes(`test('needs nothing', () => assert.ok(true));`));

const every = ['alone.test.mjs', 'lib.test.mjs', 'notes.test.mjs', 'tool.test.mjs', 'tracked.test.mjs', 'words.test.mjs'];

test('a first run runs every test file, and the next run runs none', () => {
  assert.deepEqual(listed(), every);
  const first = drive();
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /Running 6 of 6 test files/);
  assert.match(first.out, /ℹ pass 6/);
  assert.deepEqual(listed(), []);
  const second = drive();
  assert.equal(second.status, 0, second.out);
  assert.match(second.out, /Running 0 of 6 test files; 6 read nothing that changed/);
});

test('a changed data file runs the test that read it, and a test that lists the repository', () => {
  put('words.txt', 'one\ntwo\nthree\n');
  assert.deepEqual(listed(), ['tracked.test.mjs', 'words.test.mjs']);
  const run = drive('--why');
  assert.equal(run.status, 0, run.out);
  assert.match(run.out, /words\.test\.mjs: words\.txt changed/);
  assert.match(run.out, /tracked\.test\.mjs: a file in the repository changed/);
  assert.deepEqual(listed(), []);
});

test('a changed module runs the test that imports it', () => {
  put('lib.mjs', 'export const double = n => n + n;\n');
  assert.deepEqual(listed(), ['lib.test.mjs', 'tracked.test.mjs']);
  assert.equal(drive().status, 0);
});

test('a file added to a folder a test lists runs that test', () => {
  put('notes/b.md', 'b\n');
  assert.deepEqual(listed(), ['notes.test.mjs', 'tracked.test.mjs']);
  assert.equal(drive().status, 0);
});

test('a module imported by a script the test starts with its own environment runs that test', () => {
  put('helper.mjs', 'export const word = () => "tool two";\n');
  assert.deepEqual(listed(), ['tool.test.mjs', 'tracked.test.mjs']);
  assert.equal(drive().status, 0);
});

test('a failing test file is not recorded, and content that passed before is not run again', () => {
  put('lib.mjs', 'export const double = n => n * 3;\n');
  const run = drive();
  assert.equal(run.status, 1, run.out);
  assert.match(run.out, /ℹ fail 1/);
  assert.deepEqual(listed(), ['lib.test.mjs']);
  put('lib.mjs', 'export const double = n => n + n;\n');
  assert.deepEqual(listed(), []);
});

test('CRLF line endings are set to LF before the tests run, and do not count as a change', () => {
  put('words.txt', 'one\r\ntwo\r\nthree\r\n');
  assert.deepEqual(listed(), []);
  const run = drive();
  assert.match(run.out, /Line endings set to LF: words\.txt/);
  assert.equal(readFileSync(join(root, 'words.txt'), 'utf8'), 'one\ntwo\nthree\n');
  assert.match(run.out, /Running 0 of 6 test files/);
});

test('a named test file runs whatever has changed, and --all runs every file', () => {
  const named = drive('alone.test.mjs');
  assert.match(named.out, /Running 1 of 6 test files/);
  assert.match(drive('--all').out, /Running 6 of 6 test files/);
});

test('list previews mixed text conversion and preserves binary CRLF bytes', () => {
  put('.gitattributes', '* text=auto eol=lf\n*.bin binary\n');
  put('mixed.txt', 'a\r\nb\n');
  put('data.bin', Buffer.from([65, 13, 10, 66]));
  put('bytes.test.mjs', passes("import { readFileSync } from 'node:fs';\ntest('bytes', () => assert.equal(readFileSync('data.bin').length, 4));"));
  const first = drive();
  assert.equal(first.status, 0, first.out);
  assert.equal(readFileSync(join(root, 'mixed.txt'), 'utf8'), 'a\nb\n');
  put('mixed.txt', 'a\r\nb\n');
  assert.deepEqual(listed(), []);
  assert.equal(readFileSync(join(root, 'mixed.txt'), 'utf8'), 'a\r\nb\n');
  put('data.bin', Buffer.from([65, 10, 66]));
  assert.ok(listed().includes('bytes.test.mjs'));
  assert.equal(drive().status, 1);
  put('data.bin', Buffer.from([65, 13, 10, 66]));
});

test('--all forces an opted-in end-to-end run even when its inputs match', t => {
  mkdirSync(join(root, 'e2e'));
  put('e2e/run.mjs', "process.exitCode = Number(process.env.FIXTURE_EXIT);\n");
  t.after(() => { slots = {}; });
  slots = { FIXTURE_EXIT: '0' };
  assert.equal(drive('--e2e').status, 0);
  slots = { FIXTURE_EXIT: '1' };
  assert.doesNotMatch(drive('--list', '--e2e').out, /e2e\/run/);
  assert.doesNotMatch(drive('--list', '--all').out, /e2e\/run/);
  assert.match(drive('--list', '--all', '--e2e').out, /e2e\/run/);
  assert.equal(drive('--all', '--e2e').status, 1);
});

test('an unknown option or a file that is not a test prints the usage and fails', () => {
  for (const args of [['--not-an-option'], ['lib.mjs']]) {
    const run = drive(...args);
    assert.equal(run.status, 2);
    assert.match(run.out, /Usage: node affected-tests\.mjs/);
  }
});

test('the usage names every option on its own line', () => {
  const lines = [
    'Usage: node affected-tests.mjs [test file ...] [--list] [--why] [--all] [--e2e] [--quick]',
    'Runs each test file unless every file it read is the same as when it last passed here.',
    '  test file  run these files whatever has changed',
    '  --list     print the test files that would run, and run nothing',
    '  --why      say what changed for each test file that runs',
    '  --all      run every test file (add --e2e to force the end-to-end run too)',
    '  --quick    leave out the two model tests; not with --e2e or --all',
    '  --e2e      also run node e2e/run.mjs, unless --all is absent and everything it read is the same as when it last passed',
  ];
  const run = drive('--not-an-option');
  assert.equal(run.status, 2);
  const printed = run.out.split('\n');
  for (const line of lines) assert.ok(printed.includes(line), 'usage line missing: ' + line + '\n' + run.out);
});

test('the listed test files are sorted even when git lists the tracked ones last', t => {
  put('z.test.mjs', passes(`test('last', () => assert.ok(true));`));
  put('a.test.mjs', passes(`test('first', () => assert.ok(true));`));
  execFileSync('git', ['add', 'a.test.mjs'], { cwd: root });
  t.after(() => {
    execFileSync('git', ['rm', '-q', '--cached', '-f', 'a.test.mjs'], { cwd: root });
    for (const name of ['z.test.mjs', 'a.test.mjs']) rmSync(join(root, name), { force: true });
  });
  const run = drive('--list');
  assert.equal(run.status, 0, run.out);
  const lines = run.out.split('\n').filter(Boolean);
  assert.ok(lines.includes('z.test.mjs') && lines.includes('a.test.mjs'), run.out);
  assert.deepEqual(lines, [...lines].sort());
  assert.equal(lines[0], 'a.test.mjs');
});

test('a record is stale when a file, a folder listing or the repository differs, and names what changed', () => {
  const state = { file: name => 'f:' + name, list: name => 'l:' + name, deep: name => 'r:' + name };
  const record = { node: process.versions.node.split('.')[0], platform: process.platform, files: { 'a.mjs': 'f:a.mjs' }, lists: { docs: 'l:docs' }, deep: { '.': 'r:.' } };
  assert.equal(stale(record, state), undefined);
  assert.equal(stale({ ...record, files: { 'a.mjs': 'old' } }, state), 'a.mjs changed');
  assert.equal(stale({ ...record, lists: { docs: 'old' } }, state), 'the files in docs changed');
  assert.equal(stale({ ...record, deep: { '.': 'old' } }, state), 'a file in the repository changed');
  assert.equal(stale({ ...record, deep: { skills: 'old' } }, state), 'a file under skills changed');
  assert.match(stale({ ...record, node: '1' }, state), /another Node\.js version/);
  assert.equal(verdict([], state), 'it has not passed here before');
  assert.equal(verdict([{ ...record, files: { 'a.mjs': 'old' } }, record], state), undefined);
});

test('imports finds static, dynamic and required relative modules only', () => {
  const source = `import a from './a.mjs';\nimport { b } from "../b.mjs";\nconst c = await import('./c.mjs');\nconst d = require('./d.cjs');\nimport fs from 'node:fs';\nexport { e } from './e.mjs';`;
  assert.deepEqual(imports(source), ['./a.mjs', '../b.mjs', './c.mjs', './d.cjs', './e.mjs']);
});

test('a test file is not recorded when a file it read changes while it runs', t => {
  t.after(() => { for (const name of ['slow.test.mjs', 'slow.txt']) rmSync(join(root, name), { force: true }); });
  put('slow.txt', 'before\n');
  put('slow.test.mjs', passes(`import { readFileSync, writeFileSync } from 'node:fs';\ntest('reads, then the file changes', () => {\n  const file = new URL('./slow.txt', import.meta.url);\n  assert.match(readFileSync(file, 'utf8'), /before/);\n  writeFileSync(file, 'after');\n});`));
  const run = drive('slow.test.mjs');
  assert.equal(run.status, 0, run.out);
  assert.match(run.out, /Not recorded, a file it read changed during the run: slow\.test\.mjs/);
  assert.ok(listed().includes('slow.test.mjs'));
});

test('a run waits for a slot before it runs a test, tests it starts take none, and a list waits for nothing', { timeout: 30000 }, async t => {
  const folder = join(root, '.git', 'one-slot');
  mkdirSync(folder);
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  writeFileSync(join(folder, '0.pid'), String(holder.pid));
  slots = { RUN_SLOT_DIR: folder, RUN_SLOTS: '1' };
  const started = [];
  const begin = (...args) => {
    const run = start(...args);
    started.push(run.child);
    return run;
  };
  t.after(() => {
    slots = {};
    for (const child of [holder, ...started]) child.kill();
  });
  put('held.test.mjs', passes(`test('is told a slot is held', () => assert.equal(process.env.RUN_SLOT_HELD, '1'));`));
  const list = await begin(['--list']).done;
  assert.ok(list.out.split('\n').includes('held.test.mjs'), list.out);
  const run = await begin(['held.test.mjs'], out => { if (out.includes('Waiting:')) holder.kill(); }).done;
  assert.equal(run.status, 0, run.out);
  assert.match(run.out, /Waiting: 1 heavy runs are already going on this machine/);
});

const modelFiles = ['command-center/delivery-model.test.mjs', 'mission-console/lifecycle-model.test.mjs'];
const withModels = t => {
  for (const dir of ['command-center', 'mission-console']) mkdirSync(join(root, dir), { recursive: true });
  for (const file of modelFiles) put(file, passes(`test('model', () => assert.ok(true));`));
  t.after(() => {
    for (const file of modelFiles) rmSync(join(root, file), { force: true });
    rmSync(join(root, 'e2e'), { recursive: true, force: true });
  });
};

test('--quick lists the affected tests without the two model tests or the end-to-end run', t => {
  withModels(t);
  mkdirSync(join(root, 'e2e'), { recursive: true });
  put('e2e/run.mjs', 'process.exitCode = 0;\n');
  put('lib.mjs', 'export const double = n => n << 1;\n');
  const all = drive('--list').out.split('\n').filter(Boolean);
  for (const file of modelFiles) assert.ok(all.includes(file), file + ' is listed without --quick');
  const quick = drive('--quick', '--list');
  assert.equal(quick.status, 0, quick.out);
  const lines = quick.out.split('\n').filter(Boolean);
  assert.ok(lines.includes('lib.test.mjs'), quick.out);
  for (const file of modelFiles) assert.ok(!lines.includes(file), file + ' is left out by --quick');
  const withEnd = drive('--e2e', '--list').out.split('\n').filter(Boolean);
  assert.ok(withEnd.includes('e2e/run.mjs'), 'the end-to-end run is listed with --e2e: ' + withEnd);
  assert.ok(!lines.includes('e2e/run.mjs'), quick.out);
});

test('--quick with --e2e or --all says what it leaves out and fails', t => {
  withModels(t);
  for (const args of [['--quick', '--e2e'], ['--quick', '--all'], ['--quick', '--all', '--e2e']]) {
    const run = drive(...args);
    assert.equal(run.status, 1, args.join(' ') + '\n' + run.out);
    assert.match(run.out, /--quick leaves out the models and the end-to-end run; drop --e2e and --all/);
    assert.doesNotMatch(run.out, /Running \d+ of/);
  }
});

test('--quick with a model test named on the command line says it leaves that file out and fails', t => {
  withModels(t);
  for (const file of modelFiles) {
    const run = drive('--quick', file);
    assert.equal(run.status, 1, run.out);
    assert.match(run.out, new RegExp('--quick leaves out ' + file + '; drop --quick to run it'));
    assert.doesNotMatch(run.out, /Not a test file|Running \d+ of/);
  }
});

test('a --quick run leaves the model tests unrun and unrecorded, so the next full run still runs them', t => {
  withModels(t);
  const quick = drive('--quick');
  assert.equal(quick.status, 0, quick.out);
  assert.doesNotMatch(quick.out, /delivery-model|lifecycle-model/);
  const after = drive('--list').out.split('\n').filter(Boolean);
  assert.deepEqual(after.filter(file => modelFiles.includes(file)), modelFiles);
  assert.ok(!after.includes('lib.test.mjs'), 'the other tests were recorded as passed');
});

test('--quick with a normal test file named on the command line lists it and exits 0', t => {
  withModels(t);
  put('named-quick.test.mjs', passes(`test('named', () => assert.ok(true));`));
  t.after(() => rmSync(join(root, 'named-quick.test.mjs'), { force: true }));
  const run = drive('--quick', '--list', 'named-quick.test.mjs');
  assert.equal(run.status, 0, run.out);
  assert.deepEqual(run.out.split('\n').filter(Boolean), ['named-quick.test.mjs']);
});

test('--quick with both model tests named lists them separated by a comma and a space', t => {
  withModels(t);
  const run = drive('--quick', ...modelFiles);
  assert.equal(run.status, 1, run.out);
  assert.match(run.out, new RegExp('--quick leaves out ' + modelFiles.join(', ') + '; drop --quick to run it'));
});
