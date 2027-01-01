import { readFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { row } from '../adapters/harnesses.mjs';
import { harnessKey, phases } from '../mission-console/roles.mjs';
import { wakes as wakeTypes, workerPhases } from '../mission-console/store.mjs';
import { readProfile } from '../mission-console/profile.mjs';
import { route, startFailure } from './router.mjs';
import { isAlive, stallOf, waitsOnSomebody } from './supervisor.mjs';

const decisions = new Set(['answer', 'approve', 'plan-feedback', 'comparison-choice', 'request-cleanup']);
const notice = 'action-jarvis-';
const noNewsTurn = 'No-news turn. ';
const intakeGrace = 12;
const notDelivered = "The Command Center could not deliver the owner's ";
const choices = ['Done - Jarvis can run again', 'Hold - not now'];
const seen = ['Seen - nothing more to do', 'Seen - I will follow up myself'];
const reasons = {
  'turn-ended': 'a worker turn needs a look',
  answer: 'the owner answered',
  question: 'a question was asked',
  'release-worker': 'the worker was released',
  blocked: 'the story is blocked',
};

const why = event => (event.type === 'handoff' ? 'handed off to ' + (phases[event.phase]?.[1] ?? event.phase).toLowerCase()
  : reasons[event.type] ?? event.type.replace(/-/g, ' '));

function lines(file) {
  try {
    return readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(line => line.trim()).slice(-20);
  } catch {
    return [];
  }
}

export const commandLine = story => {
  try {
    return row(story.harness).workers === 'command-line';
  } catch {
    return false;
  }
};

export const sentence = text => text + (text.endsWith('.') ? '' : '.');

export function createCoordinator({ service, launch, adapters, kickoff, startRole, busy = () => false, quietMs = 10000, alive = isAlive,
  bootedAt = Date.now() - uptime() * 1000, log = console.error }) {
  const waking = new Set();
  const owned = new Set();
  const wakes = new Set();
  const unattended = new Set();
  const owed = new Set();
  const failed = new Map();
  const reported = new Set();
  const refused = new Set();
  let stopped = false;
  const find = id => service.snapshot().find(story => story.id === id);

  function record(event) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return service.recordEvent({ ...event });
      } catch (error) {
        if (attempt === 2 || error.status !== 409 || !/Story changed/.test(error.message)) throw error;
      }
    }
  }

  const answered = (story, event) => event.type === 'answer' && story.questions.find(question => question.id === event.question && question.id.startsWith(notice))?.answer;
  const held = (story, event) => /^Hold/.test(answered(story, event)) || (story.phase === 'closed' && Boolean(answered(story, event)));

  function needs(story, pending) {
    if (story.phase === 'closed' || !commandLine(story) || releasing(story)) return [];
    if (waking.has(story.id) || story.jarvis?.turn || story.jarvis?.waking || busy(story.id)) return [];
    if (story.questions.some(question => question.id.startsWith(notice) && !question.answer && !question.withdrawn)) return [];
    const news = pending.filter(event => event.story === story.id && !held(story, event) && (failed.has(event.seq) ||
      (!['create', 'approve'].includes(event.type) && (!story.worker || !decisions.has(event.type) || answered(story, event)))));
    const forJarvis = event => failed.has(event.seq) || (event.type === 'turn-ended' && !superseded(story, event)) || answered(story, event) ||
      (event.type === 'pr-observed' && (event.feedback === true || event.conflict === true || ['merged', 'closed'].includes(event.observation?.status) ||
        (event.url !== undefined && event.observation?.status === 'failed') ||
        (event.phase === 'ci' && event.observation?.status === 'failed')));
    if (story.worker && (story.worker.turn || !unhandled(story, news).some(forJarvis))) return [];
    return news;
  }

  const superseded = (story, event) => (event.worker.id !== story.worker.id && stallOf(event, event.worker.id)) || (stallOf(event, story.worker.id) &&
    service.store.history(story.id).some(later => later.seq > event.seq && later.type === 'turn-started' && later.worker?.id === story.worker.id));

  const unhandled = (story, news) => news.filter(event => event.seq > (story.jarvis?.handled ?? 0) || owed.has(event.seq) || failed.has(event.seq));

  function ask(id, seq, what, prompt) {
    const text = what.replace(/[\s.]+$/, '').slice(0, 2000);
    try {
      const closed = find(id)?.phase === 'closed';
      record({ story: id, type: 'question', question: notice + seq, by: 'jarvis', recommended: 0, options: closed ? seen : choices,
        prompt: prompt ?? (closed ? 'Action for you: Jarvis failed on ' + id + ' after it closed: ' + text + '. The story stays closed and Jarvis will not run for it again. Check the log, then choose Seen.'
          : 'Action for you: Jarvis could not run for ' + id + ': ' + text + '. Then choose Done.') });
    } catch (error) {
      log('The Jarvis failure on ' + id + ' could not be put to the owner (' + error.message + ').');
    }
  }

  function released(story) {
    if (story.worker) return;
    const history = service.store.history(story.id).filter(event => event.revision <= story.revision).sort((a, b) => a.seq - b.seq);
    const at = history.findLastIndex(event => event.type === 'release-worker');
    const turn = history[at]?.worker?.turn;
    if (turn && alive(turn.pid) && Date.parse(turn.at) >= bootedAt && Date.now() - Date.parse(history[at].at) < quietMs * intakeGrace) {
      return { worker: history[at].worker.id, since: history.slice(at + 1) };
    }
  }

  const releasing = story => Boolean(released(story)?.since.every(event => owns(story, event)));

  function turnRunning(story) {
    const found = released(story);
    return Boolean(found) && !found.since.some(event => event.type === 'turn-ended' && event.worker?.id === found.worker);
  }

  function tracker(story) {
    try {
      return readProfile()?.repos?.[story.repo]?.readiness?.tracker;
    } catch {
      return undefined;
    }
  }

  const asked = (id, own) => id + ':' + Math.max(0, ...own.map(event => event.seq));

  function routed(story, pending) {
    const own = pending.filter(event => event.story === story.id && !held(story, event));
    if (!startRole || refused.has(asked(story.id, own))) return { action: 'jarvis', own };
    return { ...route({ story, history: service.store.history(story.id), pending: own, tracker: tracker(story), failed, releasing: turnRunning(story) }), own };
  }

  function acknowledge(events) {
    for (const event of events) {
      owed.delete(event.seq);
      service.ack(event.seq);
    }
  }

  async function staff(id, own) {
    waking.add(id);
    const story = find(id);
    try {
      await startRole(story);
      if (!stopped) acknowledge(own);
    } catch (error) {
      if (stopped) return;
      refused.add(asked(id, own));
      const worker = find(id)?.worker;
      try {
        record({ story: id, type: 'activity', by: 'jarvis', ...(worker ? { assignment: worker.id } : {}),
          detail: (startFailure + ' the ' + (phases[story.phase]?.[1] ?? story.phase).toLowerCase() + ' worker: ' + sentence(String(error.message))).slice(0, 3900) });
      } catch (failure) {
        log('The failed start on ' + id + ' could not be recorded (' + failure.message + ').');
      }
    } finally {
      waking.delete(id);
    }
  }

  function handle(story, { action, own }) {
    if (action === 'jarvis') return false;
    if (action === 'acknowledge') acknowledge(own);
    if (action === 'start') staff(story.id, own);
    if (action === 'merge') {
      record({ story: story.id, type: 'merged', by: 'jarvis', detail: 'Hawkeye observed the merge of ' + story.pr + ' at ' + story.prObservation.head + '.' });
      if (find(story.id).phase === 'retro') staff(story.id, own);
      else acknowledge(own);
    }
    return true;
  }

  const unstaffed = (story, pending) => commandLine(story) && !releasing(story) && workerPhases.has(story.phase) && !['ci', 'lessons'].includes(story.phase) && !story.worker && !story.blocked &&
    !story.cleanup && !waking.has(story.id) && !story.jarvis?.turn && !story.jarvis?.waking && !busy(story.id) &&
    story.questions.every(question => question.answer || question.withdrawn) && !pending.some(event => event.story === story.id && event.type === 'approve');

  const owns = (story, event) => event.by === 'jarvis' || event.type.startsWith('jarvis-') || answered(story, event);

  function stalled(story) {
    if (!commandLine(story) || !story.worker || story.worker.turn || waitsOnSomebody(story) || waking.has(story.id) || story.jarvis?.turn ||
      story.jarvis?.waking || busy(story.id)) return;
    const history = service.store.history(story.id).sort((a, b) => a.seq - b.seq);
    const latest = history.findLast(event => !owns(story, event) && (wakeTypes.has(event.type) || ['turn-started', 'turn-ended'].includes(event.type)));
    if (!latest || !stallOf(latest, story.worker.id)) return;
    const after = history.filter(event => event.seq > latest.seq);
    const again = history.some(event => event.seq < latest.seq && stallOf(event, story.worker.id));
    if (!again && !after.some(event => event.type === 'jarvis-turn-ended')) return;
    if (after.some(event => held(story, event))) return;
    return history.at(-1).seq;
  }

  function stuck(story) {
    const history = service.store.history(story.id).sort((a, b) => a.seq - b.seq);
    const own = event => owns(story, event);
    const since = history.slice(history.findLastIndex(event => !own(event)) + 1);
    if (since.some(event => held(story, event))) return;
    const attended = since.some(event => event.type === 'jarvis-turn-ended' && event.detail?.startsWith(noNewsTurn));
    if (!attended) return wake(story, []);
    ask(story.id, history.at(-1).seq, '', 'Action for you: nobody is working on ' + story.id + ' in ' + story.phase +
      ", and Jarvis's turn did not staff it. Start a worker or tell Jarvis what to do, then choose Done.");
  }

  function told(story, text, fallback, turn) {
    let known;
    try { known = row(story.harness).explain?.(text); } catch {}
    return known ? known.reason + '. ' + (story.phase === 'closed' ? 'See ' + turn.log : known.next) : fallback;
  }

  function end(id, outcome, code, detail, what) {
    let ended;
    try {
      ended = record({ story: id, type: 'jarvis-turn-ended', outcome, code, detail: (unattended.delete(id) ? noNewsTurn : '') + detail });
    } catch (error) {
      log('The end of a Jarvis turn on ' + id + ' could not be recorded (' + error.message + ').');
      return;
    }
    if (outcome !== 'ended') ask(id, ended.seq, what);
  }

  function worked(id) {
    let recorded = false;
    for (const event of service.store.history(id)) {
      if (event.type === 'jarvis-turn-started') return recorded;
      if (event.by === 'jarvis' && !(event.type === 'activity' && event.detail?.startsWith(notDelivered))) recorded = true;
    }
    return false;
  }

  function finish(id, pid, code, gone = false) {
    if (stopped) return;
    try {
      settle(id, pid, code, gone);
    } catch (error) {
      log('The end of a Jarvis turn on ' + id + ' could not be checked (' + error.message + ').');
    }
  }

  function settle(id, pid, exit, gone) {
    const signal = exit?.signal;
    const code = signal ? null : exit;
    const story = find(id);
    const turn = story?.jarvis?.turn;
    if (!turn || turn.pid !== pid) return;
    const outcome = signal ? 'failed' : code === 0 || (gone && worked(id)) ? 'ended' : code === null ? 'lost' : 'failed';
    const tail = lines(turn.log);
    const last = tail.at(-1);
    const detail = outcome === 'ended' ? 'Jarvis ended its turn.'
      : outcome === 'failed' ? 'Jarvis turn failed (' + (signal ? 'signal ' + signal : 'exit code ' + code) + ').' : 'Jarvis turn is no longer running, and how it ended is not known.';
    const fallback = outcome === 'failed'
      ? 'Jarvis stopped with an error' + (last ? ': ' + last : '') + '. See ' + turn.log
      : 'Jarvis stopped, and how its turn ended is not known. See ' + turn.log;
    end(id, outcome, code, detail + (last && outcome !== 'ended' ? '\n' + last : '') + '\nSee ' + turn.log + '.', told(story, last ?? '', fallback, turn));
  }

  function follow(id, pid, ended) {
    const key = id + ':' + pid;
    owned.add(key);
    ended.then(code => {
      owned.delete(key);
      finish(id, pid, code);
    });
  }

  async function wake(story, news) {
    const id = story.id;
    waking.add(id);
    try {
      if (!news.length) unattended.add(id);
      record({ story: id, type: 'jarvis-woken', handled: news.length ? Math.max(...news.map(event => event.seq)) : story.jarvis?.handled ?? 0 });
      const carried = news.map(event => (failed.has(event.seq) ? { ...event, reason: failed.get(event.seq) } : event));
      for (const event of news) {
        owed.delete(event.seq);
        failed.delete(event.seq);
      }
      const resumed = Boolean(story.jarvis?.session && story.jarvis.lastTurn?.outcome === 'ended');
      const prompt = kickoff(story, carried, { resumed });
      let tracked = false;
      const onTurn = ({ session, pid, log: file, ended }) => {
        tracked = true;
        try {
          record({ story: id, type: 'jarvis-turn-started', session: session ?? story.jarvis?.session, pid, log: file });
        } catch (error) {
          log('A Jarvis turn on ' + id + ' is running but could not be recorded (' + error.message + ').');
          return;
        }
        follow(id, pid, ended);
      };
      try {
        if (resumed) {
          const adapter = adapters.get(harnessKey(story.harness));
          if (!adapter) throw new Error(story.harness + ' has no adapter to resume the Jarvis session.');
          await adapter.messageWorker({ session: story.jarvis.session, worktree: story.worktree, prompt, phase: 'coordinator' }, { onTurn });
        } else {
          await launch({ harness: story.harness, worktree: story.worktree, prompt, phase: 'coordinator' }, { onTurn });
        }
      } catch (error) {
        if (tracked) return;
        const message = String(error.message ?? error);
        end(id, 'failed', undefined, 'Jarvis could not start.\n' + message,
          told(story, message, 'Jarvis stopped with an error: ' + message.replace(/\s*\n\s*/g, ' ')));
      }
    } catch (error) {
      unattended.delete(id);
      log('Jarvis could not be woken for ' + id + ' (' + error.message + ').');
    } finally {
      waking.delete(id);
    }
  }

  function reconcile(story) {
    const jarvis = story.jarvis;
    if (jarvis?.waking && !jarvis.turn && !waking.has(story.id)) {
      end(story.id, 'lost', null, 'The Command Center stopped after waking Jarvis and before its turn started.',
        'the Command Center stopped before Jarvis started. Make sure the Command Center is running');
      return;
    }
    const turn = jarvis?.turn;
    const key = story.id + ':' + turn?.pid;
    if (!turn || owned.has(key)) return;
    if (alive(turn.pid) && Date.parse(turn.at) >= bootedAt) return;
    finish(story.id, turn.pid, null, true);
  }

  const coordinator = {
    notices(id, seqs) {
      const story = find(id);
      const history = service.store.history(id);
      return seqs.filter(seq => answered(story, history.find(event => event.seq === seq) ?? {}));
    },
    waiting(story) {
      let news;
      try {
        const pending = service.store.pendingFor(story.id);
        news = unhandled(story, needs(story, pending));
        if (news.length && routed(story, pending).action !== 'jarvis') return undefined;
      } catch {
        return undefined;
      }
      if (!news.length) return undefined;
      return { since: news[0].at, why: news.some(event => failed.has(event.seq)) ? 'a decision could not be delivered' : why(news.at(-1)) };
    },
    check() {
      if (stopped) return;
      const pending = service.pending();
      for (const story of service.snapshot()) {
        if (!commandLine(story)) continue;
        for (const event of pending) if (event.story === story.id && held(story, event)) service.ack(event.seq);
        reconcile(story);
      }
      for (const story of service.snapshot()) {
        const news = needs(story, pending);
        const intake = ['scout', 'planning'].includes(story.phase) && !news.length && !service.store.history(story.id).some(event => event.type === 'assign-worker');
        const urgent = news.some(event => failed.has(event.seq));
        if (!urgent && Date.now() - Date.parse(story.updatedAt) < (intake ? quietMs * intakeGrace : quietMs)) continue;
        const handled = unhandled(story, news).length;
        try {
          if (handled && handle(story, routed(story, pending))) continue;
        } catch (error) {
          log('The handoff on ' + story.id + ' could not be routed (' + error.message + ').');
        }
        const stall = handled ? undefined : stalled(story);
        if (!handled && !stall && !unstaffed(story, pending)) continue;
        const pendingWake = handled ? wake(story, news) : stall ? ask(story.id, stall, '', 'Action for you: the ' + story.worker.role + ' on ' + story.id +
          ' ended its turn in ' + story.phase + ' without a phase change and is still assigned, and Jarvis did not move it.' +
          ' Tell the worker what to do, or start another, then choose Done.') : stuck(story);
        if (!pendingWake) continue;
        wakes.add(pendingWake);
        pendingWake.finally(() => wakes.delete(pendingWake));
      }
    },
    owe(id, seqs) {
      for (const seq of seqs) owed.add(seq);
    },
    nudge() {
      setImmediate(safely);
    },
    undelivered({ story, seqs, assignment, reason }) {
      const fresh = seqs.filter(seq => !reported.has(assignment + ':' + seq));
      if (!fresh.length) return;
      for (const seq of fresh) {
        reported.add(assignment + ':' + seq);
        failed.set(seq, reason);
      }
      try {
        const history = service.store.history(story);
        const types = new Set(fresh.map(seq => history.find(event => event.seq === seq)?.type));
        record({ story, type: 'activity', assignment, by: 'jarvis', detail: (notDelivered + [...types].join(', ') +
          ' (event seq ' + fresh.join(', ') + ') to this worker: ' + sentence(reason) + ' It stays pending, and Jarvis is being woken.').slice(0, 3900) });
      } catch (error) {
        log('The failed delivery on ' + story + ' could not be recorded (' + error.message + ').');
      }
      coordinator.nudge();
    },
    start(pollMs = 5000) {
      safely();
      const timer = setInterval(safely, pollMs);
      timer.unref();
      return async () => {
        stopped = true;
        clearInterval(timer);
        await Promise.allSettled([...wakes]);
      };
    },
  };
  function safely() {
    try {
      coordinator.check();
    } catch (error) {
      log('Stories waiting on Jarvis could not be checked (' + error.message + ').');
    }
  }
  return coordinator;
}
