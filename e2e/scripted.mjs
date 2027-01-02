import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { openStore, workerPhases } from '../mission-console/store.mjs';
import { readStdin } from '../mission-console/read-stdin.mjs';
import { isAlive } from '../command-center/supervisor.mjs';

const decisions = new Set(['answer', 'approve', 'plan-feedback', 'comparison-choice', 'request-cleanup']);
const [command, ...args] = process.argv.slice(2);
const home = process.env.AI_SDLC_HOME;
process.on('exit', () => appendFileSync(join(home, 'scripted-turns.jsonl'), JSON.stringify({ pid: process.pid, event: 'exited' }) + '\n'));
const actor = process.env.AI_SDLC_ACTOR;
const after = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const resumed = args.includes('--resume') || (args[0] === 'exec' && args[1] === 'resume');
const session = command === 'codex' ? (resumed ? args[2] : randomUUID()) : after(resumed ? '--resume' : '--session-id');

function fail(message) {
  console.error(message);
  process.exit(1);
}

const prompt = await readStdin('prompt', 'Send the prompt on stdin.').catch(error => fail(error.message));
appendFileSync(join(home, 'scripted-calls.jsonl'), JSON.stringify({ argv: [command, ...args], cwd: process.cwd(), session, actor, prompt }) + '\n');
if (after('--model') === 'no-such-model-e2e') fail('The model no-such-model-e2e does not exist or you do not have access to it.');

const id = /story ([A-Za-z0-9-]+)/.exec(prompt)?.[1];
if (!id) fail('The prompt names no story.');
let book;
try {
  book = JSON.parse(readFileSync(join(home, 'playbooks', id + '.json'), 'utf8'));
} catch (error) {
  fail('No playbook for story ' + id + ': ' + error.message);
}
const store = openStore(book.db);
if (command === 'codex' && !resumed && !(book.withholdSession && actor !== 'jarvis')) console.log(JSON.stringify({ type: 'thread.started', thread_id: session }));
const read = () => store.handover(id);
const sleep = ms => new Promise(done => setTimeout(done, ms));

function cli(file, cliArgs, input) {
  return spawnSync(process.execPath, [file, ...cliArgs], { input: input ?? '', encoding: 'utf8', timeout: 300000, windowsHide: true });
}

const why = result => '(' + (result.error?.message ?? result.signal ?? 'exit ' + result.status) + ') ' + (result.stderr + result.stdout).trim();

function send(fields) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const { story } = read();
    const event = { story: id, key: randomUUID(), revision: story.revision, ...(story.worker ? { assignment: story.worker.id } : {}), ...fields };
    const result = cli(book.console, ['record', book.db], JSON.stringify(event));
    if (result.status === 0 || !/Story changed/.test(result.stderr)) return result;
  }
  fail('Recording ' + fields.type + ' kept meeting a changed story.');
}

function record(fields) {
  const result = send(fields);
  if (result.status !== 0) fail('Recording ' + fields.type + ' was refused ' + why(result));
}

function refused(fields, match) {
  if (typeof match !== 'string' || !match) fail('A refused step needs match, a non-empty regular expression string.');
  const result = send(fields);
  if (result.status === 0) fail('Recording ' + fields.type + ' was accepted; the playbook expected a refusal matching ' + match + '.');
  if (!new RegExp(match).test(result.stderr)) fail('Recording ' + fields.type + ' was refused without matching ' + match + ' ' + why(result));
}

function ack(seq) {
  const result = cli(book.console, ['ack', book.db, String(seq)]);
  if (result.status !== 0) fail('Acknowledging event ' + seq + ' failed ' + why(result));
}

function serve(kind, input) {
  const result = cli(book.serve, [kind, id, String(book.port)], input);
  if (result.status !== 0 && !/already has a worker|already in progress|already queued|has no worker to start/.test(result.stderr)) {
    fail('serve.mjs ' + kind + ' ' + id + ' failed ' + why(result));
  }
}

function turnsRunning() {
  const turnsFile = join(home, 'scripted-turns.jsonl');
  const latest = new Map();
  if (existsSync(turnsFile)) {
    for (const line of readFileSync(turnsFile, 'utf8').split(/\r?\n/).filter(Boolean)) {
      const { pid, event } = JSON.parse(line);
      latest.set(pid, event);
    }
  }
  const started = store.history(id).filter(event => event.type === 'turn-started').map(event => event.worker.turn.pid);
  return started.some(pid => pid !== process.pid && latest.get(pid) === 'spawned' && isAlive(pid));
}

async function coordinate() {
  const deadline = Date.now() + book.turnMs;
  while (turnsRunning()) {
    if (Date.now() > deadline) fail('A worker turn on story ' + id + ' was still running after ' + book.turnMs / 1000 + ' s.');
    await sleep(250);
  }
  const wake = store.history(id).filter(event => event.type === 'jarvis-woken').length;
  const planned = book.jarvis?.find(entry => entry.wake === wake);
  if (planned) {
    for (const step of planned.steps) await perform(step, deadline);
    return;
  }
  const { story, pending } = read();
  if (!story.worker && workerPhases.has(story.phase) && story.questions.every(question => question.answer || question.withdrawn)) {
    if (story.phase === 'publishing') for (const event of pending) if (event.type === 'comparison-choice') ack(event.seq);
    serve('start', book.next);
    if (story.pendingDecision) serve('deliver');
  }
  for (const event of pending) if (!decisions.has(event.type) && event.seq <= (story.jarvis?.handled ?? 0)) ack(event.seq);
}

const saved = {};

function feedbackText(story) {
  const { comments = [], note } = story.feedback ?? {};
  return [...comments.map(item => '> ' + item.quote + '\n- ' + item.comment), note].filter(Boolean).join('\n\n');
}

function fill(value) {
  if (typeof value === 'string') {
    const { story } = read();
    return value.replace(/\{\{answer:([^}]+)\}\}/g, (_, question) => story.questions.find(item => item.id === question)?.answer ?? '')
      .replace(/\{\{feedback\}\}/g, () => feedbackText(story))
      .replace(/\{\{([^}:]+)\}\}/g, (_, name) => saved[name] ?? '');
  }
  if (Array.isArray(value)) return value.map(fill);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item)]));
  return value;
}

const strays = {
  record: () => ({ args: [book.console, 'record', book.db], hint: /Send the event as JSON on stdin/ }),
  start: () => ({ args: [book.serve, 'start', id, String(book.port)], hint: /Send the kickoff prompt on stdin/ }),
};

function stray(kind, deadline) {
  const { args: program, hint } = strays[kind]();
  return new Promise(done => {
    const child = spawn(process.execPath, program, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    const timer = setTimeout(() => {
      child.kill();
      fail('A ' + kind + ' with no input was still running after ' + book.turnMs / 1000 + ' s and was killed (pid ' + child.pid + ').');
    }, Math.max(deadline - Date.now(), 0));
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 1 || !hint.test(stderr)) fail('A ' + kind + ' with no input exited ' + code + ' with ' + JSON.stringify(stderr.trim()) + '.');
      record({ type: 'activity', detail: 'E2E stray ' + kind + ' refused with the input hint' });
      done();
    });
  });
}

function swapped() {
  if (existsSync(id)) fail('A file named ' + id + ' was in the worktree before the swapped handover.');
  const result = cli(book.console, ['handover', id, book.db]);
  const created = existsSync(id);
  if (result.status !== 1 || created || !result.stderr.includes('handover <db> <story>')) {
    fail('A swapped handover ' + (created ? 'created a file named ' + id : 'created no file') + ' and was not refused with the argument order ' + why(result));
  }
  record({ type: 'activity', detail: 'E2E swapped handover refused with the argument order' });
}

async function perform(step, deadline) {
  if (step.wait !== undefined) {
    const ms = step.wait * (book.pace ?? 1);
    const left = deadline - Date.now();
    await sleep(Math.max(0, Math.min(ms, left)));
    if (ms > left) fail('A wait of ' + ms + ' ms on story ' + id + ' ran past the turn deadline.');
    return;
  }
  if (Object.hasOwn(strays, step.stray)) return stray(step.stray, deadline);
  if (step.stray === 'handover') return swapped();
  if (step.record) return record(fill(step.record));
  if (Number.isInteger(step.exit)) process.exit(step.exit);
  if (step.signal) {
    appendFileSync(join(home, 'scripted-turns.jsonl'), JSON.stringify({ pid: process.pid, event: 'exited' }) + '\n');
    process.kill(process.pid, step.signal);
    return sleep(deadline - Date.now());
  }
  if (step.refused) return refused(fill(step.refused), step.match);
  if (step.ack) {
    for (const event of read().pending) if (step.ack.includes(event.type)) ack(event.seq);
    return;
  }
  if (step.write) {
    const file = resolve(step.write);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, fill(step.text));
    return;
  }
  if (step.run) {
    const [program, ...rest] = fill(step.run);
    const result = spawnSync(program === 'node' ? process.execPath : program, rest, { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) fail(step.run.join(' ') + ' failed ' + why(result));
    if (step.save) saved[step.save] = result.stdout.trim();
    return;
  }
  fail('Unknown playbook step: ' + JSON.stringify(step));
}

async function work() {
  const deadline = Date.now() + book.turnMs;
  let story;
  const mine = found => found.worker && (found.worker.session === session || (found.worker.session === undefined && found.worker.turn?.pid === process.pid));
  while (!mine(story = read().story)) {
    if (book.readsOnce) fail('Story ' + id + ' had no assignment for session ' + session + ' when the worker first read it.');
    if (Date.now() > deadline) fail('Session ' + session + ' was never assigned to story ' + id + '.');
    await sleep(250);
  }
  const assigned = store.history(id).filter(event => event.type === 'assign-worker').sort((a, b) => a.seq - b.seq);
  const keys = { role: story.worker.role, phase: story.phase, turn: resumed ? 'resumed' : 'first',
    worker: assigned.findIndex(event => event.worker?.id === story.worker.id) + 1 };
  const nth = assigned.filter(event => event.phase === keys.phase && event.worker?.role === keys.role)
    .findIndex(event => event.worker.id === story.worker.id) + 1;
  const entry = book.turns.find(turn => turn.role === keys.role && turn.phase === keys.phase && turn.turn === keys.turn &&
    (turn.worker === undefined || turn.worker === keys.worker) && (turn.nth === undefined || turn.nth === nth));
  if (!entry) fail('No playbook entry for ' + JSON.stringify(keys) + ' on story ' + id + '.');
  for (const step of entry.steps) await perform(step, deadline);
}

try {
  if (book.withholdSession && command === 'codex' && !resumed && actor !== 'jarvis') {
    await sleep(book.turnMs);
    fail('A worker that never reported a session id was left running for ' + book.turnMs / 1000 + ' s.');
  }
  if (actor === 'jarvis') await coordinate();
  else await work();
} finally {
  store.close();
}
