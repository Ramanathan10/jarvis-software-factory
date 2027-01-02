import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs, { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { delimiter, isAbsolute, join } from 'node:path';
import { fileURLToPath as pathOf } from 'node:url';
import { after, test } from 'node:test';
import { commandFor, harnesses, launchProblem, messageWorker, modelFor, modelPlan, onPath, program, row, sessionRan, sessionSaid, startWorker, workerSettings } from './harnesses.mjs';
import * as adapter from './harnesses.mjs';
import { claudeTarget, codexTarget, directShim, nodeShim, npmClaude, npmCodex, npmPrefix, platformPackages, put } from './npm-shim-fixture.mjs';
import { phaseTiers, phases, tiers } from '../mission-console/roles.mjs';

process.env.AI_SDLC_HOME = mkdtempSync(join(tmpdir(), 'factory-home-'));
after(() => rmSync(process.env.AI_SDLC_HOME, { recursive: true, force: true }));

const claudeNotes = '\n\nNotes for Claude Code:\n- When you start a subagent with the Agent tool, pass run_in_background: false, so the call returns only with the subagent\'s result. This turn runs headless, and Claude Code stops a background subagent when the turn ends.\n- Start a command that can run longer than 10 minutes, such as a whole test or mutation run, with run_in_background: true and a timeout long enough for it, up to 7200000 ms. Claude Code stops a background command at its timeout, which is 10 minutes when you set none.';
const restricted = { permissions: 'restricted', tools: ['git', 'npm'] };
const unrestricted = { permissions: 'unrestricted', tools: [] };

function fakeProgram(output = '', exit) {
  const calls = [];
  const spawnProcess = (command, args, options) => {
    const child = new EventEmitter();
    child.pid = 5000 + calls.length;
    child.stdin = { on: () => child.stdin, end: prompt => { call.prompt = prompt; } };
    const call = { command, args, cwd: options.cwd, options, child };
    calls.push(call);
    if (output && typeof options.stdio[1] === 'number') writeSync(options.stdio[1], output);
    setImmediate(() => child.emit('spawn'));
    if (exit !== undefined) setTimeout(() => child.emit('close', exit), 20);
    return child;
  };
  return { calls, spawnProcess };
}

function home(t, profile) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-workers-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  if (profile) writeFileSync(join(directory, 'profile.json'), JSON.stringify(profile));
  return { AI_SDLC_HOME: directory };
}

test('every harness says how it is installed and how its workers are driven', () => {
  for (const [name, entry] of Object.entries(harnesses)) {
    assert.ok(entry.id && entry.marker && entry.skills, name);
    assert.ok(['link', 'copy'].includes(entry.install), name);
    assert.ok(['command-line', 'in-app', 'none'].includes(entry.workers), name);
    if (entry.workers === 'in-app') assert.ok(entry.start && entry.message, name);
  }
  assert.equal(new Set(Object.values(harnesses).map(entry => entry.id)).size, Object.keys(harnesses).length);
});

test('every command-line harness has commands for starting, messaging, and both permission choices', () => {
  for (const name of Object.keys(harnesses).filter(name => harnesses[name].workers === 'command-line')) {
    for (const kind of ['start', 'message']) {
      for (const settings of [restricted, unrestricted]) {
        const { command, args } = commandFor(name, kind, { session: 'S-1' }, settings);
        assert.ok(command && args.length, `${name} ${kind} ${settings.permissions}`);
      }
    }
  }
});

const lean = ['--strict-mcp-config', '--tools', 'Agent,Bash,PowerShell,Read,Edit,Write,Glob,Grep,Skill,Monitor,TaskStop,SendMessage,ToolSearch,WebFetch,WebSearch'];

test('a Claude Code worker starts without MCP servers and with the tools a story uses, except to capture before and after', () => {
  for (const kind of ['start', 'message']) {
    const args = phase => commandFor('Claude Code', kind, { session: 'S-1', phase }, unrestricted).args;
    assert.deepEqual(args('review').slice(-3), lean);
    assert.ok(!args('comparison').includes('--strict-mcp-config'));
    assert.ok(!args('comparison').includes('--tools'));
  }
});

test('Claude Code starts with a chosen session id and resumes it, allowing only the listed programs', () => {
  assert.deepEqual(commandFor('Claude Code', 'start', { session: 'S-1' }, restricted), {
    command: 'claude',
    args: ['-p', '--session-id', 'S-1', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash(git *)', 'Bash(npm *)', ...lean],
  });
  assert.deepEqual(commandFor('claude code', 'message', { session: 'S-1' }, unrestricted).args,
    ['-p', '--resume', 'S-1', '--permission-mode', 'bypassPermissions', ...lean]);
});

test('a restricted Claude Code worker may read the factory folder, which holds the skills, the phase table and the console reference', () => {
  const settings = { ...restricted, readable: [process.platform === 'win32' ? 'C:\\Tools\\factory\\' : '/tools/factory/'] };
  const rule = process.platform === 'win32' ? 'Read(//c/Tools/factory/**)' : 'Read(//tools/factory/**)';
  assert.deepEqual(commandFor('Claude Code', 'message', { session: 'S-1' }, settings).args,
    ['-p', '--resume', 'S-1', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash(git *)', 'Bash(npm *)', rule, ...lean]);
  assert.ok(!commandFor('Claude Code', 'message', { session: 'S-1' }, { ...settings, permissions: 'unrestricted' }).args.includes(rule));
  assert.ok(!commandFor('Codex', 'start', {}, settings).args.includes(rule));
});

test('Codex reads the prompt from stdin and resumes by session id', () => {
  assert.deepEqual(commandFor('Codex', 'start', {}, restricted).args,
    ['exec', '--json', '-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.network_access=true', '-']);
  assert.deepEqual(commandFor('Codex', 'message', { session: 'S-2' }, unrestricted).args,
    ['exec', 'resume', 'S-2', '--dangerously-bypass-approvals-and-sandbox', '-']);
});

test('a harness is found by its story name or its install id, and an unknown one is refused', () => {
  assert.equal(row('claude-code').name, 'Claude Code');
  assert.equal(row(' github copilot app ').id, 'copilot');
  assert.throws(() => row('Emacs'), /"Emacs" is not a known harness/);
  assert.throws(() => commandFor('GitHub Copilot app', 'start', {}, restricted), /not started from the command line/);
});

test('the start call answers for every harness, starting a program only for a command-line one', async () => {
  const { calls, spawnProcess } = fakeProgram();
  const inApp = await startWorker({ harness: 'GitHub Copilot app', worktree: '.', prompt: 'kickoff' }, { spawnProcess });
  assert.deepEqual([inApp.inApp, inApp.start, inApp.message], [true, 'create_session', 'send_session_message']);
  const none = await startWorker({ harness: 'Cursor', worktree: '.', prompt: 'kickoff' }, { spawnProcess });
  assert.equal(none.noWorkers, true);
  assert.match(none.next, /Tell the owner/);
  assert.equal(calls.length, 0);
});

test('worker settings come from the profile, and are restricted without one', t => {
  assert.deepEqual(workerSettings(home(t)), { permissions: 'restricted', tools: ['git', 'gh', 'node'], readable: [], models: {}, phaseTiers });
  const models = { codex: { deep: 'big' } };
  const env = home(t, { workerPermissions: 'unrestricted', commandCenterPath: '/opt/factory', models, phaseTiers: { ci: 'fast' }, repos: { 'a/b': { gates: { test: 'npm test', lint: 'npx eslint .', build: null } }, 'c/d': { gates: { test: 'npm run t' } } } });
  assert.deepEqual(workerSettings(env), { permissions: 'unrestricted', tools: ['git', 'gh', 'node', 'npm', 'npx'], readable: ['/opt/factory'], models, phaseTiers: { ...phaseTiers, ci: 'fast' } });
});

test('worker settings also allow the first word of each check command, quick or final', t => {
  const checks = [
    { name: 'Unit', command: 'dotnet test --no-build', stage: 'quick' },
    { name: 'Functional', command: '  pytest tests/functional -q', stage: 'final' },
    { name: 'Again', command: 'npm run unit', stage: 'quick' },
  ];
  const env = home(t, { repos: { 'a/b': { gates: { test: 'npm test' }, checks }, 'c/d': { gates: {}, checks: [] }, 'e/f': { gates: {} } } });
  assert.deepEqual(workerSettings(env).tools, ['git', 'gh', 'node', 'npm', 'dotnet', 'pytest']);
});

test('worker settings add no tool for a repository without checks, a null check, or a blank command', t => {
  assert.deepEqual(workerSettings(home(t, { repos: { 'a/b': { gates: { test: 'npm test' } } } })).tools, ['git', 'gh', 'node', 'npm']);
  assert.deepEqual(workerSettings(home(t, { repos: { 'a/b': { gates: {}, checks: [null, {}, { name: 'x' }, { command: 42 }] } } })).tools, ['git', 'gh', 'node']);
  assert.deepEqual(workerSettings(home(t, { repos: { 'a/b': { gates: { test: '   ', lint: 'npx eslint .' }, checks: [{ command: '   ' }, { command: '\t' }] } } })).tools, ['git', 'gh', 'node', 'npx']);
});

test('worker settings skip a repository whose checks are a string, an object or a number, and keep the valid checks of another', t => {
  const valid = [{ name: 'Unit', command: 'dotnet test', stage: 'quick' }];
  for (const bad of ['pytest -q', { command: 'ruby x' }, 7]) {
    const env = home(t, { repos: { 'a/b': { gates: {}, checks: bad }, 'c/d': { gates: {}, checks: valid } } });
    assert.deepEqual(workerSettings(env).tools, ['git', 'gh', 'node', 'dotnet'], JSON.stringify(bad));
  }
});

test('a profile that does not parse stops worker settings with its path and the parse error', t => {
  const env = home(t);
  const path = join(env.AI_SDLC_HOME, 'profile.json');
  writeFileSync(path, '{ "workerPermissions": "unrestricted", }');
  assert.throws(() => workerSettings(env), error => error.message.includes(path) && /is not valid JSON: /.test(error.message));
  rmSync(path);
  assert.deepEqual(workerSettings(env), { permissions: 'restricted', tools: ['git', 'gh', 'node'], readable: [], models: {}, phaseTiers });
});

test('every phase with a tier is a real phase, and every tier is a known one', () => {
  for (const [phase, tier] of Object.entries(phaseTiers)) {
    assert.ok(phases[phase] || phase === 'coordinator', phase);
    assert.ok(tiers.includes(tier), `${phase} -> ${tier}`);
  }
});

test('a turn runs on the model the profile names for its phase, and on the harness default otherwise', t => {
  const settings = workerSettings(home(t, { models: { 'claude-code': { deep: 'big', standard: 'middle' }, codex: { deep: 'other-big', fast: 'small' } }, phaseTiers: { ci: 'fast' } }));
  assert.deepEqual(commandFor('Claude Code', 'start', { session: 'S-1', phase: 'scout' }, settings).args.slice(-2), ['--model', 'middle']);
  assert.deepEqual(commandFor('Claude Code', 'message', { session: 'S-1', phase: 'testing' }, settings).args.slice(-2), ['--model', 'middle']);
  assert.deepEqual(commandFor('Codex', 'message', { session: 'S-2', phase: 'review' }, settings).args.slice(-3), ['--model', 'other-big', '-']);
  assert.equal(modelFor('codex', 'ci', settings), 'small', 'the profile moved ci to the fast tier');
  const plan = modelPlan(settings);
  assert.deepEqual([plan.phaseTiers.ci, plan.models.codex, plan.models['claude code'].deep, plan.models.cursor], ['fast', { deep: 'other-big', fast: 'small' }, 'big', {}]);
  assert.equal(modelFor('Claude Code', 'ci', settings), undefined);
  assert.equal(modelFor('Codex', 'building', settings), undefined);
  assert.equal(modelFor('Claude Code', 'merge', settings), undefined);
  assert.ok(!commandFor('Claude Code', 'message', { session: 'S-1' }, settings).args.includes('--model'));
  assert.ok(!commandFor('Claude Code', 'start', { session: 'S-1', phase: 'scout' }, restricted).args.includes('--model'), 'settings with no models');
});

test('a message runs in the story worktree with the prompt on stdin', async () => {
  const { calls, spawnProcess } = fakeProgram();
  await messageWorker({ harness: 'Claude Code', session: 'one', worktree: '/work/tl-1', prompt: 'The owner answered.' }, { spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(calls[0].cwd, '/work/tl-1');
  assert.equal(calls[0].prompt, 'The owner answered.');
  calls[0].child.emit('close');
});

test('a second message to the same session waits for the first turn to end', async () => {
  const { calls, spawnProcess } = fakeProgram();
  const send = prompt => messageWorker({ harness: 'Codex', session: 'two', worktree: '.', prompt }, { spawnProcess, settings: restricted, settleMs: 0 });
  await send('first');
  const second = send('second');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls.length, 1);
  calls[0].child.emit('close');
  await second;
  assert.deepEqual(calls.map(call => call.prompt), ['first', 'second']);
  calls[1].child.emit('close');
});

test('a message to a new session waits for the kickoff turn startWorker began', async () => {
  const { calls, spawnProcess } = fakeProgram();
  const { session } = await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { spawnProcess, settings: restricted, settleMs: 0 });
  const message = messageWorker({ harness: 'Claude Code', session, worktree: '.', prompt: 'The owner answered.' }, { spawnProcess, settings: restricted, settleMs: 0 });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls.length, 1, 'the message started a turn while the kickoff turn was running');
  calls[0].child.emit('close', 0);
  await message;
  assert.deepEqual(calls.map(call => call.prompt), ['kickoff' + claudeNotes, 'The owner answered.']);
  calls[1].child.emit('close', 0);
});

test('a message reports its turn as soon as the process exists, before the turn settles', async () => {
  const { calls, spawnProcess } = fakeProgram();
  const told = [];
  const message = messageWorker({ harness: 'Codex', session: 'early', worktree: '.', prompt: 'next' }, { spawnProcess, settings: restricted, settleMs: 200, onTurn: turn => told.push(turn.pid) });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(told, [calls[0].child.pid]);
  await message;
  calls[0].child.emit('close', 0);
});

test('a message waits for what the caller says is still running', async () => {
  const { calls, spawnProcess } = fakeProgram();
  let release;
  const after = new Promise(resolve => { release = resolve; });
  const message = messageWorker({ harness: 'Codex', session: 'adopted', worktree: '.', prompt: 'next' }, { spawnProcess, settings: restricted, settleMs: 0, after });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls.length, 0);
  release();
  await message;
  assert.equal(calls.length, 1);
  calls[0].child.emit('close', 0);
});

test('a message the caller no longer wants is not started, and the session accepts the next message', async () => {
  const { calls, spawnProcess } = fakeProgram();
  let release;
  const after = new Promise(resolve => { release = resolve; });
  let wanted = true;
  const stale = messageWorker({ harness: 'Codex', session: 'released', worktree: '.', prompt: 'old' }, { spawnProcess, settings: restricted, settleMs: 0, after, current: () => wanted });
  const outcome = stale.then(() => 'sent', error => error);
  wanted = false;
  release();
  const error = await outcome;
  assert.equal(error.code, 'STALE_ASSIGNMENT');
  assert.equal(calls.length, 0, 'a turn was started for a session its caller no longer wants');
  await messageWorker({ harness: 'Codex', session: 'released', worktree: '.', prompt: 'next' }, { spawnProcess, settings: restricted, settleMs: 0 });
  assert.deepEqual(calls.map(call => call.prompt), ['next']);
  calls[0].child.emit('close', 0);
});

test('the caller is asked whether a message is still wanted after the earlier turn ends, not before', async () => {
  const { calls, spawnProcess } = fakeProgram();
  const asked = [];
  const send = prompt => messageWorker({ harness: 'Claude Code', session: 'asked-late', worktree: '.', prompt }, {
    spawnProcess, settings: restricted, settleMs: 0, current: () => { asked.push(prompt + ' after ' + calls.length + ' turns'); return true; },
  });
  await send('first');
  const second = send('second');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(asked, ['first after 0 turns'], 'the second message asked while the first turn was still running');
  calls[0].child.emit('close', 0);
  await second;
  assert.deepEqual(asked, ['first after 0 turns', 'second after 1 turns']);
  calls[1].child.emit('close', 0);
});

test('a message that is still wanted starts its turn in the same step that asks, with nothing awaited between', async () => {
  const order = [];
  let yielded = false;
  const spawnProcess = () => {
    order.push('spawned after a yield: ' + yielded);
    const child = new EventEmitter();
    child.pid = 7000;
    child.stdin = { on: () => child.stdin, end: () => {} };
    setImmediate(() => child.emit('spawn'));
    return child;
  };
  const current = () => {
    order.push('asked');
    queueMicrotask(() => { yielded = true; });
    return true;
  };
  const sent = messageWorker({ harness: 'Codex', session: 'same-step', worktree: '.', prompt: 'x' }, { spawnProcess, settings: restricted, settleMs: 0, current });
  await sent;
  assert.deepEqual(order, ['asked', 'spawned after a yield: false']);
});

test('a message with no say over whether it is wanted always starts its turn', async () => {
  const { calls, spawnProcess } = fakeProgram();
  await messageWorker({ harness: 'Codex', session: 'jarvis-resume', worktree: '.', prompt: 'wake', phase: 'coordinator' }, { spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(calls.length, 1);
  calls[0].child.emit('close', 0);
});

test('a program that cannot be started is reported, and the session accepts the next message', async () => {
  const failing = () => {
    const child = new EventEmitter();
    child.stdin = { on: () => child.stdin, end: () => {} };
    setImmediate(() => child.emit('error', new Error('spawn claude ENOENT')));
    return child;
  };
  const message = { harness: 'Claude Code', session: 'three', worktree: '.', prompt: 'x' };
  await assert.rejects(messageWorker(message, { spawnProcess: failing, settings: restricted, settleMs: 0 }), /ENOENT/);
  const { calls, spawnProcess } = fakeProgram();
  await messageWorker(message, { spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(calls.length, 1);
  calls[0].child.emit('close');
});

test('a program that Windows cannot start directly, or that is missing, is refused with what to install', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-path-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = { PATH: directory };
  assert.match(launchProblem('Claude Code', env, 'win32'), /"claude" was not found on PATH/);
  writeFileSync(join(directory, 'claude.cmd'), '');
  assert.match(launchProblem('claude-code', env, 'win32'), /^Claude Code is installed as a claude\.cmd script the factory cannot read; only npm's script is supported on Windows\. Reinstall Claude Code with npm, or install its native program, which provides claude\.exe\.$/);
  writeFileSync(join(directory, 'claude.exe'), '');
  assert.equal(launchProblem('Claude Code', env, 'win32'), null);
  assert.match(launchProblem('Codex', env, 'linux'), /"codex" was not found on PATH/);
  writeFileSync(join(directory, 'codex'), '');
  assert.equal(launchProblem('Codex', env, 'linux'), null);

  const failing = () => {
    const child = new EventEmitter();
    child.stdin = { on: () => child.stdin, end: () => {} };
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })));
    return child;
  };
  const options = { spawnProcess: failing, settings: restricted, settleMs: 0, launchEnv: { PATH: '' }, env: home(t) };
  await assert.rejects(messageWorker({ harness: 'Codex', session: 'four', worktree: '.', prompt: 'x' }, options), /"codex" was not found on PATH/);
  await assert.rejects(startWorker({ harness: 'Codex', worktree: '.', prompt: 'x' }, options), /"codex" was not found on PATH/);
});

test('a turn that ends at once with an error is reported with what it wrote, not as a running worker', async t => {
  const env = home(t);
  const refused = fakeProgram('{"type":"turn.failed","error":"The model is not supported."}\n', 1);
  await assert.rejects(startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: refused.spawnProcess, settings: restricted, settleMs: 2000 }),
    /Claude Code ended its turn at once with an error \(exit code 1\)[\s\S]*The model is not supported[\s\S]*See .*\.log/);
  await assert.rejects(messageWorker({ harness: 'Codex', session: 'five', worktree: '.', prompt: 'x' }, { env, spawnProcess: refused.spawnProcess, settings: restricted, settleMs: 2000 }),
    /Codex ended its turn at once with an error/);
  assert.ok(existsSync(join(env.AI_SDLC_HOME, 'workers', 'five.log')), 'a resumed turn is logged under its session');

  const short = fakeProgram('', 0);
  assert.ok((await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: short.spawnProcess, settings: restricted, settleMs: 2000 })).session);
  const working = fakeProgram();
  assert.ok((await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: working.spawnProcess, settings: restricted, settleMs: 30 })).session);
});

test('the caller is told each running turn, with its process and the code it ends with', async t => {
  const env = home(t);
  const turns = [];
  const onTurn = turn => turns.push(turn);
  const codex = fakeProgram('{"type":"thread.started","thread_id":"0199-abc"}\n');
  const result = await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: codex.spawnProcess, settings: restricted, settleMs: 0, onTurn });
  assert.deepEqual(Object.keys(result), ['session', 'log'], 'the printed result stays plain');
  assert.deepEqual([turns[0].session, turns[0].log], ['0199-abc', result.log]);
  codex.calls[0].child.emit('close', 3);
  assert.equal(await turns[0].ended, 3);

  const resumed = fakeProgram();
  await messageWorker({ harness: 'Codex', session: '0199-abc', worktree: '.', prompt: 'next' }, { env, spawnProcess: resumed.spawnProcess, settings: restricted, settleMs: 0, onTurn });
  assert.equal(turns[1].session, '0199-abc');
  resumed.calls[0].child.emit('error', new Error('lost'));
  assert.equal(await turns[1].ended, null, 'an exit code that is not known is null');

  const refused = fakeProgram('', 1);
  await assert.rejects(startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: refused.spawnProcess, settings: restricted, settleMs: 2000, onTurn }));
  assert.equal(turns.length, 2, 'a turn that never began is reported as a failure to start, not as a turn');
});

test('starting a worker returns the id it chose, or the id the program reports', async t => {
  const env = home(t);
  const claude = fakeProgram();
  const first = await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: claude.spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(claude.calls[0].args[2], first.session);
  assert.equal(claude.calls[0].prompt, 'kickoff' + claudeNotes);

  const codex = fakeProgram('{"type":"thread.started","thread_id":"0199-abc"}\n');
  const second = await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: codex.spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(second.session, '0199-abc');
  assert.equal(codex.calls[0].prompt, 'kickoff');

  const silent = fakeProgram();
  await assert.rejects(startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: silent.spawnProcess, stopProcess: async () => {}, settings: restricted, settleMs: 0, waitMs: 300 }),
    /did not report a session id/);
});

test('a Claude Code start ends its prompt with the notes paragraph, and a Codex start adds nothing', async t => {
  const env = home(t);
  const claude = fakeProgram();
  await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff for story T-1' }, { env, spawnProcess: claude.spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(claude.calls[0].prompt, 'kickoff for story T-1' + claudeNotes);
  const codex = fakeProgram('{"type":"thread.started","thread_id":"0199-def"}\n');
  await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff for story T-1' }, { env, spawnProcess: codex.spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(codex.calls[0].prompt, 'kickoff for story T-1');
});

test('the model and effort a session last ran on are read from the harness\'s own record of it', t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-records-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = { CLAUDE_CONFIG_DIR: join(directory, 'claude'), CODEX_HOME: join(directory, 'codex') };
  const lines = (...items) => items.map(item => JSON.stringify(item)).join('\n') + '\n';

  assert.equal(sessionRan('Claude Code', 'c-1', env), undefined, 'no record yet');
  const claude = join(env.CLAUDE_CONFIG_DIR, 'projects', 'C--work-tl-1');
  mkdirSync(claude, { recursive: true });
  writeFileSync(join(claude, 'c-1.jsonl'), lines(
    { type: 'assistant', isSidechain: false, effort: 'low', message: { model: 'first-model' } },
    { type: 'assistant', isSidechain: false, effort: 'high', message: { model: 'main-model' } },
    { type: 'assistant', isSidechain: true, effort: 'low', message: { model: 'subagent-model' } },
    { type: 'assistant', isSidechain: false, message: { model: '<synthetic>' } },
    { type: 'user', message: { content: 'x'.repeat(2 * 1024 * 1024) } }) + 'a line still being written');
  assert.deepEqual(sessionRan('Claude Code', 'c-1', env), { model: 'main-model', effort: 'high' }, 'found behind a long newer line');
  appendFileSync(join(claude, 'c-1.jsonl'), '\n' + lines({ type: 'assistant', isSidechain: false, message: { model: 'next-model' } }));
  assert.deepEqual(sessionRan('claude-code', 'c-1', env), { model: 'next-model' }, 'the newest turn, with no effort recorded');

  const codex = join(env.CODEX_HOME, 'sessions', '2030', '01', '02');
  mkdirSync(codex, { recursive: true });
  writeFileSync(join(codex, 'rollout-2030-01-02T03-04-05-x-9.jsonl'), lines(
    { type: 'session_meta', payload: {} },
    { type: 'turn_context', payload: { model: 'codex-model', effort: 'medium' } },
    { type: 'response_item', payload: { model: 'not-this' } }));
  assert.deepEqual(sessionRan('Codex', 'x-9', env), { model: 'codex-model', effort: 'medium' });

  assert.equal(sessionRan('Codex', 'never', env), undefined);
  assert.equal(sessionRan('Cursor', 'c-1', env), undefined);
  assert.equal(sessionRan('GitHub Copilot app', undefined, env), undefined);
});

const saidFixture = t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-said-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = { CLAUDE_CONFIG_DIR: join(directory, 'claude'), CODEX_HOME: join(directory, 'codex') };
  const claude = join(env.CLAUDE_CONFIG_DIR, 'projects', 'C--work-tl-1');
  const codex = join(env.CODEX_HOME, 'sessions', '2030', '01', '02');
  const logs = join(directory, 'workers');
  for (const folder of [claude, codex, logs]) mkdirSync(folder, { recursive: true });
  const write = (file, ...items) => { writeFileSync(file, items.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join('\n') + '\n'); return file; };
  return { directory, env, claude, codex, logs, write };
};
const minute = value => '2030-01-02T03:' + String(value).padStart(2, '0') + ':00.000Z';
const claudeSays = (at, text, more = {}) => ({ type: 'assistant', isSidechain: false, timestamp: minute(at), message: { model: 'main-model', content: [{ type: 'text', text }] }, ...more });

test('what a Claude Code session said is the last message of each turn, without subagents, tool calls or lines it cannot read', async t => {
  const { env, claude, logs, write } = saidFixture(t);
  write(join(claude, 's-1.jsonl'),
    claudeSays(0, 'before the first turn'), claudeSays(1, 'looking'), claudeSays(3, 'First turn done.'),
    claudeSays(4, 'subagent report', { isSidechain: true }),
    claudeSays(4, 'sign-in notice', { message: { model: '<synthetic>', content: [{ type: 'text', text: 'sign-in notice' }] } }),
    { type: 'assistant', isSidechain: false, timestamp: minute(4), message: { model: 'main-model', content: [{ type: 'tool_use', name: 'Bash' }] } },
    'not json', 'null',
    { type: 'user', timestamp: minute(5), message: { content: 'a wake' } },
    claudeSays(7, 'Second turn done.', { message: { model: 'main-model', content: [{ type: 'text', text: 'Second turn' }, { type: 'text', text: 'done.' }] } }));
  const ask = starts => sessionSaid({ harness: 'Claude Code', session: 's-1', starts, running: false, logs, env });
  assert.deepEqual(await ask([{ at: minute(1) }, { at: minute(6) }]),
    [{ at: minute(3), text: 'First turn done.' }, { at: minute(7), text: 'Second turn\n\ndone.' }]);
  assert.deepEqual(await ask([{ at: minute(1) }, { at: minute(5) }, { at: minute(9) }]).then(list => list.map(item => item.at)), [minute(3), minute(7)], 'a turn that said nothing is left out');
});

test('what a Codex session said is read from its own record', async t => {
  const { env, codex, logs, write } = saidFixture(t);
  const item = (at, role, type, text) => ({ type: 'response_item', timestamp: minute(at), payload: { type: 'message', role, content: [{ type, text }] } });
  write(join(codex, 'rollout-2030-01-02T03-04-05-x-9.jsonl'), item(1, 'user', 'input_text', 'the kickoff'), item(2, 'assistant', 'output_text', 'Reading.'), item(3, 'assistant', 'output_text', 'Done.'), { type: 'event_msg', timestamp: minute(4), payload: {} });
  assert.deepEqual(await sessionSaid({ harness: 'codex', session: 'x-9', starts: [{ at: minute(1) }], running: false, logs, env }), [{ at: minute(3), text: 'Done.' }]);
});

test('a finished single turn with no record falls back to its log, only when the log is in the workers folder', async t => {
  const { directory, env, claude, logs, write } = saidFixture(t);
  const log = write(join(logs, 'one.log'), 'What the log says.');
  const outside = write(join(directory, 'outside.log'), 'private');
  const ask = more => sessionSaid({ harness: 'Claude Code', session: 'gone', starts: [{ at: minute(1), log }], running: false, logs, env, ...more });
  const fromLog = [{ at: minute(1), text: 'What the log says.' }];
  assert.deepEqual(await ask(), fromLog);
  assert.deepEqual(await ask({ session: undefined }), fromLog);
  mkdirSync(join(claude, 'folder.jsonl'));
  assert.deepEqual(await ask({ session: 'folder' }), fromLog, 'a record that cannot be read');
  assert.deepEqual(await ask({ running: true }), []);
  assert.deepEqual(await ask({ starts: [{ at: minute(1), log }, { at: minute(2), log }] }), []);
  assert.deepEqual(await ask({ starts: [{ at: minute(1), log: outside }] }), []);
  assert.deepEqual(await ask({ starts: [{ at: minute(1), log: join(logs, '..', 'outside.log') }] }), []);
  assert.deepEqual(await ask({ starts: [{ at: minute(1), log: join(logs, 'missing.log') }] }), []);
  assert.deepEqual(await ask({ starts: [{ at: minute(1) }] }), []);
  assert.deepEqual(await ask({ harness: 'Codex' }), [], 'a Codex log is not prose');
  assert.deepEqual(await ask({ harness: 'GitHub Copilot app' }), []);
  assert.deepEqual(await ask({ harness: undefined }), []);
});

test('a session id that is not a plain name is never looked up, and a very long message is cut', async t => {
  const { directory, env, claude, logs, write } = saidFixture(t);
  write(join(directory, 'claude', 'secret.jsonl'), claudeSays(2, 'secret'));
  const ask = session => sessionSaid({ harness: 'Claude Code', session, starts: [{ at: minute(1) }], running: false, logs, env });
  assert.deepEqual(await ask('../../secret'), []);
  write(join(claude, 'long.jsonl'), claudeSays(2, 'x'.repeat(70000)));
  const [{ text }] = await ask('long');
  assert.equal(text, 'x'.repeat(65536) + '\n\n(Cut at 64 KiB.)');
});

test('the background Jarvis has its own tier, standard unless the profile moves it', t => {
  assert.equal(phaseTiers.coordinator, 'standard');
  const models = { codex: { deep: 'big', standard: 'middle', fast: 'small' } };
  assert.equal(modelFor('Codex', 'coordinator', workerSettings(home(t, { models }))), 'middle');
  const moved = workerSettings(home(t, { models, phaseTiers: { coordinator: 'fast' } }));
  assert.equal(modelFor('Codex', 'coordinator', moved), 'small');
  assert.deepEqual(commandFor('Codex', 'start', { phase: 'coordinator' }, moved).args.slice(-3), ['--model', 'small', '-']);
});

test('a start and a message both run their program detached and with its window hidden', async t => {
  const env = home(t);
  const { calls, spawnProcess } = fakeProgram();
  const options = { env, spawnProcess, settings: restricted, settleMs: 0 };
  const { session } = await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, options);
  calls[0].child.emit('close', 0);
  await messageWorker({ harness: 'Claude Code', session, worktree: '.', prompt: 'next' }, options);
  calls[1].child.emit('close', 0);
  assert.deepEqual(calls.map(call => [call.options.detached, call.options.windowsHide]), [[true, true], [true, true]]);
});

test('each note of a harness is its own line in the start prompt', async t => {
  const env = home(t);
  const notes = harnesses['Claude Code'].notes;
  t.after(() => { harnesses['Claude Code'].notes = notes; });
  harnesses['Claude Code'].notes = [...notes, 'A second note.'];
  const claude = fakeProgram();
  await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: claude.spawnProcess, settings: restricted, settleMs: 0 });
  claude.calls[0].child.emit('close', 0);
  assert.equal(claude.calls[0].prompt, 'kickoff' + claudeNotes + '\n- A second note.');
});

function programWithEnvironment() {
  const calls = [];
  const spawnProcess = (command, args, options) => {
    const child = new EventEmitter();
    child.pid = 6000 + calls.length;
    child.stdin = { on: () => child.stdin, end: () => {} };
    calls.push({ command, env: options.env ?? process.env });
    setImmediate(() => child.emit('spawn'));
    setTimeout(() => child.emit('close', 0), 10);
    return child;
  };
  return { calls, spawnProcess };
}

test('a Claude Code worker runs without the advisor, on its first turn and resumed ones, and a Codex worker is left alone', async t => {
  const { calls, spawnProcess } = fakeProgram('', 0);
  const options = { spawnProcess, settings: unrestricted, settleMs: 0, env: home(t) };
  const { session } = await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff' }, options);
  await messageWorker({ harness: 'Claude Code', session, worktree: '.', prompt: 'news' }, options);
  await messageWorker({ harness: 'Codex', session: 'S-9', worktree: '.', prompt: 'news' }, options);
  assert.deepEqual(calls.map(call => call.options.env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL), ['1', '1', process.env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL]);
});

test('a background Jarvis program is marked as Jarvis in its environment, and a worker program is not', async () => {
  const { calls, spawnProcess } = programWithEnvironment();
  const options = { spawnProcess, settings: restricted, settleMs: 0 };
  const jarvis = await startWorker({ harness: 'Claude Code', worktree: '/work/tl-1', prompt: 'Check tl-1.', phase: 'coordinator' }, options);
  await startWorker({ harness: 'Claude Code', worktree: '/work/tl-1', prompt: 'Write the tests.', phase: 'testing' }, options);
  await messageWorker({ harness: 'Claude Code', session: jarvis.session, worktree: '/work/tl-1', prompt: 'More news on tl-1.', phase: 'coordinator' }, options);
  assert.deepEqual(calls.map(call => call.env.AI_SDLC_ACTOR), ['jarvis', undefined, 'jarvis']);
  assert.ok(calls[0].env.PATH || calls[0].env.Path, 'the marked program still sees the rest of the environment');
});

const failures = {
  'Claude Code': {
    usage: 'Claude AI usage limit reached|1795543200',
    usageNow: 'You’ve hit your limit · resets 3am (Europe/Dublin)',
    signIn: 'Failed to authenticate: OAuth session expired and could not be refreshed',
    signInMissing: 'Invalid API key · Please run /login',
  },
  Codex: {
    usage: 'ERROR: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Nov 24th, 2026 2:12 AM.',
    signIn: 'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.',
  },
};

test('each command-line harness explains a usage limit and a lapsed sign-in in plain words, with what to do', () => {
  for (const [harness, samples] of Object.entries(failures)) {
    const { explain } = row(harness);
    assert.equal(typeof explain, 'function', harness + ' explains its failures');
    for (const [kind, sample] of Object.entries(samples)) {
      const told = explain('2026-11-24T03:38:25Z starting\n' + sample + '\ntokens used\n12');
      assert.ok(told?.reason && told?.next, `${harness} ${kind}: ${JSON.stringify(told)}`);
      assert.match(told.reason, kind.startsWith('usage') ? /usage limit/i : /sign(ed)?[ -]?in/i, `${harness} ${kind}`);
    }
  }
  assert.match(row('Claude Code').explain(failures['Claude Code'].signIn).next, /\/login/);
  assert.match(row('Codex').explain(failures.Codex.signIn).next, /codex login/);
  assert.match(JSON.stringify(row('Codex').explain(failures.Codex.usage)), /2:12 AM/, 'the owner is told when the limit lifts');
});

test('a failure a harness does not recognise is left for the daemon to describe', () => {
  for (const harness of Object.keys(failures)) {
    assert.equal(row(harness).explain('TypeError: something odd happened\n    at main (index.js:1:1)'), undefined, harness);
    assert.equal(row(harness).explain(''), undefined, harness);
  }
});

test('a session the caller chose is the one a Claude Code start runs on and returns', async t => {
  const env = home(t);
  const claude = fakeProgram();
  const result = await startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff', session: 'chosen-by-the-daemon' }, { env, spawnProcess: claude.spawnProcess, settings: restricted, settleMs: 0 });
  assert.equal(claude.calls[0].args[2], 'chosen-by-the-daemon');
  assert.equal(result.session, 'chosen-by-the-daemon');
  assert.ok(existsSync(join(env.AI_SDLC_HOME, 'workers', 'chosen-by-the-daemon.log')), 'the turn is logged under the chosen session');
});

test('the caller is told about the program in the step that spawns it, before anything is awaited, with its process, log, end and a way to stop it', async t => {
  const env = home(t);
  const claude = fakeProgram();
  const told = [];
  const starting = startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff', session: 'early' }, { env, spawnProcess: claude.spawnProcess, settings: restricted, settleMs: 200, onSpawn: spawned => told.push(spawned) });
  assert.equal(told.length, 1, 'onSpawn has been called before startWorker first yields');
  assert.equal(told[0].pid, claude.calls[0].child.pid);
  assert.ok(told[0].log.endsWith('early.log'));
  assert.equal(typeof told[0].stop, 'function');
  claude.calls[0].child.emit('close', 0);
  assert.equal(await told[0].ended, 0);
  await starting;
});

test('onSpawn fires at the spawn, while onTurn still waits for the settle', async t => {
  const env = home(t);
  const working = fakeProgram();
  const events = [];
  const starting = startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff', session: 'settling' }, { env, spawnProcess: working.spawnProcess, settings: restricted, settleMs: 150, onSpawn: () => events.push('spawn'), onTurn: () => events.push('turn') });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(events, ['spawn'], 'the turn is reported when the settle is over, as before');
  await starting;
  assert.deepEqual(events, ['spawn', 'turn']);
});

test('a message to a Claude Code session whose kickoff is still settling waits for the kickoff turn', async t => {
  const env = home(t);
  const { calls, spawnProcess } = fakeProgram();
  const starting = startWorker({ harness: 'Claude Code', worktree: '.', prompt: 'kickoff', session: 'settling-too' }, { env, spawnProcess, settings: restricted, settleMs: 200 });
  const message = messageWorker({ harness: 'Claude Code', session: 'settling-too', worktree: '.', prompt: 'The owner answered.' }, { env, spawnProcess, settings: restricted, settleMs: 0 });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(calls.length, 1, 'the message started a turn beside a kickoff that was still settling');
  calls[0].child.emit('close', 0);
  await Promise.all([starting, message]);
  assert.equal(calls.length, 2);
  calls[1].child.emit('close', 0);
});

test('a Codex start tells the caller its session in the step that learns it, and the turn is registered under it before the start returns', async t => {
  const env = home(t);
  const codex = fakeProgram('{"type":"thread.started","thread_id":"0199-abc"}\n');
  const learned = [];
  const result = await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: codex.spawnProcess, settings: restricted, settleMs: 0, onSession: session => learned.push(session) });
  assert.deepEqual(learned, ['0199-abc']);
  assert.equal(result.session, '0199-abc');
  const message = messageWorker({ harness: 'Codex', session: '0199-abc', worktree: '.', prompt: 'next' }, { env, spawnProcess: codex.spawnProcess, settings: restricted, settleMs: 0 });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(codex.calls.length, 1, 'a message to the learned session waits for the kickoff turn');
  codex.calls[0].child.emit('close', 0);
  await message;
  codex.calls[1].child.emit('close', 0);
});

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

test('a Codex start that reports no session stops its program through the child before it throws, and says so with the process and log', async t => {
  const env = home(t);
  const children = [];
  const spawnProcess = (command, args, options) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options);
    children.push(child);
    return child;
  };
  t.after(() => children.forEach(child => { try { process.kill(child.pid, 'SIGKILL'); } catch {} }));
  const failure = await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess, settings: restricted, settleMs: 0, waitMs: 300 }).then(() => undefined, error => error);
  assert.ok(failure, 'the start fails');
  assert.match(failure.message, new RegExp('did not report a session id, so its process ' + children[0].pid + ' was stopped\\. See .*\\.log\\.'));
  assert.equal(alive(children[0].pid), false, 'the program is not left running');
});

test('a Codex start that reports no session stops the child it spawned through the stopper it is given, never by a bare process id', async t => {
  const env = home(t);
  const silent = fakeProgram();
  const stopped = [];
  const failure = await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { env, spawnProcess: silent.spawnProcess, stopProcess: async child => { stopped.push(child); child.emit('close', null); }, settings: restricted, settleMs: 0, waitMs: 300 }).then(() => undefined, error => error);
  assert.deepEqual(stopped, [silent.calls[0].child], 'the stopper was handed the spawned child');
  assert.match(failure.message, new RegExp('did not report a session id, so its process ' + silent.calls[0].child.pid + ' was stopped\\. See .*\\.log\\.'));
});

test('Claude Code and Codex name the variable that replaces their marker folder, and every row keeps string folders', () => {
  assert.equal(harnesses['Claude Code'].markerEnv, 'CLAUDE_CONFIG_DIR');
  assert.equal(harnesses.Codex.markerEnv, 'CODEX_HOME');
  assert.equal(harnesses.Cursor.markerEnv, undefined);
  assert.equal(harnesses['GitHub Copilot app']?.markerEnv, undefined);
  for (const entry of Object.values(harnesses)) assert.equal(typeof entry.marker, 'string');
  for (const entry of Object.values(harnesses)) assert.equal(typeof entry.skills, 'string');
});

function pathFolder(t, ...names) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-onpath-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const name of names) writeFileSync(join(directory, name), '');
  return directory;
}

test('onPath finds a program in any PATH entry and refuses one that is absent', t => {
  const present = pathFolder(t, 'tool');
  const absent = pathFolder(t);
  assert.equal(onPath('tool', [''], { PATH: [absent, present].join(delimiter) }), true);
  assert.equal(onPath('tool', [''], { PATH: absent }), false);
  assert.equal(onPath('tool', ['.exe', ''], { PATH: present }), true);
  assert.equal(onPath('tool', ['.exe'], { PATH: present }), false);
});

test('onPath reads a PATH key of any case and finds nothing without one', t => {
  const present = pathFolder(t, 'tool');
  assert.equal(onPath('tool', [''], { Path: present }), true);
  assert.equal(onPath('tool', [''], { path: present }), true);
  assert.equal(onPath('tool', [''], { PATHEXT: present }), false);
  assert.equal(onPath('tool', [''], {}), false);
});

test('onPath prefers the exact PATH key over a differently cased one', t => {
  const present = pathFolder(t, 'tool');
  const absent = pathFolder(t);
  assert.equal(onPath('tool', [''], { Path: absent, PATH: present }), true);
  assert.equal(onPath('tool', [''], { Path: present, PATH: absent }), false);
});

test('onPath ignores empty PATH entries instead of searching the current folder', t => {
  const present = pathFolder(t, 'tool');
  const before = process.cwd();
  process.chdir(present);
  try {
    assert.equal(onPath('tool', [''], { PATH: delimiter + join(present, 'nowhere') + delimiter }), false);
    assert.equal(onPath('tool', [''], { PATH: '' }), false);
  } finally {
    process.chdir(before);
  }
});

const windows = { skip: process.platform !== 'win32' };

const programFor = (harness, path, platform = 'win32') => {
  assert.equal(typeof adapter.program, 'function', 'harnesses.mjs exports program()');
  return adapter.program(harness, { PATH: path }, platform);
};

const sameFile = (actual, expected) => assert.equal(realpathSync.native(actual), realpathSync.native(expected));

const unreadable = (name, command) => `${name} is installed as a ${command}.cmd script the factory cannot read; only npm's script is supported on Windows. Reinstall ${name} with npm, or install its native program, which provides ${command}.exe.`;

function broken(problem, name, command, target) {
  assert.ok(problem?.startsWith(`${name}'s ${command}.cmd points to `), problem);
  assert.ok(problem.endsWith(`${target}, which is missing or is not a program. Reinstall ${name}.`), problem);
}

function searchPath(t, value) {
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
  const before = process.env[key];
  process.env[key] = value;
  t.after(() => { process.env[key] = before; });
}

test('npm\'s Claude Code script resolves to the claude.exe it runs', windows, t => {
  const { prefix } = npmPrefix(t);
  const exe = npmClaude(prefix);
  const found = programFor('Claude Code', prefix);
  assert.equal(found.problem, undefined);
  sameFile(found.command, exe);
  assert.equal(launchProblem('Claude Code', { PATH: prefix }, 'win32'), null);
});

test('blank lines after npm\'s last line do not hide the program', windows, t => {
  const { prefix } = npmPrefix(t);
  const exe = npmClaude(prefix);
  put(join(prefix, 'claude.cmd'), directShim(claudeTarget) + '\r\n\r\n');
  sameFile(programFor('claude-code', prefix).command, exe);
});

test('npm\'s Codex script resolves to the vendor codex.exe, wherever npm put its package', windows, async t => {
  for (const layout of ['nested', 'beside', 'own']) {
    await t.test(layout, t => {
      const { prefix } = npmPrefix(t);
      const { root, exe } = npmCodex(prefix, { layout });
      const found = programFor('Codex', prefix);
      assert.equal(found.problem, undefined);
      sameFile(found.command, exe);
      sameFile(found.env.CODEX_MANAGED_PACKAGE_ROOT, root);
      assert.equal(found.env.CODEX_MANAGED_BY_NPM, '1');
      assert.equal(launchProblem('Codex', { PATH: prefix }, 'win32'), null);
    });
  }
});

test('Codex\'s program is looked up for the processor it runs on', windows, async t => {
  for (const arch of ['x64', 'arm64']) {
    await t.test(arch, t => {
      const { prefix } = npmPrefix(t);
      const { exe } = npmCodex(prefix, { arch });
      assert.equal(typeof harnesses.Codex.nativeProgram, 'function');
      sameFile(harnesses.Codex.nativeProgram(join(prefix, ...codexTarget.split('\\')), arch).command, exe);
    });
  }
});

test('a native program in any PATH folder wins over an earlier script, under its bare name', windows, t => {
  const { root, prefix } = npmPrefix(t);
  npmClaude(prefix);
  put(join(prefix, 'codex.cmd'), 'echo hand written');
  const native = join(root, 'native');
  put(join(native, 'claude.exe'));
  put(join(native, 'codex.com'));
  const path = [prefix, native].join(delimiter);
  assert.deepEqual(programFor('Claude Code', path), { command: 'claude' });
  assert.deepEqual(programFor('Codex', path), { command: 'codex' });
});

test('the first script in PATH order is the one read', windows, t => {
  const { root, prefix } = npmPrefix(t);
  npmClaude(prefix);
  const first = join(root, 'wrapper');
  put(join(first, 'claude.bat'), '@echo off\r\n');
  assert.equal(programFor('Claude Code', [first, prefix].join(delimiter)).problem, unreadable('Claude Code', 'claude'));
});

test('any script that is not npm\'s is refused as one the factory cannot read', windows, async t => {
  const hand = target => `@echo off\r\n"${target}" %*\r\n`;
  const cases = {
    'hand-written wrapper with an absolute path': ['claude.cmd', prefix => hand(join(prefix, ...claudeTarget.split('\\')))],
    'npm line that is not the last': ['claude.cmd', () => directShim(claudeTarget) + 'echo done\r\n'],
    'pnpm-style script': ['claude.cmd', () => `@echo off\r\n"%~dp0\\${claudeTarget}"   %*\r\n`],
    'text after the arguments': ['claude.cmd', () => directShim(claudeTarget).replace('%*', '%* & echo done')],
    'unrelated text before the target': ['claude.cmd', () => directShim(claudeTarget).replace('"%dp0%', 'call "%dp0%')],
    'target with text after .exe': ['claude.cmd', prefix => {
      put(join(prefix, ...claudeTarget.split('\\')) + '.bak', 'MZ');
      return directShim(claudeTarget + '.bak');
    }],
    'batch file': ['claude.bat', () => '@echo off\r\nclaude-real %*\r\n'],
    'JavaScript target for a harness with no native lookup': ['claude.cmd', () => nodeShim('node_modules\\@anthropic-ai\\claude-code\\cli.js')],
  };
  for (const [title, [file, content]] of Object.entries(cases)) {
    await t.test(title, t => {
      const { prefix } = npmPrefix(t);
      npmClaude(prefix);
      rmSync(join(prefix, 'claude.cmd'));
      put(join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'));
      put(join(prefix, file), content(prefix));
      assert.deepEqual(programFor('Claude Code', prefix), { problem: unreadable('Claude Code', 'claude') });
      assert.equal(launchProblem('Claude Code', { PATH: prefix }, 'win32'), unreadable('Claude Code', 'claude'));
    });
  }
});

test('npm\'s script with a missing or non-program target says to reinstall', windows, async t => {
  for (const [title, program] of [['missing', null], ['the placeholder left by --ignore-scripts', 'echo "claude native binary not installed"\n']]) {
    await t.test('Claude Code, ' + title, t => {
      const { prefix } = npmPrefix(t);
      npmClaude(prefix, { program });
      broken(programFor('Claude Code', prefix).problem, 'Claude Code', 'claude', 'claude.exe');
      broken(launchProblem('Claude Code', { PATH: prefix }, 'win32'), 'Claude Code', 'claude', 'claude.exe');
    });
    await t.test('Codex, ' + title, t => {
      const { prefix } = npmPrefix(t);
      npmCodex(prefix, { program });
      broken(programFor('Codex', prefix).problem, 'Codex', 'codex', 'codex.exe');
      broken(launchProblem('Codex', { PATH: prefix }, 'win32'), 'Codex', 'codex', 'codex.exe');
    });
  }
});

test('the program a script points to is closed again after it is checked', windows, async t => {
  for (const [title, content, problem] of [['a program', 'MZ', false], ['not a program', 'echo no', true]]) {
    await t.test(title, t => {
      const { prefix } = npmPrefix(t);
      const exe = npmClaude(prefix, { program: content });
      const { openSync, closeSync } = fs;
      const opened = [];
      const open = new Set();
      t.after(() => {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        for (const handle of open) closeSync(handle);
      });
      t.mock.method(fs, 'openSync', (file, ...rest) => {
        const handle = openSync(file, ...rest);
        if (file === exe) {
          opened.push(handle);
          open.add(handle);
        }
        return handle;
      });
      t.mock.method(fs, 'closeSync', handle => {
        closeSync(handle);
        open.delete(handle);
      });
      syncBuiltinESMExports();
      assert.equal(launchProblem('Claude Code', { PATH: prefix }, 'win32') !== null, problem);
      assert.equal(opened.length, 1, 'the program was opened to be checked');
      assert.deepEqual([...open], [], 'the program was left open');
    });
  }
});

test('a Codex script whose target is not JavaScript is refused as one the factory cannot read', windows, async t => {
  for (const extension of ['ps1', 'json']) {
    await t.test(extension, t => {
      const { prefix } = npmPrefix(t);
      npmCodex(prefix);
      const target = codexTarget.replace(/js$/, extension);
      put(join(prefix, ...target.split('\\')));
      put(join(prefix, 'codex.cmd'), nodeShim(target));
      assert.deepEqual(programFor('Codex', prefix), { problem: unreadable('Codex', 'codex') });
    });
  }
});

test('a Codex install with no platform program in any layout is reported at the package\'s own vendor path', windows, async t => {
  for (const layout of ['nested', 'beside', 'own']) {
    await t.test(layout, t => {
      const { prefix } = npmPrefix(t);
      const { root } = npmCodex(prefix, { layout, program: null });
      const [, triple] = platformPackages[process.arch] ?? platformPackages.x64;
      const own = join(root, 'vendor', triple, 'bin', 'codex.exe');
      assert.equal(programFor('Codex', prefix).problem, `Codex's codex.cmd points to ${own}, which is missing or is not a program. Reinstall Codex.`);
    });
  }
});

test('off Windows a program is its bare name, and a script does not count', t => {
  const { prefix } = npmPrefix(t);
  put(join(prefix, 'claude'));
  put(join(prefix, 'codex.cmd'), nodeShim(codexTarget));
  assert.deepEqual(programFor('Claude Code', prefix, 'linux'), { command: 'claude' });
  assert.match(programFor('Codex', prefix, 'linux').problem, /"codex" was not found on PATH/);
});

test('an injected spawn still receives the bare command when npm\'s script is on PATH', windows, async t => {
  const { prefix } = npmPrefix(t);
  npmClaude(prefix);
  npmCodex(prefix);
  searchPath(t, prefix);
  const env = home(t);
  for (const [harness, command] of [['Claude Code', 'claude'], ['Codex', 'codex']]) {
    const fake = fakeProgram();
    await messageWorker({ harness, session: 'bare-' + command, worktree: '.', prompt: 'x' }, { env, spawnProcess: fake.spawnProcess, settings: restricted, settleMs: 0, launchEnv: { PATH: prefix } });
    assert.equal(fake.calls[0].command, command);
    fake.calls[0].child.emit('close', 0);
  }
});

test('a start runs the vendor codex.exe behind npm\'s script, with its arguments and stdin unchanged', windows, async t => {
  const { root, prefix } = npmPrefix(t);
  const codex = npmCodex(prefix, { copy: process.execPath });
  const worktree = join(root, 'work');
  put(join(worktree, 'exec'), [
    "const fs = require('node:fs');",
    "const seen = { program: process.execPath, args: process.argv.slice(2), stdin: fs.readFileSync(0, 'utf8'), packageRoot: process.env.CODEX_MANAGED_PACKAGE_ROOT, byNpm: process.env.CODEX_MANAGED_BY_NPM };",
    "fs.writeFileSync('seen.json', JSON.stringify(seen));",
    "console.log(JSON.stringify({ type: 'thread.started', thread_id: '0199-npm' }));",
  ].join('\n'));
  searchPath(t, join(root, 'nothing'));
  const settings = { permissions: 'restricted', tools: [] };
  const turns = [];
  const result = await startWorker({ harness: 'Codex', worktree, prompt: 'kickoff %PATH% a&b "quoted"' }, { env: home(t), launchEnv: { PATH: prefix }, settings, settleMs: 0, waitMs: 15000, onTurn: turn => turns.push(turn) });
  assert.equal(await turns[0].ended, 0);
  const seen = JSON.parse(readFileSync(join(worktree, 'seen.json'), 'utf8'));
  assert.equal(result.session, '0199-npm');
  sameFile(seen.program, codex.exe);
  assert.deepEqual(seen.args, commandFor('Codex', 'start', {}, settings).args.slice(1));
  assert.equal(seen.stdin, 'kickoff %PATH% a&b "quoted"');
  sameFile(seen.packageRoot, codex.root);
  assert.equal(seen.byNpm, '1');
});

test('a start runs the claude.exe behind npm\'s script', windows, async t => {
  const { root, prefix } = npmPrefix(t);
  npmClaude(prefix, { copy: process.execPath });
  searchPath(t, join(root, 'nothing'));
  await assert.rejects(startWorker({ harness: 'Claude Code', worktree: root, prompt: 'kickoff' }, { env: home(t), launchEnv: { PATH: prefix }, settings: restricted, settleMs: 15000 }),
    /claude\.exe: bad option: --session-id/);
});

test('a script found through a relative PATH folder resolves to absolute paths', windows, async t => {
  await t.test('Claude Code', t => {
    const { root, prefix } = npmPrefix(t);
    const exe = npmClaude(prefix);
    const before = process.cwd();
    process.chdir(root);
    try {
      const found = programFor('Claude Code', 'npm prefix (x86)');
      assert.equal(found.problem, undefined);
      assert.ok(isAbsolute(found.command), `the program path is relative: ${found.command}`);
      sameFile(found.command, exe);
    } finally {
      process.chdir(before);
    }
  });
  await t.test('Codex', t => {
    const { root, prefix } = npmPrefix(t);
    const codex = npmCodex(prefix);
    const before = process.cwd();
    process.chdir(root);
    try {
      const found = programFor('Codex', 'npm prefix (x86)');
      assert.equal(found.problem, undefined);
      assert.ok(isAbsolute(found.command), `the program path is relative: ${found.command}`);
      assert.ok(isAbsolute(found.env.CODEX_MANAGED_PACKAGE_ROOT), `the package root is relative: ${found.env.CODEX_MANAGED_PACKAGE_ROOT}`);
      sameFile(found.command, codex.exe);
      sameFile(found.env.CODEX_MANAGED_PACKAGE_ROOT, codex.root);
    } finally {
      process.chdir(before);
    }
  });
});

test('a start with a relative PATH folder runs the program from a different worktree', windows, async t => {
  const { root, prefix } = npmPrefix(t);
  npmClaude(prefix, { copy: process.execPath });
  const worktree = join(root, 'work');
  mkdirSync(worktree);
  searchPath(t, join(root, 'nothing'));
  const env = home(t);
  const before = process.cwd();
  process.chdir(root);
  try {
    await assert.rejects(startWorker({ harness: 'Claude Code', worktree, prompt: 'kickoff' }, { env, launchEnv: { PATH: 'npm prefix (x86)' }, settings: restricted, settleMs: 15000 }),
      /claude\.exe: bad option: --session-id/);
  } finally {
    process.chdir(before);
  }
});

test('a start refuses a script it cannot read or a broken npm install, and runs neither', windows, async t => {
  const ran = '@echo off\r\necho ran> "%~dp0ran.txt"\r\n';
  const cases = [
    ['unrecognized .cmd', prefix => put(join(prefix, 'claude.cmd'), ran), problem => assert.equal(problem, unreadable('Claude Code', 'claude'))],
    ['unrecognized .bat', prefix => put(join(prefix, 'claude.bat'), ran), problem => assert.equal(problem, unreadable('Claude Code', 'claude'))],
    ['placeholder program', prefix => npmClaude(prefix, { program: 'not a program' }), problem => broken(problem, 'Claude Code', 'claude', 'claude.exe')],
  ];
  for (const [title, make, check] of cases) {
    await t.test(title, async t => {
      const { root, prefix } = npmPrefix(t);
      make(prefix);
      searchPath(t, prefix);
      const options = { env: home(t), settings: restricted, settleMs: 0 };
      const refused = error => { check(error.message); return true; };
      await assert.rejects(startWorker({ harness: 'Claude Code', worktree: root, prompt: 'x' }, options), refused);
      await assert.rejects(messageWorker({ harness: 'Claude Code', session: 'refused-' + title, worktree: root, prompt: 'x' }, options), refused);
      assert.ok(!existsSync(join(prefix, 'ran.txt')));
    });
  }
});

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

function gaveUp(result, message) {
  assert.equal(result.killed, false, 'still running after ' + stdinKillMs + ' ms and had to be killed');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(message), JSON.stringify(result.stderr) + ' does not say ' + JSON.stringify(message));
  assert.ok(result.ms < 15000, 'took ' + result.ms + ' ms to give up');
}

function noHarnessProgram(t) {
  const root = mkdtempSync(join(tmpdir(), 'factory-stdin-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const [home, worktree, empty] = ['home', 'worktree', 'empty'].map(name => join(root, name));
  for (const folder of [home, worktree, empty]) mkdirSync(folder);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'));
  Object.assign(env, { PATH: empty, AI_SDLC_HOME: home });
  assert.ok(launchProblem('Claude Code', env), 'No harness program may be reachable, or this test could start a real worker.');
  return { home, worktree, env };
}

for (const [name, input] of [
  ['stdin open and nothing sent', undefined],
  ['stdin closed after nothing', ''],
  ['stdin closed after only whitespace', ' \r\n\t \n'],
]) {
  test('harnesses.mjs start with ' + name + ' exits 1, names the kickoff and starts no worker', async t => {
    const { home, worktree, env } = noHarnessProgram(t);
    const result = await piped([pathOf(new URL('./harnesses.mjs', import.meta.url)), 'start', 'Claude Code', worktree], { env, feed: input === undefined ? () => {} : stdin => stdin.end(input) });
    gaveUp(result, 'Send the kickoff prompt on stdin');
    assert.match(result.stderr, input === undefined ? /No kickoff arrived on stdin within 5 seconds\./ : /The kickoff on stdin is empty\./);
    assert.equal(existsSync(join(home, 'workers')), false, 'a worker log folder was created');
  });
}

test('harnesses.mjs start hands a piped kickoff to a worker of the named harness in the named worktree', async t => {
  const { home, worktree, env } = noHarnessProgram(t);
  const { root, prefix } = npmPrefix(t);
  const fake = [
    "const fs = require('node:fs');",
    "fs.writeFileSync('seen.json', JSON.stringify({ cwd: process.cwd(), stdin: fs.readFileSync(0, 'utf8') }));",
    "console.log(JSON.stringify({ type: 'thread.started', thread_id: 'fake-thread' }));",
  ].join('\n');
  if (process.platform === 'win32') {
    npmCodex(prefix, { copy: process.execPath });
    put(join(worktree, 'exec'), fake);
  } else {
    chmodSync(put(join(prefix, 'codex'), '#!' + process.execPath + '\n' + fake), 0o755);
  }
  env.PATH = prefix;
  const found = program('Codex', env);
  assert.ok(process.platform === 'win32' ? found.command.startsWith(root) : onPath('codex', [''], env), 'Only the fake program may be started.');
  const result = await piped([pathOf(new URL('./harnesses.mjs', import.meta.url)), 'start', 'Codex', worktree], { env, feed: stdin => stdin.end('Scout the repository.') });
  assert.equal(result.killed, false);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { session: 'fake-thread', log: JSON.parse(result.stdout).log });
  assert.ok(JSON.parse(result.stdout).log.startsWith(join(home, 'workers')));
  const seen = JSON.parse(readFileSync(join(worktree, 'seen.json'), 'utf8'));
  assert.equal(seen.stdin, 'Scout the repository.');
  assert.equal(realpathSync.native(seen.cwd), realpathSync.native(worktree));
});

function wranRecord(t) {
  const directory = mkdtempSync(join(tmpdir(), 'factory-wran-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'record.jsonl');
  writeFileSync(file, JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'kept-model' } }) + '\n');
  return { directory, file };
}

test('sessionRan throws an error from a harness row\'s record instead of hiding it', t => {
  t.mock.method(harnesses['Claude Code'], 'record', () => { throw new Error('record broke'); });
  assert.throws(() => sessionRan('Claude Code', 'wran-record-throws', {}), /record broke/);
});

test('sessionRan throws an error from a harness row\'s ran on the newest line, and closes the record', t => {
  const { file } = wranRecord(t);
  t.mock.method(harnesses['Claude Code'], 'record', () => file);
  t.mock.method(harnesses['Claude Code'], 'ran', () => { throw new Error('ran broke'); });
  const probe = fs.openSync(file, 'r');
  fs.closeSync(probe);
  assert.throws(() => sessionRan('Claude Code', 'wran-ran-throws', {}), /ran broke/);
  const next = fs.openSync(file, 'r');
  fs.closeSync(next);
  assert.equal(next, probe, 'the record was left open: the next descriptor is not the one sessionRan used');
});

test('sessionRan still shows nothing for a record it cannot open or read, or has none to read', t => {
  const { directory } = wranRecord(t);
  t.mock.method(harnesses['Claude Code'], 'record', ({ session }) => session === 'wran-none' ? undefined : session === 'wran-dir' ? directory : join(directory, 'missing.jsonl'));
  assert.equal(sessionRan('Claude Code', 'wran-none', {}), undefined, 'no record');
  assert.equal(sessionRan('Claude Code', 'wran-missing', {}), undefined, 'a record that does not exist');
  assert.equal(sessionRan('Claude Code', 'wran-dir', {}), undefined, 'a record path that is a directory');
  assert.equal(sessionRan('Cursor', 'wran-cursor', {}), undefined, 'a harness with no record');
  assert.equal(sessionRan('Claude Code', undefined, {}), undefined, 'no session');
});

test('a null line above a valid assistant line does not hide the model', t => {
  const directory = mkdtempSync(join(tmpdir(), 'factory-wran-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const env = { CLAUDE_CONFIG_DIR: join(directory, 'claude') };
  const project = join(env.CLAUDE_CONFIG_DIR, 'projects', 'C--work-wran');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'wran-null.jsonl'),
    JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'under-null' } }) + '\nnull\n7\n');
  assert.deepEqual(sessionRan('Claude Code', 'wran-null', env), { model: 'under-null' });
});

test('harnessName gives the table\'s name for a name in any case or an id, and nothing for an unknown one', () => {
  assert.equal(adapter.harnessName('claude code'), 'Claude Code');
  assert.equal(adapter.harnessName('Claude Code'), 'Claude Code');
  assert.equal(adapter.harnessName('claude-code'), 'Claude Code');
  assert.equal(adapter.harnessName('CODEX'), 'Codex');
  assert.equal(adapter.harnessName('Nonexistent'), undefined);
  assert.throws(() => row('Nonexistent'), /"Nonexistent" is not a known harness\. Known: /);
});

test('PROFQ-1 criterion 6: a saved profile with no workerPermissions gives unrestricted workers', t => {
  assert.equal(workerSettings(home(t, {})).permissions, 'unrestricted');
  assert.equal(workerSettings(home(t, { workerPermissions: 'restricted' })).permissions, 'restricted');
  for (const workerPermissions of [null, 'sometimes', '']) {
    assert.equal(workerSettings(home(t, { workerPermissions })).permissions, 'restricted', JSON.stringify(workerPermissions));
  }
});

test('PROFQ-1 criterion 7: with no workerPermissions saved, both command-line harnesses start with full control', t => {
  const open = workerSettings(home(t, {}));
  const held = workerSettings(home(t, { workerPermissions: 'restricted' }));
  const args = (harness, settings) => commandFor(harness, 'start', { session: 'S-1' }, settings).args;
  assert.ok(args('Claude Code', open).join(' ').includes('--permission-mode bypassPermissions'));
  assert.ok(args('Codex', open).includes('--dangerously-bypass-approvals-and-sandbox'));
  assert.ok(args('Claude Code', held).join(' ').includes('--permission-mode acceptEdits'));
  assert.ok(args('Codex', held).includes('sandbox_mode="workspace-write"'));
  assert.ok(!args('Codex', held).includes('--dangerously-bypass-approvals-and-sandbox'));
});

function replacementHome(t, profile) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'factory-replacements-')));
  const saved = { AI_SDLC_HOME: process.env.AI_SDLC_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  Object.assign(process.env, { AI_SDLC_HOME: directory, CLAUDE_CONFIG_DIR: join(directory, 'claude') });
  writeFileSync(join(directory, 'profile.json'), JSON.stringify(profile));
  const skills = join(directory, 'claude', 'skills');
  mkdirSync(skills, { recursive: true });
  const linked = name => {
    const target = join(directory, 'sources', name);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'SKILL.md'), '# ' + name);
    symlinkSync(target, join(skills, name), 'junction');
    return [adapter.readRule(join(skills, name)), adapter.readRule(target)];
  };
  return { directory, skills, linked };
}

const readRules = (harness, kind, settings) => commandFor(harness, kind, { session: 'S-1' }, settings).args.filter(arg => arg.startsWith('Read('));

test('SKILLS-29 criterion 8: a restricted Claude Code worker may read each declared replacement, by its link and its target', t => {
  const { linked } = replacementHome(t, {
    workerPermissions: 'restricted',
    replacementSkills: { review: 'my-review', diagram: null },
    repos: { 'a/b': { gates: {}, replacementSkills: { implementation: 'team-build', review: null } } },
  });
  const expected = [...linked('my-review'), ...linked('team-build')].sort();
  linked('undeclared');
  for (const kind of ['start', 'message']) {
    assert.deepEqual(readRules('Claude Code', kind, workerSettings()).sort(), expected, kind);
  }
});

test('SKILLS-29 criterion 8: a bad name or a skill that is not installed adds no read rule and the command is still built', t => {
  const { skills, linked } = replacementHome(t, {
    workerPermissions: 'restricted',
    replacementSkills: { planInterview: '*', testFirst: '..', implementation: 'nested/skill', review: 'my-review', beforeAndAfter: 'absent-skill', diagram: '.' },
    repos: { 'a/b': { gates: {}, replacementSkills: { planInterview: 42, testFirst: '', implementation: '-lead' } }, 'c/d': { gates: {}, replacementSkills: 'my-review' } },
  });
  for (const name of ['nested/skill', '-lead']) mkdirSync(join(skills, name), { recursive: true });
  const expected = linked('my-review').sort();
  assert.deepEqual(readRules('Claude Code', 'start', workerSettings()).sort(), expected);
});

test('SKILLS-29 criterion 8: only a whole skill folder name is a replacement, even when a SKILL.md sits at the joined path', t => {
  const bad = ['nested/skill', 'my skill', '../outside', '-lead', '_lead', '.hidden', '..', '.', 'trail/'];
  const { skills, linked } = replacementHome(t, {
    workerPermissions: 'restricted',
    replacementSkills: Object.fromEntries([...bad, '*x', 'My.skill_2-b'].map((name, index) => ['phase' + index, name])),
  });
  for (const name of bad) {
    mkdirSync(join(skills, name), { recursive: true });
    writeFileSync(join(skills, name, 'SKILL.md'), '# ' + name);
  }
  const expected = linked('My.skill_2-b').sort();
  assert.deepEqual(workerSettings().replacements, ['My.skill_2-b']);
  assert.deepEqual(readRules('Claude Code', 'start', workerSettings()).sort(), expected);
});

test('SKILLS-29 criterion 8: replacementSkills written as a string grants nothing', t => {
  const { linked } = replacementHome(t, {
    workerPermissions: 'restricted',
    replacementSkills: 'abc',
    repos: { 'a/b': { gates: {}, replacementSkills: 'abc' } },
  });
  for (const name of ['a', 'b', 'c']) linked(name);
  assert.equal(workerSettings().replacements, undefined);
  assert.deepEqual(readRules('Claude Code', 'start', workerSettings()), []);
});

test('SKILLS-29 criterion 8: a declared skill folder with no SKILL.md adds no read rule', t => {
  const { skills } = replacementHome(t, { workerPermissions: 'restricted', replacementSkills: { review: 'hollow' } });
  mkdirSync(join(skills, 'hollow'));
  assert.deepEqual(readRules('Claude Code', 'start', workerSettings()), []);
});

test('SKILLS-29 criterion 8: a declared replacement that is a plain folder gets one read rule, not two', t => {
  const { skills } = replacementHome(t, { workerPermissions: 'restricted', replacementSkills: { review: 'my-review' } });
  const folder = join(skills, 'my-review');
  mkdirSync(folder);
  writeFileSync(join(folder, 'SKILL.md'), '# my-review');
  assert.deepEqual(readRules('Claude Code', 'start', workerSettings()), [adapter.readRule(folder)]);
});

test('SKILLS-29 criterion 8: replacements leave unrestricted and Codex command lines as they were', t => {
  const { directory, linked } = replacementHome(t, { workerPermissions: 'unrestricted', replacementSkills: { review: 'my-review' } });
  linked('my-review');
  const built = () => ['Claude Code', 'Codex'].map(harness => commandFor(harness, 'start', { session: 'S-1' }, workerSettings()));
  const restrictedCodex = () => commandFor('Codex', 'start', { session: 'S-1' }, { ...workerSettings(), permissions: 'restricted' });
  const withReplacement = [...built(), restrictedCodex()];
  writeFileSync(join(directory, 'profile.json'), JSON.stringify({ workerPermissions: 'unrestricted' }));
  assert.deepEqual(withReplacement, [...built(), restrictedCodex()]);
});

const stoppingProgram = exit => {
  const program = fakeProgram();
  const stopped = [];
  const stopProcess = async child => {
    stopped.push(child.pid);
    child.emit('close', ...exit);
    return true;
  };
  return { ...program, stopped, stopProcess };
};

for (const [name, exit] of [['an exit code', [1, null]], ['a signal', [null, 'SIGKILL']]]) {
  test('messageWorker hands onTurn a stop handle, and a turn it stops in the start window, ending with ' + name + ', is not a failed delivery', async t => {
    const program = stoppingProgram(exit);
    const turns = [];
    const sent = messageWorker({ harness: 'Codex', session: 'stop-' + exit.join('-'), worktree: '.', prompt: 'next' },
      { spawnProcess: program.spawnProcess, stopProcess: program.stopProcess, settings: restricted, env: home(t), settleMs: 2000, onTurn: running => turns.push(running) });
    for (let waited = 0; !turns.length && waited < 100; waited += 1) await new Promise(done => setTimeout(done, 10));
    assert.equal(typeof turns[0]?.stop, 'function');
    await turns[0].stop();
    await sent;
    assert.deepEqual(program.stopped, [program.calls[0].child.pid]);
  });

  test('startWorker returns normally when its turn is stopped in the start window, ending with ' + name, async t => {
    for (const harness of ['Claude Code', 'Codex']) {
      const program = stoppingProgram(exit);
      let stop;
      const started = startWorker({ harness, worktree: '.', prompt: 'kickoff' }, { spawnProcess: program.spawnProcess,
        stopProcess: program.stopProcess, settings: restricted, env: home(t), settleMs: 200, waitMs: 500, onSpawn: child => { stop = child.stop; } });
      setTimeout(() => stop(), 30);
      await assert.doesNotReject(started, harness);
    }
  });
}

test('startWorker returns normally when a Codex turn is stopped while it waits for the session id', async t => {
  const program = stoppingProgram([1, null]);
  let spawned;
  const started = startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' }, { spawnProcess: program.spawnProcess,
    stopProcess: program.stopProcess, settings: restricted, env: home(t), settleMs: 0, waitMs: 1000, onSpawn: child => { spawned = child; } });
  setTimeout(() => spawned.stop(), 100);
  assert.deepEqual(await started, { log: spawned.log });
});

test('messageWorker reports no turn for a program that never started', async t => {
  const spawnProcess = () => {
    const child = new EventEmitter();
    child.stdin = { on: () => child.stdin, end: () => {} };
    setImmediate(() => child.emit('error', new Error('spawn codex ENOENT')));
    return child;
  };
  const turns = [];
  await assert.rejects(messageWorker({ harness: 'Codex', session: 'never-started', worktree: '.', prompt: 'next' },
    { spawnProcess, settings: restricted, env: home(t), settleMs: 0, onTurn: running => turns.push(running) }), /ENOENT/);
  assert.deepEqual(turns, []);
});

for (const [name, stopProcess, stopped] of [
  ['reports it stopped', async () => true, true],
  ['reports it did not stop', async () => false, false],
  ['fails', async () => { throw new Error('no taskkill'); }, false],
]) {
  test('a Codex start with no session id whose stopper ' + name + ' says whether the process may still be running', async t => {
    const silent = fakeProgram();
    const failure = await startWorker({ harness: 'Codex', worktree: '.', prompt: 'kickoff' },
      { spawnProcess: silent.spawnProcess, stopProcess, settings: restricted, env: home(t), settleMs: 0, waitMs: 250 }).then(() => undefined, error => error);
    assert.equal(failure?.stopped, stopped);
    assert.ok(failure.message.includes('so its process ' + silent.calls[0].child.pid + (stopped ? ' was stopped. See ' : ' may still be running after being asked to stop. See ')), failure.message);
  });
}
