import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const helper = new URL('./read-stdin.mjs', import.meta.url).href;

const stdinKillMs = 30000;

function piped(args, { feed = () => {}, env = process.env, cwd } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => { killed = true; child.kill(); }, stdinKillMs);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, killed, stdout, stderr, ms: Date.now() - started });
    });
    feed(child.stdin);
  });
}

function read(t, { feed, afterCall = '' }) {
  const directory = mkdtempSync(join(tmpdir(), 'read-stdin-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const program = join(directory, 'read.mjs');
  writeFileSync(program, [
    "import { writeSync } from 'node:fs';",
    'import { readStdin } from ' + JSON.stringify(helper) + ';',
    'const called = Date.now();',
    "process.on('exit', () => writeSync(1, JSON.stringify({ text, error, ms: Date.now() - called })));",
    'let text;',
    'let error;',
    "const reading = readStdin('note', 'Send the note on stdin.');",
    afterCall,
    'try { text = await reading; } catch (caught) { error = caught.message; process.exitCode = 1; }',
  ].join('\n'));
  return piped([program], { feed });
}

function outcome(result) {
  assert.equal(result.killed, false, 'still running after ' + stdinKillMs + ' ms and had to be killed');
  assert.ok(result.stdout, result.stderr);
  return { code: result.code, ...JSON.parse(result.stdout) };
}

test('input whose last part arrives after the limit is read whole, with a split character intact', async t => {
  const bytes = Buffer.from('caf\u00e9 au lait', 'utf8');
  const cut = bytes.indexOf(0xc3) + 1;
  const { code, text, error } = outcome(await read(t, { feed: stdin => {
    stdin.write(bytes.subarray(0, cut));
    setTimeout(() => stdin.end(bytes.subarray(cut)), 6000);
  } }));
  assert.equal(error, undefined);
  assert.equal(code, 0);
  assert.equal(text, 'caf\u00e9 au lait');
});

test('input piped at once resolves and leaves no timer armed', async t => {
  const { code, text, ms } = outcome(await read(t, { feed: stdin => stdin.end('piped at once') }));
  assert.equal(code, 0);
  assert.equal(text, 'piped at once');
  assert.ok(ms < 4000, 'the program exited ' + ms + ' ms after the call');
});

test('stdin open and nothing sent rejects after 5 seconds with the hint', async t => {
  const { code, error, ms } = outcome(await read(t, { feed: () => {} }));
  assert.equal(code, 1);
  assert.equal(error, 'No note arrived on stdin within 5 seconds. Send the note on stdin.');
  assert.ok(ms >= 4500 && ms < 15000, 'rejected after ' + ms + ' ms');
});

for (const [name, input] of [['nothing', ''], ['only whitespace', ' \r\n\t \n']]) {
  test('stdin closed after ' + name + ' rejects at once with the hint', async t => {
    const { code, error, ms } = outcome(await read(t, { feed: stdin => stdin.end(input) }));
    assert.equal(code, 1);
    assert.equal(error, 'The note on stdin is empty. Send the note on stdin.');
    assert.ok(ms < 4000, 'the program exited ' + ms + ' ms after the call');
  });
}

test('a stdin error rejects with that error and leaves no timer armed', async t => {
  const { code, error, ms } = outcome(await read(t, { feed: () => {}, afterCall: "setImmediate(() => process.stdin.destroy(new Error('stdin broke')));" }));
  assert.equal(code, 1);
  assert.equal(error, 'stdin broke');
  assert.ok(ms < 4000, 'the program exited ' + ms + ' ms after the call');
});
