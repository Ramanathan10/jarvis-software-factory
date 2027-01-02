import { diagnose, healthMessage } from './worker-health.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { sendMedia } from '../mission-console/media.mjs';
import { reviewRoundLimit } from '../mission-console/profile.mjs';
import { storyDiff } from './diff.mjs';
import { lanes, phases, roles } from '../mission-console/roles.mjs';
import { InputError, openStore } from '../mission-console/store.mjs';
import { createClearer } from './clear.mjs';
import { measuredTimeline as timelineOf } from './delivery-metrics.mjs';

const legacyDb = join(homedir(), '.copilot', 'ai-sdlc-console', 'jarvis-missions.sqlite');
export const DEFAULT_DB_PATH = existsSync(legacyDb)
  ? legacyDb
  : join(process.env.AI_SDLC_HOME || join(homedir(), '.ai-sdlc'), 'console', 'jarvis-missions.sqlite');

const host = '127.0.0.1';
const humanDecisions = new Set(['answer', 'approve', 'plan-feedback', 'comparison-choice', 'request-cleanup']);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/markdown.js', ['markdown.js', 'text/javascript; charset=utf-8']],
  ['/attention.js', ['attention.js', 'text/javascript; charset=utf-8']],
  ['/feed.js', ['feed.js', 'text/javascript; charset=utf-8']],
  ['/badge.js', ['badge.js', 'text/javascript; charset=utf-8']],
  ['/jarvis.js', ['jarvis.js', 'text/javascript; charset=utf-8']],
  ['/timeline.js', ['timeline.js', 'text/javascript; charset=utf-8']],
  ['/evidence.js', ['evidence.js', 'text/javascript; charset=utf-8']],
  ['/stages.js', ['stages.js', 'text/javascript; charset=utf-8']],
  ['/diff.js', ['diff.js', 'text/javascript; charset=utf-8']],
].map(([route, [file, type]]) => [route, [readFileSync(new URL('./ui/' + file, import.meta.url)), type]]));
const security = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self'; base-uri 'none'; form-action 'none'",
};

function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type, ...security });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readJson(request) {
  const body = await readBody(request, 32768, 'Decision exceeds 32 KiB.');
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new InputError('Expected valid JSON.');
  }
}

async function readBody(request, limit, message) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) chunks.length = 0;
    else chunks.push(chunk);
  }
  if (size > limit) throw new InputError(message, 413);
  return Buffer.concat(chunks);
}

const images = {
  png: { type: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { type: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  webp: { type: 'image/webp', magic: [0x52, 0x49, 0x46, 0x46] },
};
const folderFor = story => '~' + createHash('sha256').update(String(story)).digest('hex');
const legacyFolder = story => String(story).replace(/[^\w-]/g, '_');
const imageOf = bytes => Object.entries(images).find(([, { magic }]) => magic.every((byte, index) => bytes[index] === byte))?.[0];

export function createConsoleService({ dbPath = DEFAULT_DB_PATH, home = process.env.AI_SDLC_HOME || join(homedir(), '.ai-sdlc'), onDecision, onDecisionRecorded, onStartWorker, startQueued, modelPlan, workerRan, workerSaid, annotate, decisionDelayMs = 1500 } = {}) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const store = openStore(dbPath, { reviewRoundLimit: () => reviewRoundLimit({ AI_SDLC_HOME: home }) });
  const currentRevision = story => store.snapshot().find(item => item.id === story)?.revision;
  const attachmentRoot = join(dirname(dbPath), 'attachments');
  const clearer = createClearer({ store, home, attachmentRoot, folderFor, legacyFolder });
  let closed = false;
  const batches = new Map();
  const notify = (story, recorded, type) => {
    onDecisionRecorded?.({ story, seq: recorded.seq, type });
    if (!onDecision) return;
    const batch = batches.get(story) ?? { seqs: [], types: new Set() };
    clearTimeout(batch.timer);
    batch.seqs.push(recorded.seq);
    batch.types.add(type);
    batch.timer = setTimeout(() => {
      batches.delete(story);
      hand(story, batch.seqs, [...batch.types]).catch(() => {});
    }, decisionDelayMs);
    batches.set(story, batch);
  };
  const sent = new Map();
  const waiting = new Map();
  const hand = async (story, seqs, types, onQueued) => {
    const owed = new Set(store.pendingFor(story).map(record => record.seq));
    const carried = seqs.filter(seq => owed.has(seq) && !sent.has(seq));
    if (!carried.length) return { seqs: [], told: 'nobody' };
    const token = {};
    const unwait = () => { for (const seq of carried) if (waiting.get(seq)?.token === token) waiting.delete(seq); };
    const release = () => { unwait(); for (const seq of carried) if (sent.get(seq) === token) sent.delete(seq); };
    for (const seq of carried) sent.set(seq, token);
    const turns = [];
    const carriedBy = ended => {
      unwait();
      turns.push(Promise.resolve(ended).then(() => {}, () => {}));
    };
    const queue = (pid, queuedSeqs) => {
      for (const seq of queuedSeqs) if (sent.get(seq) === token) waiting.set(seq, { token, pid });
      onQueued?.(pid);
    };
    let told;
    let reason;
    try {
      do {
        const worker = store.snapshot().find(item => item.id === story)?.worker;
        const reply = await onDecision({ story, seqs: carried, types, session: worker?.session, assignment: worker?.id, stale: told === 'stale', carriedBy, queue });
        ({ told, reason } = typeof reply?.told === 'string' ? reply : { told: reply });
      } while (told === 'stale');
    } finally {
      unwait();
      if (told !== 'worker') release();
    }
    if (told === 'worker' && turns.length) Promise.all(turns).then(release);
    return { seqs: carried, told, ...(reason ? { reason } : {}) };
  };

  const service = {
    store,
    snapshot: harness => store.snapshot(harness),
    pending: () => store.pending(),
    ack: seq => store.ack(seq),
    handover: story => store.handover(story),
    async deliverPending(story) {
      const pending = store.pendingFor(story);
      const records = pending.filter(record => humanDecisions.has(record.type) && !sent.has(record.seq));
      const queuedReply = () => {
        const seqs = pending.map(record => record.seq).filter(seq => waiting.has(seq));
        return seqs.length ? { story, seqs, told: 'queued', behind: { pid: waiting.get(seqs[0]).pid } } : undefined;
      };
      const startPid = store.snapshot().find(item => item.id === story)?.worker ? undefined : startQueued?.(story);
      if (startPid !== undefined) {
        return queuedReply() ?? { story, seqs: [], told: 'nobody', reason: 'A worker start for ' + story + ' is queued behind the running turn; deliver again after its assign-worker.' };
      }
      if (!records.length || !onDecision) return queuedReply() ?? { story, seqs: [], told: 'nobody' };
      const signal = {};
      signal.promise = new Promise(resolve => { signal.resolve = resolve; });
      const handing = hand(story, records.map(record => record.seq), [...new Set(records.map(record => record.type))], pid => signal.resolve(pid));
      const outcome = handing.then(value => ({ value }), error => ({ error }));
      const first = await Promise.race([outcome, signal.promise.then(() => 'queued')]);
      if (first === 'queued') {
        outcome.then(({ error }) => { if (error) console.error('A queued delivery on ' + story + ' failed (' + error.message + ').'); });
        return queuedReply();
      }
      if (first.error) throw first.error;
      const handed = first.value;
      if (handed.told === 'coordinator' && !store.snapshot().find(item => item.id === story)?.worker) {
        return { story, ...handed, told: 'nobody', reason: 'No worker is assigned to ' + story + ', so no worker was told; the decisions stay pending. Staff the phase, then deliver.' };
      }
      return { story, ...handed };
    },
    listAttachments(story) {
      const stories = store.snapshot();
      if (!stories.some(item => item.id === story)) return [];
      const keys = [folderFor(story)];
      const legacy = legacyFolder(story);
      if (!stories.some(item => item.id !== story && legacyFolder(item.id).toLowerCase() === legacy.toLowerCase())) keys.push(legacy);
      return keys.flatMap(key => {
        const folder = join(attachmentRoot, key);
        if (!existsSync(folder)) return [];
        return readdirSync(folder).filter(name => /^[\w.-]+$/.test(name)).sort().map(name => {
          const path = join(folder, name);
          return { name, path, url: '/attachments/' + key + '/' + name, size: statSync(path).size };
        });
      });
    },
    saveAttachment(story, bytes) {
      if (currentRevision(story) === undefined) throw new InputError('Story not found.', 404);
      const ext = imageOf(bytes);
      if (!ext || bytes.length < 16) throw new InputError('Attach a PNG, JPEG, or WebP screenshot.');
      const folder = join(attachmentRoot, folderFor(story));
      mkdirSync(folder, { recursive: true });
      const name = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8) + '.' + ext;
      const path = join(folder, name);
      writeFileSync(path, bytes);
      return { name, path, url: '/attachments/' + folderFor(story) + '/' + name, size: bytes.length };
    },
    createStory({ story, title, detail, branch, worktree, harness, repo, mode } = {}) {
      for (const [name, value] of Object.entries({ story, title, harness })) {
        if (typeof value !== 'string' || !value.trim()) throw new InputError(name + ' is required.');
      }
      return store.record({ story, type: 'create', key: randomUUID(), title, detail, branch, worktree, harness, repo, mode });
    },
    recordEvent(event) {
      const next = { ...event, key: event.key ?? randomUUID() };
      if (next.type !== 'create' && next.revision === undefined) next.revision = currentRevision(next.story);
      return store.record(next);
    },
    async messages(story, worker) {
      const turns = store.history(story).filter(event => event.worker?.id === worker).reverse();
      if (!turns.length) throw new InputError('Worker not found.', 404);
      const current = store.snapshot().find(item => item.id === story);
      const starts = turns.filter(event => event.type === 'turn-started').map(event => ({ at: event.at, log: event.worker.turn?.log }));
      const session = turns.findLast(event => event.worker.session)?.worker.session;
      const running = current?.worker?.id === worker && Boolean(current.worker.turn);
      const said = starts.length && workerSaid ? await workerSaid({ harness: current?.harness, session, starts, running, logs: join(home, 'workers') }) : [];
      return { running, turns: said };
    },
    startServer(port = 0) {
      const clients = new Set();
      let last = '';
      const timelines = new Map();
      const timelineFor = story => {
        const cached = timelines.get(story.id);
        const pending = Boolean(story.pendingDecision);
        if (cached?.revision !== story.revision || cached?.pending !== pending) {
          let timeline = null;
          let health = null;
          try {
            const history = store.history(story.id);
            timeline = timelineOf(history);
            health = diagnose(story, history);
          } catch {}
          timelines.set(story.id, { revision: story.revision, pending, timeline, health });
        }
        const { timeline, health } = timelines.get(story.id);
        return { timeline, workerHealth: healthMessage(health) };
      };
      const shown = () => {
        const list = store.snapshot();
        for (const id of timelines.keys()) if (!list.some(story => story.id === id)) timelines.delete(id);
        return list.map(story => {
          const ran = story.worker && workerRan?.(story);
          return { ...(ran ? { ...story, worker: { ...story.worker, ran } } : story), ...annotate?.(story), ...timelineFor(story) };
        });
      };
      const frame = () => JSON.stringify({ at: new Date().toISOString(), stories: shown() });
      const tick = setInterval(() => {
        if (!clients.size) return;
        const next = frame();
        const changed = next.slice(next.indexOf(',"stories"')) !== last;
        if (changed) last = next.slice(next.indexOf(',"stories"'));
        for (const client of clients) client.write(changed ? 'event: stories\ndata: ' + next + '\n\n' : 'event: beat\ndata: {}\n\n');
      }, 1000);

      const server = createServer(async (request, response) => {
        const port = server.address().port;
        const origin = 'http://' + host + ':' + port;
        const allowed = new Set([origin, 'http://localhost:' + port]);
        const fromConsole = request => { if (!allowed.has('http://' + request.headers.host)) throw new InputError('This is shown only in the console.', 403); };
        try {
          const path = new URL(request.url, origin).pathname;
          if (request.method === 'GET' && assets.has(path)) {
            const [body, type] = assets.get(path);
            send(response, 200, body, type);
          } else if (request.method === 'GET' && path === '/api/stories') {
            send(response, 200, shown());
          } else if (request.method === 'GET' && path === '/api/media') {
            const query = new URL(request.url, origin).searchParams;
            await sendMedia(request, response, store.artifact(query.get('story'), query.get('id')), query.get('current') === '1');
          } else if (request.method === 'GET' && path === '/api/history') {
            const id = new URL(request.url, origin).searchParams.get('story');
            const plans = new Map(store.planVersions(id).map(version => [version.seq, version.text]));
            send(response, 200, store.history(id).map(event => plans.has(event.seq) ? { ...event, plan: plans.get(event.seq) } : event));
          } else if (request.method === 'GET' && path === '/api/message') {
            fromConsole(request);
            const query = new URL(request.url, origin).searchParams;
            send(response, 200, await service.messages(query.get('story'), query.get('worker')));
          } else if (request.method === 'GET' && path === '/api/diff') {
            fromConsole(request);
            const id = new URL(request.url, origin).searchParams.get('story');
            const list = store.snapshot();
            const story = list.find(item => item.id === id);
            if (!story) throw new InputError('Story not found.', 404);
            send(response, 200, await storyDiff(story, list.filter(item => item !== story)));
          } else if (request.method === 'GET' && path === '/api/clear/preview') {
            send(response, 200, await clearer.preview(new URL(request.url, origin).searchParams.get('story')));
          } else if (request.method === 'POST' && path === '/api/clear') {
            if (!allowed.has(request.headers.origin)) throw new InputError('Clear requests must come from the console.', 403);
            const stories = (await readJson(request))?.stories;
            if (!Array.isArray(stories) || !stories.every(story => typeof story === 'string')) throw new InputError('Send stories as a list of story IDs.');
            send(response, 200, { results: await clearer.clear(stories) });
          } else if (request.method === 'GET' && path === '/api/meta') {
            send(response, 200, { roles, phases, columns: lanes(phases, 2), ...modelPlan?.() });
          } else if (request.method === 'GET' && path === '/events') {
            response.writeHead(200, { 'Content-Type': 'text/event-stream', ...security, Connection: 'keep-alive' });
            response.write('retry: 2000\nevent: stories\ndata: ' + frame() + '\n\n');
            clients.add(response);
            request.on('close', () => clients.delete(response));
          } else if (request.method === 'POST' && path === '/api/decision') {
            if (!allowed.has(request.headers.origin)) throw new InputError('Decisions must come from the console.', 403);
            const event = await readJson(request);
            if (event?.type !== 'checks-seen' && !humanDecisions.has(event?.type)) throw new InputError('Only human decisions are accepted here.', 403);
            if (event.type === 'approve' || event.type === 'plan-feedback') {
              const current = store.snapshot().find(item => item.id === event.story);
              if (!Number.isSafeInteger(event.planSeq) || current?.planSeq !== event.planSeq) {
                throw new InputError('The plan changed. Review the current plan before sending your decision.', 409);
              }
              event.revision = current.revision;
              delete event.planSeq;
            }
            const recorded = service.recordEvent(event);
            if (event.type !== 'checks-seen') notify(event.story, recorded, event.type);
            send(response, 200, recorded);
          } else if (request.method === 'POST' && path === '/api/deliver') {
            if (!allowed.has(request.headers.origin)) throw new InputError('Delivery requests must come from this machine.', 403);
            const reply = await service.deliverPending((await readJson(request))?.story);
            send(response, reply.told === 'queued' ? 202 : 200, reply);
          } else if (request.method === 'POST' && path === '/api/worker/start') {
            if (!allowed.has(request.headers.origin)) throw new InputError('Start requests must come from this machine.', 403);
            if (!onStartWorker) throw new InputError('This Command Center cannot start workers.', 404);
            const body = await readBody(request, 1024 * 1024, 'Kickoff prompt exceeds 1 MiB.');
            let input;
            try { input = JSON.parse(body.toString('utf8')); } catch { throw new InputError('Expected valid JSON.'); }
            const started = await onStartWorker(input ?? {});
            send(response, started?.queued ? 202 : 200, started);
          } else if (request.method === 'POST' && path === '/api/attachment') {
            if (!allowed.has(request.headers.origin)) throw new InputError('Attachments must come from the console.', 403);
            const story = new URL(request.url, origin).searchParams.get('story') ?? '';
            const bytes = await readBody(request, 10 * 1024 * 1024, 'Screenshot exceeds 10 MiB.');
            send(response, 200, service.saveAttachment(story, bytes));
          } else if (request.method === 'GET' && /^\/attachments\/(?:~[a-f0-9]{64}|[\w-]+)\/[\w-]+\.(png|jpg|webp)$/.test(path)) {
            const [, , folder, name] = path.split('/');
            const file = join(attachmentRoot, folder, name);
            if (!existsSync(file)) throw new InputError('Route not found.', 404);
            send(response, 200, readFileSync(file), images[name.split('.').pop()].type);
          } else {
            send(response, 404, { error: 'Route not found.' });
          }
        } catch (error) {
          send(response, error.status ?? 500, { error: error instanceof InputError || error.expose ? error.message : 'The store could not complete the request.' });
        }
      });

      return new Promise((resolve, reject) => {
        server.once('error', error => {
          clearInterval(tick);
          reject(error);
        });
        server.listen(port, host, () => resolve({
          url: 'http://' + host + ':' + server.address().port + '/',
          close: () => new Promise(done => {
            clearInterval(tick);
            for (const client of clients) client.end();
            server.close(done);
          }),
        }));
      });
    },
    close: () => { if (!closed) store.close(); closed = true; },
  };
  return service;
}
