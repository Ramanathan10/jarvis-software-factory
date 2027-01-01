import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { row } from '../adapters/harnesses.mjs';
import { backgroundEvents, workerPhases } from '../mission-console/store.mjs';
import { watchOnce } from '../mission-console/watcher.mjs';
import { waitsOnSomebody } from './supervisor.mjs';

const notice = 'action-jarvis-';
const choices = ['Done - Jarvis can run again', 'Hold - not now'];

export const inApp = story => {
  try {
    return row(story.harness).workers === 'in-app';
  } catch {
    return false;
  }
};

const minutes = ms => Math.max(1, Math.round(ms / 60000));

function observed(wake) {
  const facts = [wake.status, wake.feedback && 'new review feedback', wake.conflict && 'a merge conflict'].filter(Boolean);
  return 'Hawkeye observed ' + (wake.url ? 'the lesson pull request ' + wake.url : 'the pull request') + ' on story ' + wake.story +
    ' (event seq ' + wake.seq + ')' + (facts.length ? ': ' + facts.join(', ') : '') + '. Read the pending events and act on it as the Jarvis runbook says.';
}

const activeSends = new WeakMap();

export function createInAppWatch({ service, wake, notifyDecision, observe = watchOnce, watchSeconds = 30, pollMs = 5000, queuedMs = 5000, quietMs = 60000, askMs = 300000,
  stallMs = 1800000, now = Date.now, log = console.error, busy: startBusy = true, file }) {
  if (!activeSends.has(service)) activeSends.set(service, new Set());
  const sending = activeSends.get(service);
  const told = new Map();
  const remembered = entry => entry && typeof entry === 'object' && Number.isFinite(entry.revision) && Number.isFinite(entry.at) &&
    Number.isFinite(new Date(entry.at).getTime());
  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        for (const [id, entry] of Object.entries(saved)) if (remembered(entry)) told.set(id, entry);
      }
    } catch {}
  }
  const save = () => {
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(told)));
      renameSync(file + '.tmp', file);
    } catch (error) {
      log('The in-app wake record could not be saved (' + error.message + ').');
    }
  };
  const forget = id => {
    if (told.delete(id)) save();
  };
  const raised = story => ' Raised at story revision ' + story.revision + ', sent ' + new Date(now()).toISOString() + '.';
  let warning;
  let looking;
  let chatBusy = startBusy;
  let since = startBusy ? now() : 0;
  let stretch = startBusy ? since : undefined;
  let flip;
  let carded = new Set();
  let unheard = [];

  const pastBound = () => chatBusy && now() - since >= stallMs;

  function mark() {
    if (!chatBusy) {
      flip = { was: { since, stretch }, count: 0, landed: false };
      chatBusy = true;
      since = now();
      stretch ??= since;
    }
    const own = flip;
    if (own) own.count++;
    return delivered => {
      if (!own) return;
      own.count--;
      if (delivered) own.landed = true;
      if (own.count > 0) return;
      if (flip === own) {
        flip = undefined;
        if (!own.landed) {
          chatBusy = false;
          ({ since, stretch } = own.was);
        }
      }
    };
  }

  const holdAnswer = (story, event) => event.type === 'answer' && String(event.question).startsWith(notice) &&
    /^Hold/.test(story.questions.find(question => question.id === event.question)?.answer ?? '');

  function held(story) {
    const history = service.store.history(story.id).sort((a, b) => a.seq - b.seq);
    const at = history.findLastIndex(event => holdAnswer(story, event));
    return at >= 0 && history.slice(at + 1).every(event => event.by === 'jarvis' || backgroundEvents.has(event.type));
  }

  const unmoved = (story, entry) => Boolean(entry) && (entry.revision === story.revision || (entry.revision < story.revision &&
    service.store.history(story.id).filter(event => event.revision > entry.revision && backgroundEvents.has(event.type)).length === story.revision - entry.revision));

  const activeAt = story => Date.parse(story.events?.find(event => !backgroundEvents.has(event.type))?.at ?? story.updatedAt);

  const unstaffed = (story, pending) => workerPhases.has(story.phase) && !['ci', 'lessons'].includes(story.phase) && !story.worker &&
    !story.blocked && !story.cleanup && story.questions.every(question => question.answer || question.withdrawn) &&
    !pending.some(event => event.story === story.id && event.type === 'approve');

  const stalled = story => Boolean(story.worker) && !waitsOnSomebody(story);

  async function send(story, why, text) {
    told.set(story.id, { revision: story.revision, at: now(), why, asked: false });
    save();
    const settle = mark();
    try {
      await wake({ story: story.id, text: text + raised(story) + ' If the handover shows a later revision, this message is stale: ignore it, unless only merged-checks or checks-seen moved it.' });
      settle(true);
    } catch (error) {
      settle(false);
      forget(story.id);
      log('Jarvis could not be woken for ' + story.id + ' (' + error.message + ').');
    }
  }

  function ask(story, prior) {
    prior.asked = true;
    save();
    put(story, 'Action for you: nobody is working on ' + story.id + ' in ' + story.phase +
      ', and Jarvis did not staff it. Start a worker or tell Jarvis what to do, then choose Done.');
  }

  function bound(story) {
    if (put(story, 'Action for you: nobody is working on ' + story.id + ' in ' + story.phase + ', and the Jarvis chat has been busy for ' +
      minutes(now() - stretch) + ' minutes with no idle, so it has not been told. Start a worker or tell Jarvis what to do, then choose Done.')) carded.add(story.id);
  }

  function put(story, prompt) {
    try {
      service.recordEvent({ story: story.id, type: 'question', question: notice + service.store.history(story.id).reduce((top, event) => Math.max(top, event.seq), 0),
        by: 'jarvis', recommended: 0, options: choices, prompt });
      return true;
    } catch (error) {
      log('The unstaffed story ' + story.id + ' could not be put to the owner (' + error.message + ').');
      return false;
    }
  }

  async function decide(story, events, manual) {
    const batch = [];
    const accepted = [];
    const busy = [];
    for (const event of events) {
      if (holdAnswer(story, event)) continue;
      if (sending.has(event.seq)) {
        busy.push(event.seq);
        continue;
      }
      const attempt = service.store.reserveWake(event.seq, now(), manual);
      if (attempt) batch.push({ ...event, attempt });
      else if (service.store.delivery(event.seq)?.state === 'sent') accepted.push(event.seq);
    }
    if (!batch.length) {
      if (busy.length) return { told: 'nobody', reason: 'Delivery of event ' + busy.join(', ') + ' is already in progress.' };
      return accepted.length ? { told: 'nobody', reason: 'Jarvis already accepted event ' + accepted.join(', ') + ' on ' + story.id +
        ', so nothing was sent again. Ask Jarvis in chat to read the pending decision.' } : 'coordinator';
    }
    for (const { seq } of batch) sending.add(seq);
    const settle = mark();
    try {
      await notifyDecision({ story: story.id, session: story.worker?.session,
        seqs: batch.map(event => event.seq), types: [...new Set(batch.map(event => event.type))] });
      settle(true);
    } catch (error) {
      settle(false);
      for (const { seq, attempt } of batch) service.store.finishWake(seq, attempt, now() + Math.min(60000, 1000 * 2 ** (attempt - 1)));
      log('Jarvis could not be told about the decision on ' + story.id + ' (' + error.message + ').');
      return 'nobody';
    } finally {
      for (const { seq } of batch) sending.delete(seq);
    }
    for (const { seq, attempt } of batch) service.store.finishWake(seq, attempt);
    return 'coordinator';
  }

  const poll = reconnecting => watch.check(reconnecting).catch(error => log('In-app stories could not be checked (' + error.message + ').'));

  const watch = {
    warning() {
      const messages = new Set();
      if (warning) messages.add(warning);
      if (pastBound()) {
        const ids = service.snapshot().map(story => story.id).filter(id => carded.has(id) || unheard.includes(id));
        if (ids.length) messages.add('The Jarvis chat has been busy for ' + minutes(now() - stretch) +
          ' minutes with no idle, so it has not been told about ' + ids.join(', ') + '.');
      }
      if (notifyDecision) for (const event of service.pending()) {
        if (event.type === 'pr-observed') continue;
        const delivery = service.store.delivery(event.seq);
        if (delivery?.state !== 'failed') continue;
        messages.add('Jarvis did not receive the decision on ' + event.story + ' (event ' + event.seq + '). ' +
          (delivery.attempts >= 3 ? 'Ask Jarvis in chat to read the pending decision and resume the story.' : 'Retrying automatically.'));
      }
      return [...messages].join(' ') || undefined;
    },
    queued({ story, seq }) {
      const current = service.snapshot().find(item => item.id === story);
      if (current && inApp(current)) service.store.queueWake(seq, now() + queuedMs);
    },
    decision({ story, seqs }) {
      const current = service.snapshot().find(item => item.id === story);
      if (!current || !inApp(current)) return 'nobody';
      return decide(current, service.store.pendingFor(story).filter(event => seqs.includes(event.seq)), true);
    },
    holds(id, seqs) {
      const story = service.snapshot().find(item => item.id === id);
      if (!story) return false;
      const history = service.store.history(id);
      return seqs.length > 0 && seqs.every(seq => holdAnswer(story, history.find(event => event.seq === seq) ?? {}));
    },
    waiting(story) {
      const prior = told.get(story.id);
      return unmoved(story, prior) ? { since: new Date(prior.at).toISOString(), why: prior.why } : undefined;
    },
    async check(reconnecting = false) {
      const pending = service.pending();
      const sends = [];
      const noticed = [];
      const stories = service.snapshot();
      for (const id of [...told.keys()]) if (!stories.some(story => story.id === id)) forget(id);
      for (const story of stories) {
        if (!inApp(story)) {
          forget(story.id);
          continue;
        }
        for (const event of pending) if (event.story === story.id && holdAnswer(story, event)) service.ack(event.seq);
        if (notifyDecision) {
          const retries = pending.filter(event => {
            if (event.story !== story.id || event.type === 'pr-observed') return false;
            if (event.type === 'approve' && (story.phase !== 'testing' || story.worker || story.cleanup || story.blocked ||
              service.store.history(story.id).some(later => later.seq > event.seq && (later.type === 'assign-worker' || later.phase !== 'testing')))) return false;
            const delivery = service.store.delivery(event.seq);
            if (!delivery) return reconnecting && event.type === 'approve';
            return delivery.state !== 'sent' && delivery.retryAt <= now();
          });
          if (retries.length) sends.push(decide(story, retries, false));
        }
        if (story.phase === 'closed') {
          forget(story.id);
          continue;
        }
        const prior = unmoved(story, told.get(story.id)) ? told.get(story.id) : undefined;
        if (!prior) forget(story.id);
        const quiet = now() - activeAt(story);
        if (unstaffed(story, pending)) {
          if (prior) {
            if (!prior.asked && now() - prior.at >= askMs) ask(story, prior);
          } else if (quiet >= quietMs && !held(story)) {
            if (chatBusy) {
              if (pastBound() && !carded.has(story.id)) bound(story);
            } else sends.push(send(story, 'nobody is working on it', 'Story ' + story.id + ' is in ' + story.phase +
              ' with no worker assigned and nothing waiting on the owner. Read its handover and staff the phase as the Jarvis runbook says.'));
          }
        } else if (stalled(story) && !prior && quiet >= stallMs) {
          if (chatBusy) {
            if (pastBound()) noticed.push(story.id);
          } else sends.push(send(story, 'the worker has gone quiet', 'The ' + story.worker.role + ' on story ' + story.id + ' has recorded nothing for ' +
            minutes(quiet) + ' minutes in ' + story.phase + '. Check its session ' + (story.worker.session ?? '(none recorded)') +
            ': message it if it is idle, or release it and start another if it has stopped.'));
        }
      }
      unheard = noticed;
      await Promise.all(sends);
    },
    turnStarted() {
      flip = undefined;
      chatBusy = true;
      since = now();
      stretch ??= since;
    },
    chatIdle() {
      flip = undefined;
      chatBusy = false;
      stretch = undefined;
      carded = new Set();
      unheard = [];
    },
    idle(reconnecting = false) {
      watch.chatIdle();
      return poll(reconnecting);
    },
    async look(signal) {
      const failures = new Set();
      try {
        await observe(service.store, { signal, warn: text => failures.add(text) });
      } catch (error) {
        failures.add('Hawkeye could not observe pull requests (' + error.message + ').');
      }
      for (const story of service.snapshot()) {
        if (!inApp(story) || story.phase === 'closed' || story.cleanup) continue;
        const pending = service.store.pendingFor(story.id).filter(event => event.type === 'pr-observed' &&
          service.store.delivery(event.seq)?.state !== 'sent');
        if (!pending.length) continue;
        const history = service.store.history(story.id);
        const waiting = new Set(pending.map(event => event.seq));
        for (const event of pending) {
          if (signal?.aborted) return;
          const latest = history.find(item => item.type === 'pr-observed' && item.url === event.url &&
            (waiting.has(item.seq) || service.store.delivery(item.seq)?.state === 'sent'));
          if (latest.seq !== event.seq || sending.has(event.seq)) continue;
          const attempt = service.store.reserveWake(event.seq, now());
          if (!attempt) continue;
          sending.add(event.seq);
          const settle = mark();
          try {
            await wake({ story: story.id, text: observed({ ...event, status: event.observation.status }) + raised(story) });
            settle(true);
          } catch (error) {
            settle(false);
            service.store.finishWake(event.seq, attempt, now());
            failures.add('Jarvis could not be told about the pull request on ' + story.id + '. Retrying automatically.');
            log('Jarvis could not be told about the pull request on ' + story.id + ' (' + error.message + ').');
            continue;
          } finally {
            sending.delete(event.seq);
          }
          service.store.finishWake(event.seq, attempt);
        }
      }
      warning = failures.size ? [...failures].join(' ') : undefined;
    },
    start() {
      const watching = new AbortController();
      const observing = () => {
        looking ??= watch.look(watching.signal).finally(() => { looking = undefined; });
      };
      const timers = [setInterval(poll, pollMs)];
      if (watchSeconds) {
        timers.push(setInterval(observing, watchSeconds * 1000));
        observing();
      }
      for (const timer of timers) timer.unref();
      poll(true);
      return async () => {
        watching.abort();
        for (const timer of timers) clearInterval(timer);
        await looking;
      };
    },
  };
  return watch;
}
