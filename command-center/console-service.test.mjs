import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_DB_PATH, createConsoleService as createUnseededService } from './console-service.mjs';
import { createScoutService as createConsoleService } from '../e2e/scout-story.mjs';
import { check, merged, toPublished, writer } from '../e2e/merged-checks.mjs';
import { watchOnce } from '../mission-console/watcher.mjs';

function fixture(t, create = createConsoleService) {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
  const service = create({ dbPath: join(directory, 'stories.db') });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return service;
}

const base = { story: 'tl-1', title: 'Add export', detail: 'Export rows.', branch: 'tl-1', worktree: '/wt/tl-1', harness: 'Codex' };
const find = (service, id) => service.snapshot().find(item => item.id === id);
const ask = { story: 'tl-1', type: 'question', question: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 };

test('createStory records a story in planning and returns a receipt', t => {
  const service = fixture(t, createUnseededService);
  const receipt = service.createStory(base);
  assert.ok(receipt.seq);
  const story = find(service, 'tl-1');
  assert.equal(story.phase, 'planning');
  assert.equal(story.title, 'Add export');
  assert.equal(service.snapshot('Codex').length, 1);
});

test('a story keeps the repository it was created for, and one created without a repository has none', t => {
  const service = fixture(t);
  service.createStory({ ...base, repo: 'acme/orders' });
  service.createStory({ ...base, story: 'tl-2' });
  assert.deepEqual([find(service, 'tl-1').repo, find(service, 'tl-2').repo], ['acme/orders', undefined]);
  assert.throws(() => service.createStory({ ...base, story: 'tl-3', repo: ' ' }), /repository is required/);
});

test('createStory rejects missing story, title, or harness', t => {
  const service = fixture(t);
  for (const field of ['story', 'title', 'harness']) {
    assert.throws(() => service.createStory({ ...base, [field]: undefined }), undefined, field);
  }
  assert.equal(service.snapshot().length, 0);
});

test('createStory generates unique keys so two stories can be created', t => {
  const service = fixture(t);
  service.createStory(base);
  service.createStory({ ...base, story: 'tl-2' });
  assert.equal(service.snapshot().length, 2);
});

test('recordEvent auto-fills key and revision through question, answer, plan', t => {
  const service = fixture(t);
  service.createStory(base);
  service.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  service.recordEvent(ask);
  assert.throws(() => service.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Draft' }), /open questions/);
  service.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 'Selected' });
  const receipt = service.recordEvent({ story: 'tl-1', type: 'plan', comparison: true, detail: 'Export selected rows.' });
  assert.ok(receipt.seq);
  assert.equal(find(service, 'tl-1').phase, 'approval');
});

test('recordEvent rejects a stale explicit revision', t => {
  const service = fixture(t);
  service.createStory(base);
  service.recordEvent(ask);
  assert.throws(
    () => service.recordEvent({ story: 'tl-1', type: 'answer', question: 'scope', answer: 'All', revision: 0 }),
    /Story changed/,
  );
});

test('startServer serves html and /api/stories reflecting later events', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  t.after(close);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /html/);
  const before = JSON.stringify(await (await fetch(url + 'api/stories')).json());
  assert.ok(before.includes('tl-1'));
  service.recordEvent(ask);
  const after = JSON.stringify(await (await fetch(url + 'api/stories')).json());
  assert.ok(after.includes('Which rows?'));
});

test('/events streams a story frame immediately and again after a new event', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  const controller = new AbortController();
  t.after(() => { controller.abort(); return close(); });
  const response = await fetch(url + 'events', { signal: controller.signal });
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  let text = '';
  const until = async pattern => {
    while (!pattern.test(text)) text += new TextDecoder().decode((await reader.read()).value);
  };
  await until(/"id":"tl-1"/);
  service.recordEvent(ask);
  await until(/Which rows\?/);
});

test('/api/decision accepts a same-origin human answer and rejects agent events or other origins', async t => {
  const service = fixture(t);
  service.createStory(base);
  service.recordEvent(ask);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const origin = url.slice(0, -1);
  const post = (body, from = origin) => fetch(url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: from }, body: JSON.stringify(body),
  });
  assert.equal((await post({ story: 'tl-1', type: 'plan', comparison: true, detail: 'x' })).status, 403);
  assert.equal((await post({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 }, 'http://evil.test')).status, 403);
  assert.equal((await post({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 })).status, 200);
  assert.equal(find(service, 'tl-1').questions[0].answer, 'All');
});

test('console decisions wake the coordinator once per burst with the worker session', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
  const calls = [];
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), decisionDelayMs: 50, onDecision: call => calls.push(call) });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory(base);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  service.recordEvent(ask);
  service.recordEvent({ ...ask, question: 'format', prompt: 'Which format?' });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const post = body => fetch(url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: JSON.stringify(body),
  });
  await post({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 });
  await post({ story: 'tl-1', type: 'answer', question: 'format', answer: 1 });
  await new Promise(done => setTimeout(done, 150));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].story, 'tl-1');
  assert.equal(calls[0].seqs.length, 2);
  assert.deepEqual(calls[0].types, ['answer']);
  assert.equal(calls[0].session, 'worker-1');
});

test('a board decision is reported as recorded before its hand, and an event recorded any other way is not', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
  const order = [];
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), decisionDelayMs: 50,
    onDecisionRecorded: recorded => order.push(recorded), onDecision: call => { order.push('hand'); return 'coordinator'; } });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory(base);
  service.recordEvent(ask);
  service.recordEvent({ ...ask, question: 'format', prompt: 'Which format?' });
  service.recordEvent({ story: 'tl-1', type: 'answer', question: 'format', answer: 1 });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const reply = await fetch(url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: JSON.stringify({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 }),
  });
  const { seq } = await reply.json();
  assert.deepEqual(order, [{ story: 'tl-1', seq, type: 'answer' }]);
  await new Promise(done => setTimeout(done, 150));
  assert.deepEqual(order, [{ story: 'tl-1', seq, type: 'answer' }, 'hand']);
});

test('overlapping deliveries hand each decision to the worker once', async t => {
  const handed = [];
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({
    dbPath: join(directory, 'stories.db'), decisionDelayMs: 5,
    onDecision: async decision => { handed.push(...decision.seqs); await new Promise(resolve => setTimeout(resolve, 50)); return 'worker'; },
  });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  const [first, second] = await Promise.all([service.deliverPending('tl-1'), service.deliverPending('tl-1')]);
  assert.deepEqual(handed, [answer.seq]);
  assert.deepEqual([first.seqs, second.seqs], [[answer.seq], []]);
});

test('a dashboard decision and a delivery request that overlap hand the decision once', async t => {
  const handed = [];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({
    dbPath: join(directory, 'stories.db'), decisionDelayMs: 5,
    onDecision: async decision => { handed.push(...decision.seqs); if (handed.length === 1) await held; return 'worker'; },
  });
  const server = await service.startServer();
  t.after(async () => { release(); await server.close(); service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  const { revision } = service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const origin = server.url.slice(0, -1);
  const posted = await fetch(server.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ story: 'tl-1', type: 'answer', question: 'q', answer: 0, revision: revision + 1 }),
  }).then(response => response.json());
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(handed, [posted.seq], 'the dashboard batch handed the answer');
  const requested = await service.deliverPending('tl-1');
  assert.deepEqual([handed, requested.seqs], [[posted.seq], []]);
});

test('a decision that did not reach the worker is handed again on the next delivery', async t => {
  let told = 'coordinator';
  const handed = [];
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), onDecision: async decision => { handed.push(...decision.seqs); return told; } });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  await service.deliverPending('tl-1');
  told = 'worker';
  await service.deliverPending('tl-1');
  await service.deliverPending('tl-1');
  assert.deepEqual(handed, [answer.seq, answer.seq]);
});

function released(service, story = 'tl-1') {
  const worker = find(service, story).worker;
  service.recordEvent({ story, type: 'release-worker', assignment: worker.id, detail: 'Done.' });
  return worker;
}

function handing(t, onDecision) {
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), decisionDelayMs: 5, onDecision });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  return service;
}

test('a decision is handed with the session and the assignment of one snapshot of the story', async t => {
  const calls = [];
  const service = handing(t, async decision => { calls.push(decision); return 'worker'; });
  const worker = find(service, 'tl-1').worker;
  service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  await service.deliverPending('tl-1');
  assert.deepEqual([calls[0].session, calls[0].assignment], ['worker-1', worker.id]);
});

test('a decision whose delivery came back stale is handed again to the worker assigned by then, and is handed to nobody else', async t => {
  const calls = [];
  let service;
  const onDecision = async decision => {
    calls.push({ ...decision });
    if (calls.length === 1) {
      released(service);
      service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
      return 'stale';
    }
    return 'worker';
  };
  service = handing(t, onDecision);
  const first = find(service, 'tl-1').worker;
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  const result = await service.deliverPending('tl-1');
  const second = find(service, 'tl-1').worker;
  assert.deepEqual(calls.map(call => [call.session, call.assignment, call.seqs]), [['worker-1', first.id, [answer.seq]], ['worker-2', second.id, [answer.seq]]]);
  assert.deepEqual([result.told, result.seqs], ['worker', [answer.seq]]);
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [], 'the answer the replacement has is not handed again');
});

test('a decision stays handed on through a second release before the first re-hand ends', async t => {
  const calls = [];
  let service;
  const onDecision = async decision => {
    calls.push({ ...decision });
    if (calls.length <= 2) {
      released(service);
      service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-' + (calls.length + 1) });
      return 'stale';
    }
    return 'worker';
  };
  service = handing(t, onDecision);
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  const result = await service.deliverPending('tl-1');
  assert.deepEqual(calls.map(call => call.session), ['worker-1', 'worker-2', 'worker-3']);
  assert.deepEqual([result.told, result.seqs], ['worker', [answer.seq]]);
});

test('a delivery request while a stale decision is being handed again gets nothing, and no decision is handed twice', async t => {
  const calls = [];
  const overlapping = [];
  let service;
  const onDecision = async decision => {
    calls.push({ ...decision });
    if (calls.length === 1) {
      released(service);
      service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
      return 'stale';
    }
    overlapping.push(await service.deliverPending('tl-1'));
    return 'worker';
  };
  service = handing(t, onDecision);
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  await service.deliverPending('tl-1');
  assert.deepEqual(overlapping.map(result => result.seqs), [[]]);
  assert.deepEqual(calls.map(call => call.seqs), [[answer.seq], [answer.seq]]);
});

test('a stale decision that finds no worker is handed on with no session, and is free to be handed again once one is assigned', async t => {
  const calls = [];
  let service;
  const onDecision = async decision => {
    calls.push({ ...decision });
    if (calls.length === 1) {
      released(service);
      return 'stale';
    }
    return decision.session ? 'worker' : 'coordinator';
  };
  service = handing(t, onDecision);
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  const result = await service.deliverPending('tl-1');
  assert.deepEqual([calls[1].session, calls[1].assignment], [undefined, undefined]);
  assert.deepEqual([result.told, result.seqs], ['nobody', [answer.seq]]);
  assert.ok(service.pending().some(event => event.seq === answer.seq), 'the answer is still pending');
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
  const again = await service.deliverPending('tl-1');
  assert.deepEqual([again.told, again.seqs, calls[2].session], ['worker', [answer.seq], 'worker-2']);
});

test('/api/attachment stores a same-origin screenshot per story, serves it, and rejects non-images or other origins', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const origin = url.slice(0, -1);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
  const upload = (body, { type = 'image/png', from = origin, story = 'tl-1' } = {}) => fetch(url + 'api/attachment?story=' + story, {
    method: 'POST', headers: { 'Content-Type': type, Origin: from }, body,
  });

  const saved = await upload(png);
  assert.equal(saved.status, 200);
  const receipt = await saved.json();
  assert.match(receipt.path, /~[a-f0-9]{64}[\\/][^\\/]+\.png$/);
  const served = await fetch(url + receipt.url.slice(1));
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);
  assert.deepEqual(service.listAttachments('tl-1').map(file => file.path), [receipt.path]);

  assert.equal((await upload(Buffer.from('<script>'), { type: 'image/png' })).status, 400);
  assert.equal((await upload(png, { from: 'http://evil.test' })).status, 403);
  assert.equal((await upload(png, { story: 'missing' })).status, 404);
  assert.equal((await fetch(url + 'attachments/tl-1/..%2F..%2Fstories.db')).status, 404);
});

test('DEFAULT_DB_PATH points at jarvis-missions.sqlite', () => {
  assert.ok(DEFAULT_DB_PATH.endsWith('jarvis-missions.sqlite'));
});

test('/api/history returns every event of a story, beyond the 40 the snapshot keeps', async t => {
  const service = fixture(t);
  service.createStory(base);
  for (let index = 0; index < 50; index++) service.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Observation ' + index });
  assert.equal(find(service, 'tl-1').events.length, 40);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'api/history?story=tl-1');
  assert.equal(response.status, 200);
  const events = await response.json();
  assert.ok(Array.isArray(events), 'expected a list of events, got ' + JSON.stringify(events));
  assert.equal(events.length, 51);
  assert.deepEqual(events.map(event => event.seq), service.store.history('tl-1').map(event => event.seq));
  assert.ok(events.some(event => event.type === 'create'));
  assert.ok(events.some(event => event.detail === 'Observation 0'));
  assert.equal((await fetch(url + 'api/history?story=missing')).status, 404);
  assert.equal((await fetch(url + 'api/history?story=' + encodeURIComponent('../x'))).status, 400);
});

test('/api/message gives what a story\'s worker said, asks with what the store recorded, and knows no other worker', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
  const asked = [];
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), home: directory, workerSaid: async request => { asked.push(request); return [{ at: request.starts[0].at, text: 'Done.' }]; } });
  let close;
  t.after(async () => { await close?.(); service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory(base);
  service.createStory({ ...base, story: 'tl-2' });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 's-1', harness: 'Codex' });
  const worker = find(service, 'tl-1').worker.id;
  const server = await service.startServer(0);
  close = server.close;
  const ask = (story, id) => fetch(server.url + 'api/message?story=' + story + '&worker=' + encodeURIComponent(id));
  assert.deepEqual(await (await ask('tl-1', worker)).json(), { running: false, turns: [] });
  assert.deepEqual(asked, [], 'a worker with no turn yet is not looked up');
  const log = join(directory, 'workers', 'one.log');
  service.recordEvent({ story: 'tl-1', type: 'turn-started', assignment: worker, pid: 4242, log });
  const at = service.store.history('tl-1').find(event => event.type === 'turn-started').at;
  assert.deepEqual(await (await ask('tl-1', worker)).json(), { running: true, turns: [{ at, text: 'Done.' }] });
  assert.deepEqual(asked, [{ harness: 'Codex', session: 's-1', starts: [{ at, log }], running: true, logs: join(directory, 'workers') }]);
  service.recordEvent({ story: 'tl-1', type: 'turn-ended', assignment: worker, outcome: 'ended', code: 0, detail: 'The turn ended.' });
  assert.equal((await (await ask('tl-1', worker)).json()).running, false);
  assert.equal((await ask('tl-2', worker)).status, 404);
  assert.equal((await ask('tl-1', 'unknown')).status, 404);
  assert.equal((await ask('missing', worker)).status, 404);
});

test('a story\'s changes and messages are given only to a page the console served, and only for a known story', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const port = new URL(url).port;
  const ask = (path, host) => new Promise((resolve, reject) => httpRequest({ host: '127.0.0.1', port, path, headers: { host } }, response => {
    let body = '';
    response.on('data', chunk => { body += chunk; });
    response.on('end', () => resolve([response.statusCode, JSON.parse(body)]));
  }).on('error', reject).end());
  const diff = await ask('/api/diff?story=tl-1', 'localhost:' + port);
  assert.equal(diff[0], 200);
  assert.deepEqual(diff[1].files, []);
  assert.equal(typeof diff[1].reason, 'string');
  assert.equal((await ask('/api/diff?story=missing', '127.0.0.1:' + port))[0], 404);
  for (const path of ['/api/diff?story=tl-1', '/api/message?story=tl-1&worker=x']) assert.equal((await ask(path, 'other.example:' + port))[0], 403, path);
});

test('/api/history gives each plan event the plan text it submitted, and no other event one', async t => {
  const service = fixture(t);
  service.createStory(base);
  service.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  service.recordEvent({ story: 'tl-1', type: 'plan', comparison: false, detail: 'First plan.' });
  service.recordEvent({ story: 'tl-1', type: 'plan-feedback', note: 'Smaller, please.' });
  service.recordEvent({ story: 'tl-1', type: 'plan', comparison: false, detail: 'Second plan.' });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const events = await (await fetch(url + 'api/history?story=tl-1')).json();
  assert.deepEqual(events.map(event => event.seq), service.store.history('tl-1').map(event => event.seq));
  assert.deepEqual(events.filter(event => event.type === 'plan').map(event => event.plan), ['Second plan.', 'First plan.']);
  assert.deepEqual(events.filter(event => event.type !== 'plan').map(event => event.plan), [undefined, undefined, undefined]);
  assert.ok(service.store.history('tl-1').every(event => !('plan' in event)));
});

function turnHanding(t, { before = false } = {}) {
  const turns = [];
  const calls = [];
  const service = handing(t, async decision => {
    calls.push({ ...decision });
    let end;
    const ended = new Promise(resolve => { end = resolve; });
    turns.push(end);
    if (before) end(1);
    decision.carriedBy?.(ended);
    return 'worker';
  });
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  return { service, turns, calls, answer, settle };
}

test('a decision is handed with a way to say which turn carries it', async t => {
  const { service, calls } = turnHanding(t);
  await service.deliverPending('tl-1');
  assert.equal(typeof calls[0].carriedBy, 'function');
});

for (const code of [1, 0, null]) {
  test('a decision whose carrying turn ended with ' + code + ' and no acknowledgement is handed again by the next delivery', async t => {
    const { service, turns, calls, answer, settle } = turnHanding(t);
    assert.deepEqual((await service.deliverPending('tl-1')).seqs, [answer.seq]);
    turns[0](code);
    await settle();
    const again = await service.deliverPending('tl-1');
    assert.deepEqual([again.told, again.seqs, calls.length], ['worker', [answer.seq], 2]);
  });
}

test('a decision whose carrying turn ended before the hand returned is handed again by the next delivery', async t => {
  const { service, calls, answer } = turnHanding(t, { before: true });
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [answer.seq]);
  const again = await service.deliverPending('tl-1');
  assert.deepEqual([again.seqs, calls.length], [[answer.seq], 2]);
});

test('a decision is handed to nobody while the turn carrying it runs, and again once it ended', async t => {
  const { service, turns, calls, answer, settle } = turnHanding(t);
  await service.deliverPending('tl-1');
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, []);
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, []);
  assert.equal(calls.length, 1);
  turns[0](1);
  await settle();
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [answer.seq]);
  assert.equal(calls.length, 2);
});

test('a decision the dashboard batch handed is handed to nobody while its turn runs, and by delivery once it ended', async t => {
  const calls = [];
  const ends = [];
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({
    dbPath: join(directory, 'stories.db'), decisionDelayMs: 5,
    onDecision: async decision => {
      calls.push(decision.seqs);
      decision.carriedBy?.(new Promise(resolve => ends.push(resolve)));
      return 'worker';
    },
  });
  const server = await service.startServer();
  t.after(async () => { await server.close(); service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  const { revision } = service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const posted = await fetch(server.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'answer', question: 'q', answer: 0, revision: revision + 1 }),
  }).then(response => response.json());
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(calls, [[posted.seq]], 'the dashboard batch handed the answer');
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [], 'its turn is still running');
  assert.equal(ends.length, 1, 'the batch told the service which turn carries the answer');
  ends[0](1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [posted.seq]);
});

test('a decision handed again is reserved again while its second turn runs, and a turn that ended earlier releases nothing of it', async t => {
  const { service, turns, calls, answer, settle } = turnHanding(t);
  await service.deliverPending('tl-1');
  turns[0](1);
  await settle();
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [answer.seq]);
  await settle();
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [], 'the second turn is still running');
  assert.equal(calls.length, 2);
  turns[1](1);
  await settle();
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [answer.seq]);
});

test('an acknowledged decision is not handed again when its turn ends', async t => {
  const { service, turns, calls, answer, settle } = turnHanding(t);
  await service.deliverPending('tl-1');
  service.ack(answer.seq);
  turns[0](0);
  await settle();
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, []);
  assert.equal(calls.length, 1);
});

test('a decision handed again after its turn ended goes to the worker assigned then', async t => {
  const { service, turns, calls, answer, settle } = turnHanding(t);
  await service.deliverPending('tl-1');
  released(service);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-2' });
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [], 'the released worker\'s turn still carries it');
  turns[0](1);
  await settle();
  const again = await service.deliverPending('tl-1');
  assert.deepEqual([again.seqs, calls.map(call => call.session)], [[answer.seq], ['worker-1', 'worker-2']]);
});

test('a decision delivered, acknowledged and released before the dashboard batch fires is not handed again by the batch', async t => {
  const calls = [];
  const ends = [];
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({
    dbPath: join(directory, 'stories.db'), decisionDelayMs: 80,
    onDecision: async decision => {
      calls.push(decision.seqs);
      decision.carriedBy?.(new Promise(resolve => ends.push(resolve)));
      return 'worker';
    },
  });
  const server = await service.startServer();
  t.after(async () => { await server.close(); service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  const { revision } = service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const posted = await fetch(server.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'answer', question: 'q', answer: 0, revision: revision + 1 }),
  }).then(response => response.json());
  assert.deepEqual((await service.deliverPending('tl-1')).seqs, [posted.seq]);
  service.ack(posted.seq);
  ends[0](0);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.deepEqual(calls, [[posted.seq]]);
});

function deliverFixture(t, told) {
  const handed = [];
  const directory = mkdtempSync(join(tmpdir(), 'console-deliver-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), onDecision: async decision => { handed.push(...decision.seqs); return told; } });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Codex' });
  service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  const answer = service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 });
  return { service, handed, answer };
}

test('delivering to a story with no worker says nobody was told, why, and leaves the decision pending', async t => {
  const { service, handed, answer } = deliverFixture(t, 'coordinator');
  const reply = await service.deliverPending('tl-1');
  assert.deepEqual(reply, { story: 'tl-1', seqs: [answer.seq], told: 'nobody',
    reason: 'No worker is assigned to tl-1, so no worker was told; the decisions stay pending. Staff the phase, then deliver.' });
  assert.ok(service.pending().some(event => event.seq === answer.seq), 'the answer stays pending');
  assert.equal((await service.deliverPending('tl-1')).told, 'nobody');
  assert.deepEqual(handed, [answer.seq, answer.seq], 'it is handed again on the next delivery');
});

test('delivering to a story with a worker keeps the coordinator reply and adds no reason', async t => {
  const { service, handed, answer } = deliverFixture(t, 'coordinator');
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const reply = await service.deliverPending('tl-1');
  assert.deepEqual(reply, { story: 'tl-1', seqs: [answer.seq], told: 'coordinator' });
  assert.deepEqual(handed, [answer.seq]);
});

test('delivering with nothing pending or a worker told keeps today\'s replies', async t => {
  const { service, answer } = deliverFixture(t, 'worker');
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  assert.deepEqual(await service.deliverPending('tl-1'), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
  assert.deepEqual(await service.deliverPending('tl-1'), { story: 'tl-1', seqs: [], told: 'nobody' });
});

test('a delivery onDecision reports as nobody with a reason passes the reason on and hands the decision again', async t => {
  const reason = 'the worker could not be messaged (gone)';
  const { service, handed, answer } = deliverFixture(t, { told: 'nobody', reason });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const expected = { story: 'tl-1', seqs: [answer.seq], told: 'nobody', reason };
  assert.deepEqual(await service.deliverPending('tl-1'), expected);
  assert.deepEqual(await service.deliverPending('tl-1'), expected);
  assert.deepEqual(handed, [answer.seq, answer.seq]);
});

test('a delivery onDecision reports as an object with no reason carries no reason key', async t => {
  const { service, answer } = deliverFixture(t, { told: 'nobody' });
  assert.deepEqual(await service.deliverPending('tl-1'), { story: 'tl-1', seqs: [answer.seq], told: 'nobody' });
});

test('a delivery that onDecision already reports as nobody carries no invented reason', async t => {
  const { service, answer } = deliverFixture(t, 'nobody');
  assert.deepEqual(await service.deliverPending('tl-1'), { story: 'tl-1', seqs: [answer.seq], told: 'nobody' });
});

function streamPost(url, path, size, { agent = false, type = 'application/json' } = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url + path, {
      method: 'POST',
      agent,
      headers: { Origin: url.slice(0, -1), 'Content-Type': type, 'Content-Length': size },
    }, response => {
      const parts = [];
      response.on('data', part => parts.push(part));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(parts).toString('utf8'), reusedSocket: request.reusedSocket }));
    });
    request.on('error', reject);
    const chunk = Buffer.alloc(65536, 0x61);
    let sent = 0;
    const pump = () => {
      while (sent < size) {
        const length = Math.min(chunk.length, size - sent);
        sent += length;
        if (!request.write(chunk.subarray(0, length))) {
          request.once('drain', pump);
          return;
        }
      }
      request.end();
    };
    pump();
  });
}

function getJson(url, path, agent) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url + path, { agent }, response => {
      const parts = [];
      response.on('data', part => parts.push(part));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, reusedSocket: request.reusedSocket }));
    });
    request.on('error', reject);
    request.end();
  });
}

test('an oversized decision gets 413 on a fresh connection, not a reset', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  t.after(close);
  for (const size of [200 * 1000, 5 * 1000 * 1000, 5 * 1000 * 1000, 5 * 1000 * 1000]) {
    const reply = await streamPost(url, 'api/decision', size);
    assert.equal(reply.status, 413, 'size ' + size);
    assert.deepEqual(JSON.parse(reply.text), { error: 'Decision exceeds 32 KiB.' });
  }
});

test('an oversized screenshot gets 413 on a fresh connection, not a reset', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  t.after(close);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const reply = await streamPost(url, 'api/attachment?story=tl-1', 11 * 1024 * 1024, { type: 'image/png' });
    assert.equal(reply.status, 413, 'attempt ' + attempt);
    assert.deepEqual(JSON.parse(reply.text), { error: 'Screenshot exceeds 10 MiB.' });
  }
});

test('after an oversized body the keep-alive connection is reused for the next request', async t => {
  const service = fixture(t);
  service.createStory(base);
  const { url, close } = await service.startServer(0);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(async () => {
    agent.destroy();
    await close();
  });
  await getJson(url, 'api/stories', agent);
  for (let round = 0; round < 3; round += 1) {
    const rejected = await streamPost(url, 'api/decision', 5 * 1000 * 1000, { agent });
    assert.equal(rejected.status, 413, 'round ' + round);
    assert.equal(rejected.reusedSocket, true, 'oversized post reused the socket in round ' + round);
    const next = await getJson(url, 'api/stories', agent);
    assert.equal(next.status, 200, 'round ' + round);
    assert.equal(next.reusedSocket, true, 'follow-up reused the socket in round ' + round);
  }
});

test('the five guarded POST routes accept exactly the 127.0.0.1 and localhost origins of the daemon port, and refuse every other origin without recording anything', async t => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
  const json = body => ({ 'Content-Type': 'application/json', body: JSON.stringify(body) });
  const routes = {
    decision: { path: 'api/decision', ...json({ story: 'tl-1', type: 'answer', question: 'scope', answer: 0 }) },
    clear: { path: 'api/clear', ...json({ stories: ['tl-1'] }) },
    deliver: { path: 'api/deliver', ...json({ story: 'tl-1' }) },
    start: { path: 'api/worker/start', ...json({ story: 'tl-1', prompt: 'go' }) },
    attachment: { path: 'api/attachment?story=tl-1', 'Content-Type': 'image/png', body: png },
  };
  const accepted = { decision: 200, clear: 200, deliver: 200, start: 200, attachment: 200 };
  const lookalikes = port => [
    'http://localhost:' + (port + 1),
    'http://127.0.0.1:' + (port + 1),
    'http://evil.example',
    'http://localhost.evil.example:' + port,
    'http://127.0.0.1.evil.example:' + port,
    'http://evil.example:' + port,
    'http://[::1]:' + port,
    'http://localhost',
    'https://localhost:' + port,
    'http://LOCALHOST:' + port,
    'http://localhost:' + port + '/',
    'http://localhost:' + port + '.evil.example',
    'http://localhost:' + port + '@evil.example',
    'http://evil.example@localhost:' + port,
    'null',
    '',
    undefined,
  ];
  const cases = port => [
    ...['http://127.0.0.1:' + port, 'http://localhost:' + port].map(from => ({ from, allowed: true })),
    ...lookalikes(port).map(from => ({ from, allowed: false })),
  ];
  for (let at = 0; at < cases(0).length; at++) {
    const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
    const started = [];
    const service = createConsoleService({ dbPath: join(directory, 'stories.db'), home: directory, onStartWorker: input => { started.push(input); return { session: 'stub' }; } });
    t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
    service.createStory(base);
    service.recordEvent(ask);
    const { url, close } = await service.startServer(0);
    t.after(close);
    const port = Number(new URL(url).port);
    const { from, allowed } = cases(port)[at];
    const revisionBefore = service.snapshot().find(item => item.id === 'tl-1').revision;
    for (const [name, route] of Object.entries(routes)) {
      const headers = { 'Content-Type': route['Content-Type'] };
      if (from !== undefined) headers.Origin = from;
      const response = await fetch(url + route.path, { method: 'POST', headers, body: route.body });
      const why = name + ' with Origin ' + JSON.stringify(from) + ' on port ' + port + ' answered ' + response.status;
      assert.equal(response.status, allowed ? accepted[name] : 403, why + ': ' + await response.text());
    }
    const story = find(service, 'tl-1');
    if (allowed) {
      assert.equal(story.questions[0].answer, 'All', 'the answer from ' + from + ' was recorded');
      assert.deepEqual(started, [{ story: 'tl-1', prompt: 'go' }], 'the start from ' + from + ' reached the starter');
      assert.equal(service.listAttachments('tl-1').length, 1, 'the attachment from ' + from + ' was stored');
    } else {
      assert.equal(story.revision, revisionBefore, 'a refused ' + JSON.stringify(from) + ' recorded an event');
      assert.equal(story.questions[0].answer, undefined, 'a refused ' + JSON.stringify(from) + ' answered the question');
      assert.deepEqual(started, [], 'a refused ' + JSON.stringify(from) + ' reached the starter');
      assert.deepEqual(service.listAttachments('tl-1'), [], 'a refused ' + JSON.stringify(from) + ' stored an attachment');
    }
  }
});

const countHistory = service => {
  const counter = { reads: 0 };
  const real = service.store.history;
  service.store.history = function (...args) { counter.reads++; return real.apply(this, args); };
  return counter;
};
const stories = async url => (await (await fetch(url + 'api/stories')).json());

test('/api/stories sends each story with its timeline, and reads a story\'s history again only when its revision changes', async t => {
  const service = fixture(t);
  service.createStory(base);
  service.createStory({ ...base, story: 'tl-2', branch: 'tl-2', worktree: '/wt/tl-2' });
  service.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Reading.' });
  const counter = countHistory(service);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const first = await stories(url);
  const one = first.find(story => story.id === 'tl-1');
  assert.equal(typeof one.timeline?.start, 'string', 'expected a timeline on the story');
  assert.equal(one.timeline.end, null);
  assert.equal(one.timeline.steps[0].phase, 'scout');
  assert.ok(one.timeline.steps[0].parts.length > 0);
  assert.equal(first.find(story => story.id === 'tl-2').timeline.steps.length, 1);
  const afterFirst = counter.reads;
  assert.ok(afterFirst >= 2, 'history is read for each story the first time');
  await stories(url);
  await stories(url);
  assert.equal(counter.reads, afterFirst, 'an unchanged story reads no history again');
  service.recordEvent({ story: 'tl-1', type: 'activity', detail: 'Reading more.' });
  await stories(url);
  assert.equal(counter.reads, afterFirst + 1, 'only the story whose revision changed is read again');
});

test('a story whose history cannot be read is sent with a null timeline, and the frame does not fail', async t => {
  const service = fixture(t);
  service.createStory(base);
  service.createStory({ ...base, story: 'tl-2', branch: 'tl-2', worktree: '/wt/tl-2' });
  const real = service.store.history;
  service.store.history = function (id) {
    if (id === 'tl-1') throw new Error('The story was cleared between the reads.');
    return real.call(this, id);
  };
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'api/stories');
  assert.equal(response.status, 200);
  const list = await response.json();
  assert.equal(list.find(story => story.id === 'tl-1').timeline, null);
  assert.equal(list.find(story => story.id === 'tl-1').title, 'Add export');
  assert.equal(list.find(story => story.id === 'tl-2').timeline.steps[0].phase, 'scout');
});

test('/events sends only beats, and reads no history, while no event is recorded', async t => {
  const service = fixture(t);
  service.createStory(base);
  const counter = countHistory(service);
  const { url, close } = await service.startServer(0);
  const controller = new AbortController();
  t.after(() => { controller.abort(); return close(); });
  const response = await fetch(url + 'events', { signal: controller.signal });
  const reader = response.body.getReader();
  let text = '';
  const pump = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; text += new TextDecoder().decode(value); } })().catch(() => {});
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  while (!/"id":"tl-1"/.test(text)) await wait(20);
  assert.match(text, /"timeline":{/, 'the frame carries each story timeline');
  await wait(1300);
  const reads = counter.reads;
  const seen = text.length;
  await wait(2600);
  const later = text.slice(seen);
  assert.match(later, /event: beat/, 'expected beats while nothing changes');
  assert.doesNotMatch(later, /event: stories/, 'an unchanged story sends no stories frame');
  assert.equal(counter.reads, reads, 'history is not read again');
  controller.abort();
  await pump;
});

test('/timeline.js is served with the page scripts', async t => {
  const service = fixture(t);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'timeline.js');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.match(await response.text(), /export/);
});

test('/evidence.js is served with the page scripts', async t => {
  const service = fixture(t);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'evidence.js');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.match(await response.text(), /export/);
});

const withService = (t, options = {}) => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), ...options });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return service;
};

test('a story that leaves the snapshot and returns at the same revision has its history read again', async t => {
  const service = fixture(t);
  service.createStory(base);
  service.createStory({ ...base, story: 'tl-2', branch: 'tl-2', worktree: '/wt/tl-2' });
  const counter = countHistory(service);
  const realSnapshot = service.store.snapshot;
  let hidden = false;
  service.store.snapshot = function (...args) {
    const list = realSnapshot.apply(this, args);
    return hidden ? list.filter(story => story.id !== 'tl-2') : list;
  };
  const { url, close } = await service.startServer(0);
  t.after(close);
  await stories(url);
  const afterFirst = counter.reads;
  assert.equal(afterFirst, 2);
  hidden = true;
  await stories(url);
  assert.equal(counter.reads, afterFirst, 'the story still shown is not read again');
  hidden = false;
  const list = await stories(url);
  assert.equal(counter.reads, afterFirst + 1, 'the story that came back is read again, not served from a stale copy');
  assert.equal(list.find(story => story.id === 'tl-2').timeline.steps[0].phase, 'scout');
});

test('a story with a worker carries what workerRan says the worker ran', async t => {
  const asked = [];
  const service = withService(t, { workerRan: story => { asked.push(story.id); return { turns: 2 }; } });
  service.createStory(base);
  service.createStory({ ...base, story: 'tl-2', branch: 'tl-2', worktree: '/wt/tl-2' });
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const list = await stories(url);
  const withWorker = list.find(story => story.id === 'tl-1');
  assert.equal(withWorker.title, 'Add export');
  assert.equal(withWorker.phase, 'scout');
  assert.equal(withWorker.worker.session, 'worker-1');
  assert.deepEqual(withWorker.worker.ran, { turns: 2 });
  const without = list.find(story => story.id === 'tl-2');
  assert.equal('worker' in without, false, 'a story with no worker gains none');
  assert.deepEqual(asked, ['tl-1'], 'workerRan is asked only about a story with a worker');
});

test('a worker whose run workerRan reports as nothing carries no ran', async t => {
  const service = withService(t, { workerRan: () => false });
  service.createStory(base);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const worker = (await stories(url)).find(story => story.id === 'tl-1').worker;
  assert.equal(worker.session, 'worker-1');
  assert.equal('ran' in worker, false);
});

test('a story with a worker is sent whole when the service has no workerRan', async t => {
  const service = fixture(t);
  service.createStory(base);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'api/stories');
  assert.equal(response.status, 200);
  const worker = (await response.json()).find(story => story.id === 'tl-1').worker;
  assert.equal(worker.session, 'worker-1');
  assert.equal('ran' in worker, false);
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const within = (promise, ms = 400) => Promise.race([promise, pause(ms).then(() => 'held')]);

function queuedService(t, { onDecision, startQueued, assigned = true, answered = true } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'console-queued-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), decisionDelayMs: 5, onDecision, startQueued });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory({ story: 'tl-1', title: 'T', detail: 'B', branch: 'b', worktree: '/w', harness: 'Claude Code' });
  service.recordEvent({ story: 'tl-1', type: 'question', question: 'q', prompt: 'Which?', options: ['a', 'b'], recommended: 0 });
  if (assigned) service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const answer = answered ? service.recordEvent({ story: 'tl-1', type: 'answer', question: 'q', answer: 0 }) : undefined;
  return { service, answer };
}

function gated() {
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  return { gate, open };
}

test('a delivery behind a running turn replies queued at once with the turn process, and the hand goes on to the worker', async t => {
  const { gate, open } = gated();
  const calls = [];
  const { service, answer } = queuedService(t, { onDecision: async decision => {
    calls.push(decision.seqs);
    decision.queue(4242, decision.seqs);
    await gate;
    return 'worker';
  } });
  const reply = await within(service.deliverPending('tl-1'));
  assert.deepEqual(reply, { story: 'tl-1', seqs: [answer.seq], told: 'queued', behind: { pid: 4242 } });
  const again = await within(service.deliverPending('tl-1'));
  assert.equal(again.told, 'queued', 'the decision still waits behind the turn');
  assert.deepEqual(again.seqs, [answer.seq]);
  assert.deepEqual(calls, [[answer.seq]], 'the decision was handed once');
  open();
  await pause(30);
  assert.deepEqual(await within(service.deliverPending('tl-1')), { story: 'tl-1', seqs: [], told: 'nobody' }, 'once the hand settled the decision no longer waits');
});

test('a decision the dashboard batch handed that waits behind a running turn is reported queued by deliver', async t => {
  const { gate, open } = gated();
  const { service } = queuedService(t, { answered: false, onDecision: async decision => {
    decision.queue(4242, decision.seqs);
    await gate;
    return 'worker';
  } });
  const server = await service.startServer();
  t.after(() => server.close());
  const posted = await fetch(server.url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url.slice(0, -1) },
    body: JSON.stringify({ story: 'tl-1', type: 'answer', question: 'q', answer: 0, revision: find(service, 'tl-1').revision }),
  }).then(response => response.json());
  await pause(60);
  const reply = await within(service.deliverPending('tl-1'));
  assert.equal(reply.told, 'queued');
  assert.deepEqual(reply.seqs, [posted.seq]);
  open();
});

test('a decision whose carrying turn has started is not reported queued, even while the hand is still settling', async t => {
  const { gate, open } = gated();
  const { service, answer } = queuedService(t, { onDecision: async decision => {
    decision.queue(4242, decision.seqs);
    await pause(60);
    decision.carriedBy(new Promise(() => {}));
    await gate;
    return 'worker';
  } });
  const first = within(service.deliverPending('tl-1'), 1500);
  await pause(15);
  const waiting = await within(service.deliverPending('tl-1'));
  assert.deepEqual([waiting.told, waiting.seqs], ['queued', [answer.seq]], 'before its turn starts');
  assert.equal((await first).told, 'queued');
  await pause(80);
  assert.deepEqual(await within(service.deliverPending('tl-1')), { story: 'tl-1', seqs: [], told: 'nobody' }, 'its turn is running');
  open();
});

test('a hand that rejects after the reply was queued leaves no unhandled rejection', async t => {
  const failures = [];
  const listen = error => failures.push(error);
  process.on('unhandledRejection', listen);
  t.after(() => process.off('unhandledRejection', listen));
  t.mock.method(console, 'error', () => {});
  const { gate, open } = gated();
  const { service } = queuedService(t, { onDecision: async decision => {
    decision.queue(4242, decision.seqs);
    await gate;
    throw new Error('The Command Center stopped before the earlier turn ended.');
  } });
  assert.equal((await within(service.deliverPending('tl-1'))).told, 'queued');
  open();
  await pause(150);
  assert.deepEqual(failures, []);
});

test('with a start queued and no worker assigned, delivery says at once that it is queued and does not wait for a hand behind it', async t => {
  const { service } = queuedService(t, { assigned: false, startQueued: () => 4242, onDecision: async () => new Promise(() => {}) });
  const reply = await within(service.deliverPending('tl-1'));
  assert.equal(reply.told, 'nobody');
  assert.equal(reply.reason, 'A worker start for tl-1 is queued behind the running turn; deliver again after its assign-worker.');
});

test('a start that is not queued leaves the no-worker reason as it is', async t => {
  const { service, answer } = queuedService(t, { assigned: false, startQueued: () => undefined, onDecision: async () => 'coordinator' });
  assert.deepEqual(await service.deliverPending('tl-1'), { story: 'tl-1', seqs: [answer.seq], told: 'nobody',
    reason: 'No worker is assigned to tl-1, so no worker was told; the decisions stay pending. Staff the phase, then deliver.' });
});

test('a queued start does not hide a decision already waiting behind a running turn', async t => {
  const { gate, open } = gated();
  let queued;
  const { service, answer } = queuedService(t, { startQueued: () => queued, onDecision: async decision => {
    decision.queue(4242, decision.seqs);
    await gate;
    return 'worker';
  } });
  assert.equal((await within(service.deliverPending('tl-1'))).told, 'queued');
  const worker = find(service, 'tl-1').worker;
  service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: worker.id, detail: 'Released.' });
  queued = 5151;
  const reply = await within(service.deliverPending('tl-1'));
  assert.deepEqual([reply.told, reply.seqs], ['queued', [answer.seq]]);
  open();
});

async function postJson(service, path, body) {
  const server = await service.startServer();
  try {
    const response = await fetch(server.url + path.slice(1), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url.slice(0, -1) }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await server.close();
  }
}

test('the dashboard sends the plan event sequence on feedback and approval even beyond the recent event window', async t => {
  const service = fixture(t);
  const { story } = base;
  service.createStory(base);
  service.recordEvent({ story, type: 'handoff', detail: 'Scouted.' });
  const plan = { story, type: 'plan', comparison: false, detail: 'Export selected rows.' };
  const first = service.recordEvent(plan);
  for (let i = 0; i < 45; i++) service.recordEvent({ story, type: 'assign-worktree', branch: base.branch, worktree: base.worktree + i });
  assert.equal(find(service, story).planSeq, first.seq);
  const send = event => postJson(service, '/api/decision', { story, ...event });
  const feedback = { type: 'plan-feedback', note: 'One change.' };
  const approve = { type: 'approve' };
  for (const event of [feedback, approve]) assert.equal((await send(event)).status, 409);
  assert.equal((await send({ ...feedback, planSeq: first.seq, revision: first.revision })).status, 200);
  const next = service.recordEvent(plan);
  for (const event of [feedback, approve]) assert.equal((await send({ ...event, planSeq: first.seq, revision: next.revision })).status, 409);
  assert.equal(find(service, story).planSeq, next.seq);
  assert.equal((await send({ ...approve, planSeq: next.seq })).status, 200);
  assert.equal(find(service, story).phase, 'testing');
});

test('/api/deliver replies 202 for a queued delivery and 200 for one that reached the worker', async t => {
  const queuedOne = queuedService(t, { onDecision: async decision => {
    decision.queue(4242, decision.seqs);
    await new Promise(() => {});
  } });
  const queued = await postJson(queuedOne.service, '/api/deliver', { story: 'tl-1' });
  assert.deepEqual([queued.status, queued.body.told], [202, 'queued']);
  const plain = queuedService(t, { onDecision: async () => 'worker' });
  const done = await postJson(plain.service, '/api/deliver', { story: 'tl-1' });
  assert.deepEqual([done.status, done.body.told], [200, 'worker']);
});

test('/api/worker/start replies 202 for a queued start and 200 for one that launched', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'console-start-'));
  const results = [{ story: 'tl-1', queued: true, behind: { pid: 4242 } }, { session: 's', log: 'l' }];
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), onStartWorker: async () => results.shift() });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  const queued = await postJson(service, '/api/worker/start', { story: 'tl-1', prompt: 'Go.' });
  assert.deepEqual([queued.status, queued.body], [202, { story: 'tl-1', queued: true, behind: { pid: 4242 } }]);
  const launched = await postJson(service, '/api/worker/start', { story: 'tl-1', prompt: 'Go.' });
  assert.deepEqual([launched.status, launched.body], [200, { session: 's', log: 'l' }]);
});

function waitingProbe(t, onDecision) {
  let probing = false;
  const rig = queuedService(t, { startQueued: () => probing ? 9 : undefined, onDecision });
  const probe = async () => {
    const worker = find(rig.service, 'tl-1').worker;
    if (worker) rig.service.recordEvent({ story: 'tl-1', type: 'release-worker', assignment: worker.id, detail: 'Released.' });
    probing = true;
    const reply = await rig.service.deliverPending('tl-1');
    probing = false;
    return reply;
  };
  return { ...rig, probe };
}

const queuedBehindStart = 'A worker start for tl-1 is queued behind the running turn; deliver again after its assign-worker.';

test('a turn callback arriving after its hand was given up does not clear a newer hand that is waiting', async t => {
  const decisions = [];
  const rig = waitingProbe(t, async decision => {
    decisions.push(decision);
    if (decisions.length === 1) return 'nobody';
    decision.queue(4242, decision.seqs);
    return new Promise(() => {});
  });
  await rig.service.deliverPending('tl-1');
  assert.equal((await within(rig.service.deliverPending('tl-1'))).told, 'queued');
  decisions[0].carriedBy(Promise.resolve());
  assert.deepEqual(await rig.probe(), { story: 'tl-1', seqs: [rig.answer.seq], told: 'queued', behind: { pid: 4242 } });
});

test('a wait signalled after its hand was given up marks nothing as queued', async t => {
  let late;
  const rig = waitingProbe(t, async decision => {
    late = decision;
    return 'nobody';
  });
  await rig.service.deliverPending('tl-1');
  late.queue(4242, late.seqs);
  assert.deepEqual(await rig.probe(), { story: 'tl-1', seqs: [], told: 'nobody', reason: queuedBehindStart });
});

test('a wait signalled while the worker turn runs is cleared when that turn ends', async t => {
  let handed;
  let end;
  const rig = waitingProbe(t, async decision => {
    handed = decision;
    decision.carriedBy(new Promise(resolve => { end = resolve; }));
    return 'worker';
  });
  await rig.service.deliverPending('tl-1');
  handed.queue(4242, handed.seqs);
  assert.equal((await rig.probe()).told, 'queued');
  end();
  await pause(30);
  assert.deepEqual(await rig.probe(), { story: 'tl-1', seqs: [], told: 'nobody', reason: queuedBehindStart });
});

test('only the retry after a stale answer is marked stale', async t => {
  const stale = [];
  const { service } = queuedService(t, { onDecision: async decision => {
    stale.push(decision.stale);
    return stale.length === 1 ? 'stale' : 'worker';
  } });
  await service.deliverPending('tl-1');
  assert.deepEqual(stale, [false, true]);
});

function otherStory(service, { assigned }) {
  service.createStory({ story: 'aa-0', title: 'Other', detail: 'B', branch: 'o', worktree: '/o', harness: 'Claude Code' });
  if (assigned) service.recordEvent({ story: 'aa-0', type: 'assign-worker', session: 'other-worker' });
  assert.equal(service.snapshot()[0].id, 'aa-0', 'the other story is listed first');
}

test('a queued start is consulted only for a story whose own worker is missing', async t => {
  const working = queuedService(t, { startQueued: () => 7, onDecision: async () => 'worker' });
  otherStory(working.service, { assigned: false });
  assert.deepEqual(await working.service.deliverPending('tl-1'), { story: 'tl-1', seqs: [working.answer.seq], told: 'worker' });
  const idle = queuedService(t, { assigned: false, startQueued: () => 7, onDecision: async () => 'worker' });
  otherStory(idle.service, { assigned: true });
  assert.deepEqual(await idle.service.deliverPending('tl-1'), { story: 'tl-1', seqs: [], told: 'nobody', reason: queuedBehindStart });
});

test('a hand that fails before it waits behind a turn fails the delivery with its own error', async t => {
  const { service } = queuedService(t, { onDecision: async () => { throw new Error('The adapter broke.'); } });
  await assert.rejects(service.deliverPending('tl-1'), { message: 'The adapter broke.' });
});

test('a queued delivery is logged only when its hand fails, naming the story and the error', async t => {
  const logged = [];
  t.mock.method(console, 'error', (...parts) => { logged.push(parts.join(' ')); });
  for (const outcome of [async () => 'worker', async () => { throw new Error('The adapter broke.'); }]) {
    const { gate, open } = gated();
    const { service } = queuedService(t, { onDecision: async decision => {
      decision.queue(4242, decision.seqs);
      await gate;
      return outcome();
    } });
    assert.equal((await within(service.deliverPending('tl-1'))).told, 'queued');
    open();
    await pause(30);
  }
  assert.deepEqual(logged, ['A queued delivery on tl-1 failed (The adapter broke.).']);
});

test('a delivery request whose body is null is refused as naming no story', async t => {
  const { service } = queuedService(t, { onDecision: async () => 'worker' });
  const reply = await postJson(service, '/api/deliver', null);
  assert.deepEqual(reply, { status: 400, body: { error: 'Invalid story ID.' } });
});

test('a start that returns nothing is still answered 200', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'console-start-empty-'));
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), onStartWorker: async () => undefined });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  const server = await service.startServer();
  t.after(() => server.close());
  const response = await fetch(server.url + 'api/worker/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.url.slice(0, -1) }, body: JSON.stringify({ story: 'tl-1' }),
  });
  assert.equal(response.status, 200);
});

test('a delivery hands the decision types once each', async t => {
  const types = [];
  const { service } = queuedService(t, { onDecision: async decision => {
    types.push(decision.types);
    return 'worker';
  } });
  await service.deliverPending('tl-1');
  assert.deepEqual(types, [['answer']]);
});

test('a dashboard batch can signal a wait with nobody waiting for a reply', async t => {
  const signalled = [];
  const { service } = queuedService(t, { answered: false, onDecision: async decision => {
    decision.queue(4242, decision.seqs);
    signalled.push(decision.seqs);
    return 'worker';
  } });
  const posted = await postJson(service, '/api/decision', { story: 'tl-1', type: 'answer', question: 'q', answer: 0, revision: find(service, 'tl-1').revision });
  await pause(80);
  assert.deepEqual(signalled, [[posted.body.seq]]);
});

test('a decision that is the only pending record is handed', async t => {
  const { service, answer } = queuedService(t, { onDecision: async () => 'worker' });
  for (const record of service.store.pendingFor('tl-1')) if (record.seq !== answer.seq) service.ack(record.seq);
  assert.deepEqual(service.store.pendingFor('tl-1').map(record => record.seq), [answer.seq]);
  assert.deepEqual(await service.deliverPending('tl-1'), { story: 'tl-1', seqs: [answer.seq], told: 'worker' });
});

test('an onDecision that replies nothing does not fail the delivery, and the decision is handed again', async t => {
  const { service, handed, answer } = deliverFixture(t, undefined);
  service.recordEvent({ story: 'tl-1', type: 'assign-worker', session: 'worker-1' });
  const reply = await service.deliverPending('tl-1');
  assert.deepEqual([reply.seqs, 'reason' in reply], [[answer.seq], false]);
  await service.deliverPending('tl-1');
  assert.deepEqual(handed, [answer.seq, answer.seq]);
});

for (const pair of [['ABC.1', 'ABC_1'], ['ABC_1', 'ABC.1'], ['ABC-1', 'abc-1'], ['abc-1', 'ABC-1']]) {
  test('separate current attachments and quarantine shared legacy files for ' + pair.join(' then '), t => {
    const service = fixture(t);
    const [first, second] = pair;
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32)]);
    service.createStory({ ...base, story: first });
    const one = service.saveAttachment(first, png);
    const old = join(one.path, '..', '..', first.replace('.', '_'));
    mkdirSync(old);
    writeFileSync(join(old, 'old.png'), png);
    assert.equal(service.listAttachments(first).length, 2);
    service.createStory({ ...base, story: second });
    assert.deepEqual(service.listAttachments(second), []);
    const two = service.saveAttachment(second, png);
    assert.notEqual(join(one.path, '..').toLowerCase(), join(two.path, '..').toLowerCase());
    assert.deepEqual(service.listAttachments(first), [one]);
    assert.deepEqual(service.listAttachments(second), [two]);
  });
}

function reviewing(t, profile) {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-limit-'));
  const home = join(directory, 'home');
  mkdirSync(home);
  const path = join(home, 'profile.json');
  const setProfile = text => writeFileSync(path, text);
  if (profile !== undefined) setProfile(profile);
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), home });
  t.after(() => {
    service.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const story = () => find(service, 'tl-1');
  const record = (type, input = {}) => service.recordEvent({ story: 'tl-1', type, ...input });
  const done = { detail: 'Done.', command: 'node --test' };
  service.createStory(base);
  record('handoff', done);
  record('plan', { comparison: false, detail: 'Plan.' });
  record('approve');
  const review = () => {
    while (story().phase !== 'review') record('handoff', done);
  };
  review();
  const sendBack = () => {
    record('return-to-build', { detail: 'A finding.' });
    review();
  };
  const refusedReturn = pattern => {
    const before = story();
    assert.throws(() => record('return-to-build', { detail: 'A finding.' }), { status: 409, message: pattern });
    assert.deepEqual(story(), before);
  };
  return { path, setProfile, story, record, sendBack, refusedReturn };
}

for (const [name, profile] of [['no profile', undefined], ['a profile without the field', '{}']]) {
  test('the service allows three returns from review with ' + name, t => {
    const review = reviewing(t, profile);
    for (let round = 0; round < 3; round += 1) review.sendBack();
    review.refusedReturn(/The review round limit is 3\./);
  });
}

test('the service applies the limit in its own home, and a changed limit applies to the next return', t => {
  const review = reviewing(t, '{"reviewRoundLimit":1}');
  review.sendBack();
  review.refusedReturn(/The review round limit is 1\./);
  review.setProfile('{"reviewRoundLimit":2}');
  review.sendBack();
  review.refusedReturn(/The review round limit is 2\./);
});

for (const profile of ['{', '{"reviewRoundLimit":null}', '{"reviewRoundLimit":"3"}', '{"reviewRoundLimit":0}', '{"reviewRoundLimit":6}', '{"reviewRoundLimit":2.5}']) {
  test('the service refuses a return from review under the profile ' + profile + ', naming its path', t => {
    const review = reviewing(t, profile);
    assert.throws(() => review.record('return-to-build', { detail: 'A finding.' }), error => error.status === 409 && error.message.includes(review.path));
    assert.equal(review.story().phase, 'review');
  });
}

test('the service keeps an activity and a review handoff under a broken profile', t => {
  const review = reviewing(t, '{');
  review.record('activity', { detail: 'Reviewing.' });
  review.record('handoff', { detail: 'Clean.' });
  assert.equal(review.story().phase, 'publishing');
});

test('acknowledgement without a revision change reveals a quiet worker', async t => {
  const service = fixture(t);
  service.createStory(base);
  const record = (type, fields) => service.recordEvent({ story: base.story, type, ...fields });
  record('handoff', { detail: 'Scouted' });
  record('question', { question: 'scope', prompt: 'Scope?', options: ['One', 'All'], recommended: 0 });
  const answer = record('answer', { question: 'scope', answer: 0 });
  record('assign-worker', { session: 'planner' });
  record('turn-started', { assignment: service.snapshot()[0].worker.id, pid: 4242, log: 'demo.log' });
  const snapshot = service.store.snapshot;
  service.store.snapshot = () => snapshot().map(story => {
    story.worker.turn.at = new Date(0).toISOString();
    return story;
  });
  const { url, close } = await service.startServer();
  try {
    const [before] = await stories(url);
    assert.equal(before.pendingDecision.seq, answer.seq);
    assert.equal(before.workerHealth, null);
    service.ack(answer.seq);
    const [after] = await stories(url);
    assert.equal(after.revision, before.revision);
    assert.match(after.workerHealth, /15 minutes/);
  } finally {
    await close();
  }
});

test('/api/decision refuses a body that is not an event and says only human decisions are accepted', async t => {
  const service = fixture(t);
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'api/decision', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: 'null' });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'Only human decisions are accepted here.' });
});

test('Seen on a failed check is recorded without telling anyone', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'ai-sdlc-console-'));
  const told = [];
  const service = createConsoleService({ dbPath: join(directory, 'stories.db'), decisionDelayMs: 0,
    onDecisionRecorded: recorded => told.push(recorded), onDecision: call => { told.push(call); return 'coordinator'; } });
  t.after(() => { service.close(); rmSync(directory, { recursive: true, force: true }); });
  service.createStory(base);
  service.recordEvent({ story: 'tl-1', type: 'handoff', detail: 'Context pack ready.' });
  const record = writer(service.store, 'tl-1');
  toPublished(record);
  record('retro-start', { detail: 'Review lessons.' });
  record('merged', { detail: 'Merged.' });
  await watchOnce(service.store, { readPr: async () => merged([check('Tests', 'failed', new Date().toISOString())]), warn: text => assert.fail(text) });
  const { url, close } = await service.startServer(0);
  t.after(close);
  const response = await fetch(url + 'api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url.slice(0, -1) }, body: JSON.stringify({ story: 'tl-1', type: 'checks-seen', key: 'seen-1' }),
  });
  assert.equal(response.status, 200, await response.text());
  assert.deepEqual(told, []);
});
