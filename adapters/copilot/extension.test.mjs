import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { install } from '../../install.mjs';

const shipped = fileURLToPath(new URL('./extension.mjs', import.meta.url));
const actionNames = ['ack', 'attachments', 'create_story', 'get_snapshot', 'handover', 'pending', 'record_event'];

const stub = `
export class CanvasError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export const createCanvas = canvas => canvas;
export const chat = {
  options: undefined, prompts: [], queued: [], delivered: [], failing: false, turn: false, autoIdle: true, sent: () => {}, handlers: {},
  emit: type => {
    if (type === 'assistant.turn_start') chat.turn = true;
    if (type === 'session.idle') chat.turn = false;
    for (const handler of chat.handlers[type] ?? []) handler({ type, data: {} });
  },
  endTurn: () => {
    chat.emit('session.idle');
    chat.delivered.push(...chat.queued.splice(0));
  },
};
export async function joinSession(options) {
  chat.options = options;
  if (process.env.STUB_NO_SESSION) return undefined;
  return {
    ...(process.env.STUB_MODELS ? { rpc: { model: { list: async () => JSON.parse(process.env.STUB_MODELS) } } } : {}),
    ...(process.env.STUB_NO_ON ? {} : { on(type, handler) {
      (chat.handlers[type] ??= []).push(handler);
      return () => { chat.handlers[type] = chat.handlers[type].filter(each => each !== handler); };
    } }),
    async send({ prompt }) {
      chat.prompts.push(prompt);
      chat.sent();
      if (chat.failing) throw new Error('the chat refused the message');
      if (chat.turn) {
        chat.queued.push(prompt);
        return;
      }
      chat.delivered.push(prompt);
      chat.emit('assistant.turn_start');
      if (chat.autoIdle) setImmediate(() => chat.emit('session.idle'));
    },
  };
}
`;

const hooks = `
let stubUrl;
export function initialize(url) { stubUrl = url; }
export function resolve(specifier, context, next) {
  if (specifier === '@github/copilot-sdk/extension') return { url: stubUrl, shortCircuit: true };
  return next(specifier, context);
}
`;

async function driver(scenario, { stubUrl, hooksUrl, extensionUrl, seedUrl }) {
  const { register } = await import('node:module');
  register(hooksUrl, { data: stubUrl });
  const { chat, CanvasError } = await import(stubUrl);
  await import(extensionUrl);
  const canvases = chat.options.canvases;
  const canvas = canvases[0];
  const instances = new Set();
  const { seedScout } = await import(seedUrl);
  const call = async (name, input) => {
    const result = await canvas.actions.find(action => action.name === name).handler({ input });
    if (name === 'create_story') seedScout(process.env.AI_SDLC_CONSOLE_DB, input.story);
    return result;
  };
  const open = async instanceId => {
    instances.add(instanceId);
    return canvas.open({ instanceId });
  };
  const close = async instanceId => {
    instances.delete(instanceId);
    await canvas.onClose({ instanceId });
  };
  const post = async (url, route, body) => {
    const response = await fetch(new URL(route, url), {
      method: 'POST',
      headers: { Origin: new URL(url).origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const ask = async ({ worker } = {}) => {
    await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
    const question = await call('record_event', {
      story: 'STORY-1', type: 'question', question: 'q1', prompt: 'Which way?', options: ['Left', 'Right'], recommended: 0,
    });
    if (worker) await call('record_event', { story: 'STORY-1', type: 'assign-worker', session: worker });
    return question;
  };
  const answer = { story: 'STORY-1', type: 'answer', question: 'q1', answer: 0 };
  let output;
  try {
    output = { result: await scenario({ canvases, canvas, chat, CanvasError, call, open, close, post, ask, answer }) };
  } catch (error) {
    output = { error: error.stack ?? String(error) };
  } finally {
    for (const instanceId of [...instances]) await close(instanceId).catch(() => {});
  }
  process.stdout.write(JSON.stringify(output));
  setTimeout(() => process.exit(0), 5000).unref();
}

async function run(t, scenario, { installed = false, env = {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'copilot-extension-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  let extension = shipped;
  if (installed) {
    const home = join(root, 'home');
    const skillsDir = join(root, 'skills');
    mkdirSync(home);
    mkdirSync(skillsDir);
    install({ home, skillsDir, only: ['copilot'] });
    const target = join(home, '.copilot', 'extensions', 'ai-sdlc-console');
    extension = join(target, 'extension.mjs');
    assert.ok(existsSync(extension), 'install did not copy extension.mjs');
    assert.ok(existsSync(join(target, 'command-center', 'console-service.mjs')), 'install did not copy the console service');
  }
  writeFileSync(join(root, 'stub.mjs'), stub);
  writeFileSync(join(root, 'hooks.mjs'), hooks);
  const urls = {
    stubUrl: pathToFileURL(join(root, 'stub.mjs')).href,
    hooksUrl: pathToFileURL(join(root, 'hooks.mjs')).href,
    extensionUrl: pathToFileURL(extension).href,
    seedUrl: new URL('../../e2e/scout-story.mjs', import.meta.url).href,
  };
  writeFileSync(join(root, 'driver.mjs'), `${driver}\nawait driver(${scenario}, ${JSON.stringify(urls)});\n`);
  const childEnv = { ...process.env, AI_SDLC_CONSOLE_DB: join(root, 'console', 'missions.sqlite'), AI_SDLC_HOME: join(root, 'ai-sdlc'), ...env };
  const { error, stdout, stderr } = await new Promise(done => {
    execFile(process.execPath, [join(root, 'driver.mjs')], { env: childEnv, timeout: 30000 },
      (error, stdout, stderr) => done({ error, stdout, stderr }));
  });
  assert.ok(!error && stdout, `the extension did not run:\n${stderr || error?.message}`);
  const output = JSON.parse(stdout);
  assert.equal(output.error, undefined, output.error);
  return output.result;
}

const registration = ({ canvases, canvas }) => ({
  ids: canvases.map(each => each.id),
  actions: canvas.actions.map(action => [action.name, typeof action.handler]).sort(),
  open: typeof canvas.open,
  onClose: typeof canvas.onClose,
});

function assertRegistered(registered) {
  assert.deepEqual(registered, {
    ids: ['ai-sdlc-console'],
    actions: actionNames.map(name => [name, 'function']),
    open: 'function',
    onClose: 'function',
  });
}

test('the extension in the repository layout registers its canvas, actions and lifecycle', async t => {
  assertRegistered(await run(t, registration));
});

test('the installed extension loads its own console service and registers', async t => {
  assertRegistered(await run(t, registration, { installed: true }));
});

test('every canvas action reaches the console service', async t => {
  const result = await run(t, async ({ call, ask }) => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const question = await ask();
    const folder = join(dirname(process.env.AI_SDLC_CONSOLE_DB), 'attachments', 'STORY-1');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'shot.png'), 'png');
    const snapshot = await call('get_snapshot', {});
    const pending = await call('pending', {});
    const handover = await call('handover', { story: 'STORY-1' });
    const attachments = await call('attachments', { story: 'STORY-1' });
    const ack = await call('ack', { seq: question.seq });
    const after = await call('pending', {});
    return { seq: question.seq, snapshot, pending, handover, attachments, ack, after };
  });
  assert.deepEqual(result.snapshot.map(story => [story.id, story.questions.map(question => question.id)]), [['STORY-1', ['q1']]]);
  assert.ok(result.pending.some(record => record.seq === result.seq && record.type === 'question'));
  assert.equal(result.handover.story.id, 'STORY-1');
  assert.deepEqual(result.attachments.map(attachment => attachment.name), ['shot.png']);
  assert.deepEqual(result.ack, { acknowledged: true });
  assert.ok(!result.after.some(record => record.seq === result.seq));
});

test('a refused action throws a CanvasError that says why', async t => {
  const result = await run(t, async ({ call, ask, CanvasError }) => {
    await ask();
    const refusal = async input => {
      try {
        await call('record_event', input);
        return 'accepted';
      } catch (error) {
        return { canvasError: error instanceof CanvasError, code: error.code };
      }
    };
    return {
      stale: await refusal({ story: 'STORY-1', type: 'activity', revision: 0, detail: 'late' }),
      unknown: await refusal({ story: 'STORY-9', type: 'activity', detail: 'nobody' }),
    };
  });
  assert.deepEqual(result, {
    stale: { canvasError: true, code: 'story_changed' },
    unknown: { canvasError: true, code: 'input_invalid' },
  });
});

test('open serves the Command Center once and the last onClose stops it', async t => {
  const result = await run(t, async ({ open, close }) => {
    const { connect } = await import('node:net');
    const status = async url => {
      const response = await fetch(url);
      await response.text();
      return response.status;
    };
    const first = await open('one');
    const second = await open('two');
    const served = await status(first.url);
    await close('one');
    const stillServed = await status(first.url);
    await close('two');
    const attempt = () => new Promise(done => {
      const socket = connect(Number(new URL(first.url).port), '127.0.0.1');
      socket.on('connect', () => { socket.destroy(); done('connected'); });
      socket.on('error', error => done(error.code));
    });
    let after = await attempt();
    for (let tries = 0; after !== 'ECONNREFUSED' && tries < 20; tries++) {
      await new Promise(done => setTimeout(done, 100));
      after = await attempt();
    }
    return { first: first.url, second: second.url, served, stillServed, after };
  });
  assert.equal(result.second, result.first);
  assert.equal(result.served, 200);
  assert.equal(result.stillServed, 200);
  assert.equal(result.after, 'ECONNREFUSED');
});

async function wake({ chat, open, post, ask, answer }) {
  await ask({ worker: process.env.STUB_WORKER });
  const { url } = await open('one');
  const sent = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('the chat was never woken')), 15000);
    chat.sent = () => { clearTimeout(timer); done(); };
  });
  const decision = await post(url, '/api/decision', answer);
  await sent;
  await new Promise(done => setTimeout(done, 300));
  return { decision, prompts: chat.prompts };
}

function assertWoken({ decision, prompts }) {
  assert.equal(decision.status, 200);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].startsWith('[Mission Console event]'), prompts[0]);
  assert.ok(prompts[0].includes(`story STORY-1 (event seq ${decision.body.seq})`), prompts[0]);
}

function assertForwardText(prompt, worker) {
  assert.ok(prompt.includes("Read the story's handover now"), prompt);
  assert.ok(prompt.includes('If no worker is assigned'), prompt);
  assert.ok(!prompt.includes('No worker session is assigned'), prompt);
  if (worker) assert.ok(!prompt.includes(worker), prompt);
}

test('an owner decision wakes the chat and tells it to read the handover, not to forward to the worker named at send time', async t => {
  const result = await run(t, wake, { env: { STUB_WORKER: 'worker-session-42' } });
  assertWoken(result);
  assertForwardText(result.prompts[0], 'worker-session-42');
});

test('an owner decision with no worker wakes the chat with the same text and does not say none is assigned', async t => {
  const result = await run(t, wake);
  assertWoken(result);
  assertForwardText(result.prompts[0]);
});

async function deliverTwice({ chat, call, open, post, ask, answer }) {
  await ask({ worker: 'worker-session-42' });
  const { seq } = await call('record_event', answer);
  const { url } = await open('one');
  chat.failing = Boolean(process.env.STUB_FIRST_SEND_FAILS);
  const first = await post(url, '/api/deliver', { story: 'STORY-1' });
  const stillPending = (await call('pending', {})).some(record => record.seq === seq);
  chat.failing = false;
  const second = await post(url, '/api/deliver', { story: 'STORY-1' });
  return { seq, first, stillPending, second, sends: chat.prompts.length };
}

const reply = (seq, told) => ({ status: 200, body: { story: 'STORY-1', seqs: [seq], told } });

test('deliver reports coordinator once the chat has been sent the decision', async t => {
  const { seq, first } = await run(t, deliverTwice);
  assert.deepEqual(first, reply(seq, 'coordinator'));
});

test('deliver reports nobody when the send fails, and hands the decision again next time', async t => {
  const result = await run(t, deliverTwice, { env: { STUB_FIRST_SEND_FAILS: '1' } });
  assert.deepEqual(result.first, reply(result.seq, 'nobody'));
  assert.equal(result.stillPending, true);
  assert.deepEqual(result.second, reply(result.seq, 'coordinator'));
  assert.equal(result.sends, 2);
});

test('deliver reports nobody when there is no chat session', async t => {
  const { seq, first, stillPending } = await run(t, deliverTwice, { env: { STUB_NO_SESSION: '1' } });
  assert.deepEqual(first, reply(seq, 'nobody'));
  assert.equal(stillPending, true);
});

async function wakeBatched({ chat, open, post, ask, answer }) {
  await ask({ worker: 'worker-session-42' });
  const { url } = await open('one');
  const sent = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('the chat was never woken')), 15000);
    chat.sent = () => { clearTimeout(timer); done(); };
  });
  const first = await post(url, '/api/decision', answer);
  const second = await post(url, '/api/decision', { story: 'STORY-1', type: 'request-cleanup', revision: first.body.revision, key: 'cleanup-1' });
  await sent;
  await new Promise(done => setTimeout(done, 300));
  return { first, second, prompts: chat.prompts };
}

test('a batched wake lists every decision type and event seq', async t => {
  const { first, second, prompts } = await run(t, wakeBatched);
  assert.equal(first.status, 200, first.body.error);
  assert.equal(second.status, 200, second.body.error);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(`the owner recorded answer, request-cleanup on story STORY-1 (event seq ${first.body.seq}, ${second.body.seq}).`), prompts[0]);
});

async function watched({ chat, call, open, close, ask }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await pause(400);
  const beforeOpen = chat.prompts.length;
  await open('one');
  chat.emit('session.idle');
  for (let tries = 0; !chat.prompts.length && tries < 100; tries++) await pause(50);
  const prompts = [...chat.prompts];
  const story = (await call('get_snapshot', {}))[0];
  await close('one');
  await call('record_event', { story: 'STORY-1', type: 'assign-worker', session: 'worker-session-42' });
  const worker = (await call('get_snapshot', {}))[0].worker.id;
  await call('record_event', { story: 'STORY-1', type: 'release-worker', assignment: worker, detail: 'Stopped.' });
  await pause(600);
  return { beforeOpen, prompts, afterClose: chat.prompts.length, waiting: story.waitingOnJarvis };
}

const fast = { AI_SDLC_QUIET_SECONDS: '0', AI_SDLC_POLL_SECONDS: '0.05' };

test('an open canvas wakes the chat about a story nobody is working on, and a closed one stops', async t => {
  const result = await run(t, watched, { env: fast });
  assert.equal(result.beforeOpen, 0);
  assert.equal(result.prompts.length, 1);
  assert.ok(result.prompts[0].startsWith('[Mission Console event] Story STORY-1 is in scout with no worker assigned'), result.prompts[0]);
  assert.ok(result.prompts[0].endsWith(' Do not do the phase work yourself.'), result.prompts[0]);
  assert.equal(result.afterClose, 1);
});

async function observing({ call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const write = (type, extra = {}) => call('record_event', { story: 'STORY-1', type, ...extra });
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await write('handoff', { detail: 'Context pack ready.' });
  await write('plan', { comparison: false, detail: 'Export selected rows.' });
  await write('approve');
  await write('handoff', { detail: 'Red verified.', command: 'node --test' });
  await write('handoff', { detail: 'Green.', command: 'node --test' });
  await write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  await write('handoff', { detail: 'Gates pass.', command: 'node --test' });
  await write('handoff', { detail: 'Mutation pass.', command: 'npx stryker run' });
  await write('handoff', { detail: 'Review clean.' });
  await write('pr-opened', { url: 'https://github.com/acme/widgets/pull/1' });
  const { url } = await open('one');
  let meta = {};
  for (let tries = 0; !meta.codeNotice && tries < 100; tries++) {
    await pause(100);
    meta = await (await fetch(new URL('/api/meta', url))).json();
  }
  return meta.codeNotice;
}

test('an open canvas runs Hawkeye, and a read that fails shows as a console notice', async t => {
  const nowhere = mkdtempSync(join(tmpdir(), 'copilot-no-gh-'));
  t.after(() => rm(nowhere, { recursive: true, force: true }));
  const env = { AI_SDLC_WATCH_SECONDS: '0.1', AI_SDLC_QUIET_SECONDS: '600' };
  for (const name of Object.keys(process.env)) if (name.toUpperCase() === 'PATH') env[name] = nowhere;
  const notice = await run(t, observing, { env });
  assert.match(notice ?? '', /^Hawkeye could not observe STORY-1\. Check GitHub CLI access to github\.com/);
});

test('a canvas opened with the watcher turned off never reads a pull request', async t => {
  const nowhere = mkdtempSync(join(tmpdir(), 'copilot-no-gh-'));
  t.after(() => rm(nowhere, { recursive: true, force: true }));
  const env = { AI_SDLC_WATCH_SECONDS: '0', AI_SDLC_QUIET_SECONDS: '600' };
  for (const name of Object.keys(process.env)) if (name.toUpperCase() === 'PATH') env[name] = nowhere;
  const notice = await run(t, `async rig => { const { observing } = { observing: ${observing} }; return (await Promise.race([observing(rig), new Promise(done => setTimeout(() => done(null), 1500))])) ?? null; }`, { env });
  assert.equal(notice, null);
});

const savedModels = async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  try {
    return JSON.parse(readFileSync(join(process.env.AI_SDLC_HOME, 'copilot-models.json'), 'utf8'));
  } catch {
    return null;
  }
};

test('the extension saves the models the app offers, for the setup Models question', async t => {
  const listed = { models: [{ id: 'model-alpha' }, 'model-beta', { name: 'no id' }] };
  assert.deepEqual(await run(t, savedModels, { env: { STUB_MODELS: JSON.stringify(listed) } }), { models: ['model-alpha', 'model-beta'] });
  assert.deepEqual(await run(t, savedModels, { env: { STUB_MODELS: JSON.stringify(['model-gamma']) } }), { models: ['model-gamma'] });
});

test('the extension saves no model list when the app offers none', async t => {
  assert.equal(await run(t, savedModels), null);
  assert.equal(await run(t, savedModels, { env: { STUB_MODELS: '[]' } }), null);
  assert.equal(await run(t, savedModels, { env: { STUB_MODELS: '{}' } }), null);
});

const idleSettings = { AI_SDLC_QUIET_SECONDS: '0', AI_SDLC_POLL_SECONDS: '0.05', AI_SDLC_WATCH_SECONDS: '0' };

async function heldWhileBusy({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const until = async (check, ms) => {
    for (let waited = 0; !check() && waited < ms; waited += 50) await pause(50);
  };
  chat.emit('assistant.turn_start');
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  await pause(800);
  const whileBusy = chat.prompts.length;
  chat.emit('session.idle');
  await until(() => chat.prompts.length > 0, 5000);
  await pause(600);
  const afterIdle = chat.prompts.length;
  chat.emit('session.idle');
  await pause(600);
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  let file = null;
  try {
    file = JSON.parse(readFileSync(join(process.env.AI_SDLC_HOME, 'in-app-wakes.json'), 'utf8'));
  } catch {}
  return { whileBusy, afterIdle, afterSecondIdle: chat.prompts.length, prompt: chat.prompts[0], file: file && Object.keys(file) };
}

test('a busy chat is sent nothing, the idle that ends the turn sends the wake once, and it is recorded in the AI SDLC home', async t => {
  const result = await run(t, heldWhileBusy, { env: idleSettings });
  assert.equal(result.whileBusy, 0);
  assert.equal(result.afterIdle, 1);
  assert.ok(result.prompt.startsWith('[Mission Console event] Story STORY-1 is in scout with no worker assigned'), result.prompt);
  assert.equal(result.afterSecondIdle, 1);
  assert.deepEqual(result.file, ['STORY-1']);
});

async function staffedWhileBusy({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  chat.emit('assistant.turn_start');
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  await pause(500);
  await call('record_event', { story: 'STORY-1', type: 'assign-worker', session: 'worker-session-42' });
  chat.emit('session.idle');
  await pause(800);
  return chat.prompts;
}

test('a story that is staffed while the chat is busy gets no no-worker wake when the chat goes idle', async t => {
  assert.deepEqual(await run(t, staffedWhileBusy, { env: idleSettings }), []);
});

async function pastBound({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  chat.emit('assistant.turn_start');
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  const { url } = await open('one');
  await pause(2000);
  chat.emit('assistant.turn_start');
  const second = Date.now();
  const cards = async () => (await call('get_snapshot', {}))[0].questions.filter(question => question.id.startsWith('action-jarvis-'));
  const notice = async () => (await (await fetch(new URL('/api/meta', url))).json()).codeNotice;
  while (Date.now() - second < 2600) await pause(50);
  const early = Date.now() - second < 2900 ? { cards: (await cards()).length, notice: (await notice()) ?? null, sent: chat.prompts.length } : null;
  for (let waited = 0; !(await cards()).length && waited < 8000; waited += 50) await pause(50);
  const cardAfterSecond = Date.now() - second;
  await pause(500);
  const raised = await cards();
  const noticeBefore = await notice();
  await call('record_event', { story: 'STORY-1', type: 'assign-worker', session: 'worker-session-42' });
  chat.endTurn();
  await pause(800);
  return { early, cardAfterSecond, raised, noticeBefore, noticeAfter: await notice(), sent: chat.prompts.length, queued: chat.queued.length, delivered: chat.delivered };
}

test('past the stall bound the chat is sent nothing: the owner gets one Done or Hold card and a notice, and the story staffed before the idle gets no stale wake', async t => {
  const result = await run(t, pastBound, { env: { ...idleSettings, AI_SDLC_STALL_MINUTES: '0.05' } });
  assert.notEqual(result.early, null, 'the machine was too slow to check inside the second turn');
  assert.deepEqual(result.early, { cards: 0, notice: null, sent: 0 }, 'a later turn start did not restart the stall clock');
  assert.ok(result.cardAfterSecond >= 2800, 'the card came ' + result.cardAfterSecond + ' ms after the second turn start');
  assert.equal(result.queued, 0, 'a wake was sent to the busy chat');
  assert.equal(result.sent, 0);
  assert.equal(result.raised.length, 1);
  assert.deepEqual(result.raised[0].options, ['Done - Jarvis can run again', 'Hold - not now']);
  assert.match(result.raised[0].prompt, /^Action for you: nobody is working on STORY-1 in scout, and the Jarvis chat has been busy for \d+ minutes with no idle, so it has not been told\. Start a worker or tell Jarvis what to do, then choose Done\.$/);
  assert.match(result.noticeBefore, /The Jarvis chat has been busy for \d+ minutes with no idle, so it has not been told about STORY-1\./);
  assert.deepEqual(result.delivered, []);
  assert.doesNotMatch(result.noticeAfter ?? '', /busy for/);
});

async function loadedMidTurn({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  chat.turn = true;
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  await pause(800);
  const whileBusy = { sent: chat.prompts.length, queued: chat.queued.length };
  chat.endTurn();
  for (let waited = 0; !chat.prompts.length && waited < 5000; waited += 50) await pause(50);
  await pause(500);
  return { whileBusy, afterIdle: chat.prompts.length, queued: chat.queued.length, delivered: chat.delivered };
}

test('a turn already running when the extension loads holds the wake, and the first idle sends it once', async t => {
  const result = await run(t, loadedMidTurn, { env: idleSettings });
  assert.deepEqual(result.whileBusy, { sent: 0, queued: 0 });
  assert.equal(result.afterIdle, 1);
  assert.equal(result.queued, 0);
  assert.equal(result.delivered.length, 1);
  assert.match(result.delivered[0], /^\[Mission Console event\] Story STORY-1 is in scout with no worker assigned/);
});

async function twoStories({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const until = async count => {
    for (let waited = 0; chat.prompts.length < count && waited < 5000; waited += 50) await pause(50);
    await pause(500);
    return chat.prompts.length;
  };
  chat.autoIdle = false;
  chat.emit('assistant.turn_start');
  for (const story of ['STORY-1', 'STORY-2']) {
    await call('create_story', { story, title: 'A story', detail: 'A brief', branch: 'story/' + story, worktree: story, harness: 'GitHub Copilot app' });
  }
  await open('one');
  await pause(300);
  const whileBusy = chat.prompts.length;
  chat.endTurn();
  const afterFirst = await until(1);
  chat.endTurn();
  const afterSecond = await until(2);
  chat.endTurn();
  await pause(500);
  return { whileBusy, afterFirst, afterSecond, afterThird: chat.prompts.length, queued: chat.queued.length,
    stories: chat.prompts.map(prompt => /Story (STORY-\d)/.exec(prompt)?.[1]).sort() };
}

test('one idle sends one wake: the second unstaffed story goes at the next idle, because the first message starts a turn', async t => {
  const result = await run(t, twoStories, { env: idleSettings });
  assert.equal(result.whileBusy, 0);
  assert.equal(result.afterFirst, 1);
  assert.equal(result.afterSecond, 2);
  assert.equal(result.afterThird, 2);
  assert.equal(result.queued, 0);
  assert.deepEqual(result.stories, ['STORY-1', 'STORY-2']);
});

async function decideWhileBusy({ chat, open, post, ask, answer }) {
  chat.emit('assistant.turn_start');
  await ask({ worker: 'worker-session-42' });
  const { url } = await open('one');
  const sent = new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('the chat was never told')), 15000);
    chat.sent = () => { clearTimeout(timer); done(); };
  });
  const decision = await post(url, '/api/decision', answer);
  await sent;
  return { status: decision.status, prompts: chat.prompts };
}

test('an owner decision is sent to the chat even while it is busy', async t => {
  const { status, prompts } = await run(t, decideWhileBusy, { env: { AI_SDLC_QUIET_SECONDS: '600' } });
  assert.equal(status, 200);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /the owner recorded answer on story STORY-1/);
});

async function wakeOnce({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  if ((await call('get_snapshot', {})).length === 0) {
    await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  }
  await open('one');
  chat.emit('session.idle');
  await pause(1500);
  return chat.prompts.length;
}

test('a restarted extension does not send the wake the first one already sent for the same story revision', async t => {
  const shared = mkdtempSync(join(tmpdir(), 'copilot-restart-'));
  t.after(() => rm(shared, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const env = { ...idleSettings, AI_SDLC_CONSOLE_DB: join(shared, 'missions.sqlite'), AI_SDLC_HOME: join(shared, 'home') };
  assert.equal(await run(t, wakeOnce, { env }), 1);
  assert.equal(await run(t, wakeOnce, { env }), 0);
});

test('an extension whose session has no event hooks still starts and registers', async t => {
  const registered = await run(t, registration, { env: { STUB_NO_ON: '1' } });
  assertRegistered(registered);
});

async function idleDelivers({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  chat.emit('assistant.turn_start');
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  await pause(300);
  const whileBusy = chat.prompts.length;
  chat.emit('session.idle');
  await pause(500);
  return { whileBusy, afterIdle: chat.prompts.length };
}

test('the idle that ends a turn delivers a held wake without waiting for the next poll', async t => {
  const env = { AI_SDLC_QUIET_SECONDS: '0', AI_SDLC_POLL_SECONDS: '1000', AI_SDLC_WATCH_SECONDS: '0' };
  assert.deepEqual(await run(t, idleDelivers, { env }), { whileBusy: 0, afterIdle: 1 });
});

async function firstCheck({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  await pause(600);
  const beforeIdle = chat.prompts.length;
  chat.emit('session.idle');
  for (let waited = 0; !chat.prompts.length && waited < 5000; waited += 50) await pause(50);
  await pause(300);
  return { beforeIdle, afterIdle: chat.prompts.length, queued: chat.queued.length };
}

test('a chat that is idle at load is woken at its first idle and not before, because a turn running at load cannot be seen', async t => {
  const env = { AI_SDLC_QUIET_SECONDS: '0', AI_SDLC_POLL_SECONDS: '0.05', AI_SDLC_WATCH_SECONDS: '0', AI_SDLC_STALL_MINUTES: '100000000' };
  assert.deepEqual(await run(t, firstCheck, { env }), { beforeIdle: 0, afterIdle: 1, queued: 0 });
});

async function homeFile({ chat, call, open }) {
  const { readdirSync } = await import('node:fs');
  const pause = ms => new Promise(done => setTimeout(done, ms));
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  chat.emit('session.idle');
  await pause(600);
  return readdirSync(process.env.AI_SDLC_HOME).sort();
}

test('the sent wake is recorded in a file named in-app-wakes.json in the AI SDLC home', async t => {
  assert.deepEqual(await run(t, homeFile, { env: idleSettings }), ['in-app-wakes.json']);
});

async function userHomeFile({ chat, call, open }) {
  const { readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const pause = ms => new Promise(done => setTimeout(done, ms));
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  chat.emit('session.idle');
  await pause(600);
  return readdirSync(join(process.env.HOME, '.ai-sdlc')).sort();
}

test('with no AI_SDLC_HOME the wake is recorded under .ai-sdlc in the user home', async t => {
  const userHome = mkdtempSync(join(tmpdir(), 'copilot-user-home-'));
  t.after(() => rm(userHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const env = { ...idleSettings, AI_SDLC_HOME: undefined, HOME: userHome, USERPROFILE: userHome };
  assert.deepEqual(await run(t, userHomeFile, { env }), ['in-app-wakes.json']);
});

async function idleWithoutCanvas({ chat, call }) {
  const { existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const pause = ms => new Promise(done => setTimeout(done, ms));
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  chat.emit('assistant.turn_start');
  chat.emit('session.idle');
  await pause(600);
  return { prompts: chat.prompts, recorded: existsSync(join(process.env.AI_SDLC_HOME, 'in-app-wakes.json')) };
}

test('a chat that goes idle before the canvas is opened is sent nothing and records nothing', async t => {
  assert.deepEqual(await run(t, idleWithoutCanvas, { env: idleSettings }), { prompts: [], recorded: false });
});

async function idleAfterClose({ chat, call, open, close }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  chat.emit('assistant.turn_start');
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  await close('one');
  chat.emit('session.idle');
  await pause(600);
  return chat.prompts;
}

test('a chat that goes idle after the canvas is closed is sent nothing', async t => {
  assert.deepEqual(await run(t, idleAfterClose, { env: idleSettings }), []);
});

test('an approval refused by chat is retried after reconnect and successful delivery cannot launch twice', async t => {
  const result = await run(t, async ({ chat, call, open, close, post }) => {
    const story = 'STORY-1';
    await call('create_story', { story, title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
    await call('record_event', { story, type: 'handoff', detail: 'Context pack ready.' });
    await call('record_event', { story, type: 'plan', comparison: false, detail: 'Export selected rows.' });
    for (const event of await call('pending', {})) await call('ack', { seq: event.seq });
    const { url } = await open('one');
    const [{ revision, planSeq }] = await call('get_snapshot', {});
    chat.failing = true;
    const pause = ms => new Promise(done => setTimeout(done, ms));
    const sent = async count => {
      for (let tries = 0; tries < 200 && chat.prompts.length < count; tries++) await pause(50);
      if (chat.prompts.length < count) throw new Error('The expected approval delivery never arrived.');
    };
    const decision = await post(url, '/api/decision', { story, type: 'approve', revision, planSeq });
    await sent(1);
    const notice = (await (await fetch(new URL('/api/meta', url))).json()).codeNotice;
    await close('one');
    chat.failing = false;
    await open('two');
    await sent(2);
    await close('two');
    const third = await open('three');
    await post(third.url, '/api/deliver', { story });
    chat.emit('session.idle');
    await pause(300);
    return { decision, notice, prompts: chat.prompts, pending: await call('pending', {}) };
  }, { env: { AI_SDLC_POLL_SECONDS: '0.05', AI_SDLC_WATCH_SECONDS: '0' } });
  assert.equal(result.decision.status, 200);
  assert.match(result.notice, /Retrying automatically/);
  assert.equal(result.prompts.length, 2);
  assert.equal(result.prompts[0], result.prompts[1]);
  assert.match(result.prompts[1], /owner recorded approve/);
  assert.deepEqual(result.pending.map(item => item.seq), [result.decision.body.seq]);
});

async function idleBeforeCanvas({ chat, call, open }) {
  const pause = ms => new Promise(done => setTimeout(done, ms));
  chat.emit('assistant.turn_start');
  chat.emit('session.idle');
  await call('create_story', { story: 'STORY-1', title: 'A story', detail: 'A brief', branch: 'story/one', worktree: 'one', harness: 'GitHub Copilot app' });
  await open('one');
  for (let waited = 0; !chat.prompts.length && waited < 5000; waited += 50) await pause(50);
  return chat.prompts.length;
}

test('a chat that went idle before the canvas opened is woken when the canvas opens, without another idle', async t => {
  assert.equal(await run(t, idleBeforeCanvas, { env: idleSettings }), 1);
});

test('create_story offers the three workflows and forwards an explicit selection', async t => {
  const result = await run(t, async ({ canvas, call }) => {
    const schema = canvas.actions.find(action => action.name === 'create_story').inputSchema;
    await call('create_story', { story: 'MODE-1', title: 'Verify scope', detail: 'Check the workflow.', branch: 'story/mode', worktree: 'mode', harness: 'GitHub Copilot app', mode: 'strict' });
    return { options: schema.properties.mode?.enum, saved: (await call('get_snapshot', {}))[0].mode };
  });
  assert.deepEqual(result, { options: ['fast', 'standard', 'strict'], saved: 'strict' });
});
