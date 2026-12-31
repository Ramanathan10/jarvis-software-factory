import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openScoutStore as openStore } from '../e2e/scout-story.mjs';

const scripted = fileURLToPath(new URL('./scripted.mjs', import.meta.url));
const consoleCli = fileURLToPath(new URL('../mission-console/jarvis.mjs', import.meta.url));

function turn(t, step, book = () => ({}), { pace, turnMs = 20000, setup } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'scripted-'));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const db = join(home, 'console.sqlite');
  const store = openStore(db);
  try {
    const created = store.record({ story: 'one', key: 'create', type: 'create', title: 'One', detail: 'Brief.', branch: 'one', worktree: home, harness: 'Claude Code' });
    if (setup) {
      let count = 0;
      setup(fields => {
        const story = store.snapshot().find(item => item.id === 'one');
        return store.record({ story: 'one', key: 'setup-' + (count += 1), revision: story.revision, ...(fields.type === 'release-worker' ? { assignment: story.worker.id } : {}), ...fields });
      });
    } else {
      const scouted = store.record({ story: 'one', key: 'scout', type: 'handoff', revision: created.revision, detail: 'Pack.' });
      store.record({ story: 'one', key: 'assign', type: 'assign-worker', revision: scouted.revision, session: 'session-one' });
    }
  } finally {
    store.close();
  }
  mkdirSync(join(home, 'playbooks'));
  writeFileSync(join(home, 'playbooks', 'one.json'), JSON.stringify({ story: 'one', db, console: consoleCli, turnMs, pace,
    turns: [{ role: 'planner', phase: 'planning', turn: 'first', steps: [step] }], ...book(home) }));
  const result = spawnSync(process.execPath, [scripted, 'claude', '--session-id', 'session-one'], {
    input: 'Work on story one now.', encoding: 'utf8', timeout: 60000, env: { ...process.env, AI_SDLC_HOME: home, AI_SDLC_ACTOR: '' },
  });
  return { ...result, home, db };
}

const early = { type: 'pr-opened', url: 'https://github.com/acme/widgets/pull/1' };

test('a refused step passes when the store refuses the event with a matching message', t => {
  const result = turn(t, { refused: early, match: 'not publishing' });
  assert.equal(result.status, 0, result.stderr);
});

test('a refused step fails the turn when the store accepts the event', t => {
  const result = turn(t, { refused: { type: 'draft-plan', detail: 'Draft.' }, match: 'not publishing' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /draft-plan was accepted/);
});

test('a refused step fails the turn when the refusal does not match', t => {
  const result = turn(t, { refused: early, match: 'diagram-start' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /refused without matching diagram-start/);
});

for (const [name, step] of [['no match', { refused: early }], ['an empty match', { refused: early, match: '' }]]) {
  test('a refused step with ' + name + ' fails the turn', t => {
    const result = turn(t, step);
    assert.notEqual(result.status, 0, result.stderr);
    assert.match(result.stderr, /A refused step needs match, a non-empty regular expression string\./);
  });
}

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

test('a scripted program with stdin open and nothing sent exits 1 and logs no call', async t => {
  const home = mkdtempSync(join(tmpdir(), 'scripted-stdin-'));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const result = await piped([scripted, 'claude', '-p'], { env: { ...process.env, AI_SDLC_HOME: home, AI_SDLC_ACTOR: '' } });
  gaveUp(result, 'Send the prompt on stdin');
  assert.match(result.stderr, /No prompt arrived on stdin within 5 seconds\./);
  assert.equal(existsSync(join(home, 'scripted-calls.jsonl')), false);
});

const hints = { record: 'Send the event as JSON on stdin', start: 'Send the kickoff prompt on stdin' };

function activities(db) {
  const store = openStore(db);
  try {
    return store.history('one').filter(event => event.type === 'activity').map(event => event.detail);
  } finally {
    store.close();
  }
}

function fakeServe(lines) {
  return home => {
    const serve = join(home, 'fake-serve.mjs');
    writeFileSync(serve, ["import { writeFileSync } from 'node:fs';",
      'writeFileSync(' + JSON.stringify(join(home, 'seen.json')) + ', JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));',
      ...lines].join('\n'));
    return { serve, port: 1 };
  };
}

const answers = (code, text) => fakeServe(['process.stderr.write(' + JSON.stringify(text) + ');', 'process.exitCode = ' + code + ';']);
const seen = home => JSON.parse(readFileSync(join(home, 'seen.json'), 'utf8'));

test('a stray record step passes when the console refuses a record with no input', t => {
  const result = turn(t, { stray: 'record' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(activities(result.db), ['E2E stray record refused with the input hint']);
});

test('a stray start step runs serve start for the story and port, and passes on exit 1 with the kickoff hint', t => {
  const result = turn(t, { stray: 'start' }, answers(1, hints.start + '\n'));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(seen(result.home).args, ['start', 'one', '1']);
  assert.deepEqual(activities(result.db), ['E2E stray start refused with the input hint']);
});

for (const [name, code, text] of [
  ['exits with another code despite the hint', 2, hints.start],
  ['exits 0 despite the hint', 0, hints.start],
  ['exits 1 with another hint', 1, hints.record],
]) {
  test('a stray start step fails the turn when the program ' + name, t => {
    const result = turn(t, { stray: 'start' }, answers(code, '  ' + text + '\n'));
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stderr.trim(), 'A start with no input exited ' + code + ' with ' + JSON.stringify(text) + '.');
    assert.deepEqual(activities(result.db), []);
  });
}

test('a stray step kills a program still running at the turn deadline and fails the turn, naming it', t => {
  const result = turn(t, { stray: 'start' }, home => ({ ...fakeServe(['setTimeout(() => {}, 20000);'])(home), turnMs: 4000 }));
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stderr.trim(), 'A start with no input was still running after 4 s and was killed (pid ' + seen(result.home).pid + ').');
  assert.deepEqual(activities(result.db), []);
});

function timed(t, step, options) {
  const began = Date.now();
  const result = turn(t, step, undefined, options);
  return { ...result, ms: Date.now() - began };
}

for (const [name, step, pace, least] of [
  ['with no pace sleeps its milliseconds', { wait: 1500 }, undefined, 1500],
  ['sleeps its milliseconds times the pace', { wait: 1000 }, 3, 3000],
]) {
  test('a wait step ' + name, t => {
    const result = timed(t, step, { pace });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.ms >= least, 'the turn took ' + result.ms + ' ms');
  });
}

test('a wait step at pace 0 does not sleep', t => {
  const result = timed(t, { wait: 60000 }, { pace: 0 });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.ms < 15000, 'the turn took ' + result.ms + ' ms');
});

test('a wait step past the turn deadline fails the turn', t => {
  const result = timed(t, { wait: 60000 }, { turnMs: 1000 });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /Unknown playbook step/);
  assert.ok(result.ms < 15000, 'the turn took ' + result.ms + ' ms');
});

test('a wait step marked fixed is scaled by the pace like any other', t => {
  const result = timed(t, { wait: 60000, fixed: true }, { pace: 0 });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.ms < 15000, 'the turn took ' + result.ms + ' ms');
});

const planned = record => {
  record({ type: 'handoff', detail: 'Pack.' });
  record({ type: 'assign-worker', session: 'session-zero' });
  record({ type: 'release-worker', detail: 'Drafted.' });
};
const again = record => {
  planned(record);
  record({ type: 'assign-worker', session: 'session-one' });
};
const entry = (nth, detail) => ({ role: 'planner', phase: 'planning', turn: 'first', ...(nth ? { nth } : {}), steps: [{ record: { type: 'activity', detail } }] });
const details = db => activities(db);

test('a playbook entry with nth matches the nth assignment of its role in its phase', t => {
  const result = turn(t, { wait: 0 }, () => ({ turns: [entry(1, 'first planner'), entry(2, 'second planner')] }), { setup: again });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(details(result.db), ['second planner']);
});

test('a playbook entry with nth 1 matches the first assignment', t => {
  const result = turn(t, { wait: 0 }, () => ({ turns: [entry(2, 'second planner'), entry(1, 'first planner')] }), {
    setup: record => { record({ type: 'handoff', detail: 'Pack.' }); record({ type: 'assign-worker', session: 'session-one' }); },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(details(result.db), ['first planner']);
});

test('assignments of another role or phase do not count towards nth', t => {
  const result = turn(t, { wait: 0 }, () => ({ turns: [entry(2, 'second planner'), entry(1, 'first planner')] }), {
    setup: record => {
      record({ type: 'assign-worker', session: 'session-scout' });
      record({ type: 'release-worker', detail: 'Scouted.' });
      record({ type: 'handoff', detail: 'Pack.' });
      record({ type: 'assign-worker', session: 'session-one' });
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(details(result.db), ['first planner']);
});

test('a turn whose assignment count has no nth entry fails naming the keys', t => {
  const result = turn(t, { wait: 0 }, () => ({ turns: [entry(1, 'first planner')] }), { setup: again });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No playbook entry for/);
  assert.deepEqual(details(result.db), []);
});

test('an entry without nth still matches any assignment', t => {
  const result = turn(t, { wait: 0 }, () => ({ turns: [entry(undefined, 'any planner')] }), { setup: again });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(details(result.db), ['any planner']);
});

const sentBack = record => {
  record({ type: 'handoff', detail: 'Pack.' });
  record({ type: 'assign-worker', session: 'session-zero' });
  record({ type: 'release-worker', detail: 'Drafted.' });
  record({ type: 'plan', comparison: true, detail: ['# Plan', 'A long note breaks between lines.', 'Second line.'].join('\n\n') });
  record({ type: 'plan-feedback', comments: [
    { quote: 'A long note breaks between lines.', comment: 'Also cover a note that is one long table.' },
    { quote: 'Second line.', comment: 'Keep this one.' },
  ], note: 'Overall: tighter.' });
  record({ type: 'assign-worker', session: 'session-one' });
};

test('{{feedback}} fills the comments as quote and comment pairs, then the note', t => {
  const result = turn(t, { record: { type: 'activity', detail: 'Feedback:\n{{feedback}}' } }, undefined, { setup: sentBack });
  assert.equal(result.status, 0, result.stderr);
  const [text] = details(result.db);
  const first = text.indexOf('> A long note breaks between lines.');
  const firstComment = text.indexOf('- Also cover a note that is one long table.');
  const second = text.indexOf('> Second line.');
  const secondComment = text.indexOf('- Keep this one.');
  const note = text.indexOf('Overall: tighter.');
  assert.ok(first >= 0 && first < firstComment && firstComment < second && second < secondComment && secondComment < note, JSON.stringify(text));
  assert.ok(text.startsWith('Feedback:\n'), JSON.stringify(text));
});

test('{{feedback}} on a story the owner has not sent back fills nothing', t => {
  const result = turn(t, { record: { type: 'activity', detail: 'Feedback:[{{feedback}}]' } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(details(result.db), ['Feedback:[]']);
});

test('an exit step ends the turn with its exit code after the steps before it ran', t => {
  const result = turn(t, undefined, home => ({ turns: [{ role: 'planner', phase: 'planning', turn: 'first', steps: [
    { record: { type: 'activity', detail: 'E2E before the exit.' } },
    { exit: 3 },
    { record: { type: 'activity', detail: 'E2E after the exit.' } },
  ] }] }));
  assert.equal(result.status, 3, result.stderr);
  assert.doesNotMatch(result.stderr, /Unknown playbook step/);
  assert.deepEqual(activities(result.db), ['E2E before the exit.']);
});
