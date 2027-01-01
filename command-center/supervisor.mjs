import { readFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { row } from '../adapters/harnesses.mjs';

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export const stallPrefix = 'Worker ended its turn without a phase change and is still assigned.';

export const waitsOnSomebody = story => story.questions.some(question => !question.answer && !question.withdrawn) || Boolean(story.blocked) || story.phase === 'ci' ||
  Boolean(story.cleanup) || Boolean(story.pendingDecision);

export const stallOf = (event, assignment) => event.type === 'turn-ended' && event.worker?.id === assignment && event.detail?.startsWith(stallPrefix);

export function turnVerdict({ code, signal, recorded, story, history = [] }) {
  if (code || signal) return { outcome: 'failed', wake: true };
  if (code === null && recorded === 0) return { outcome: 'lost', wake: true };
  if (!story?.worker) return { outcome: 'ended', wake: false };
  const assignment = story.worker.id;
  return { outcome: 'ended', wake: !waitsOnSomebody(story) && !history.some(event => stallOf(event, assignment)) };
}

const notTheWorker = new Set(['answer', 'approve', 'plan-feedback', 'comparison-choice', 'request-cleanup', 'pr-observed', 'turn-started', 'turn-ended', 'worker-session']);

function recordedSince(story, workerId) {
  let count = 0;
  for (const event of story.events) {
    if (event.type === 'turn-started') break;
    if (!notTheWorker.has(event.type) && !event.type.startsWith('jarvis-') && event.by !== 'jarvis' && (workerId === undefined || event.worker?.id === workerId)) count += 1;
  }
  return count;
}

function tail(file) {
  try {
    return readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-3).join('\n').slice(-600);
  } catch {
    return '';
  }
}

function describe(outcome, code, signal, recorded, file, stalled) {
  if (outcome === 'ended') return (stalled ? stallPrefix : 'Worker ended its turn.') + (recorded ? '' : ' It recorded nothing during the turn.');
  const what = outcome === 'failed'
    ? 'Worker turn failed' + (signal ? ' (signal ' + signal + ')' : code === null ? '' : ' (exit code ' + code + ')') + '.'
    : 'Worker turn is no longer running, and how it ended is not known.';
  const last = tail(file);
  return what + (last ? '\n' + last : '') + '\nSee ' + file + '.';
}

export function createSupervisor({ service, verdict = turnVerdict, alive = isAlive, bootedAt = Date.now() - uptime() * 1000, log = console.error }) {
  const owned = new Set();
  const handles = new Map();
  const halted = new Set();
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

  function fill(story) {
    const { worker } = story;
    let found;
    try {
      found = row(story.harness).sessionFrom?.(readFileSync(worker.turn.log, 'utf8'));
    } catch (error) {
      log('The session of a worker on ' + story.id + ' could not be read from its log (' + error.message + ').');
      return false;
    }
    if (!found) return undefined;
    try {
      record({ story: story.id, type: 'worker-session', assignment: worker.id, session: found });
    } catch (error) {
      log('The session of a worker on ' + story.id + ' was found in its log but could not be recorded (' + error.message + ').');
    }
    return found;
  }

  function finish(id, pid, exit) {
    const signal = exit?.signal;
    const code = signal ? null : exit;
    let story = find(id);
    const turn = story?.worker?.turn;
    const released = story?.releasedWorker;
    const stoppedHere = halted.delete(id + ':' + pid);
    if (released?.turn.pid === pid && turn?.pid !== pid) {
      if (stoppedHere) {
        try {
          record({ story: id, type: 'turn-ended', assignment: released.id, outcome: 'ended', wake: false, detail: 'Worker turn was stopped by the Command Center.\nSee ' + released.turn.log + '.' });
        } catch (error) {
          log('The end of a stopped worker turn on ' + id + ' could not be recorded (' + error.message + ').');
        }
        return;
      }
      const recorded = recordedSince(story, released.id);
      const { outcome } = verdict({ code, signal, recorded });
      try {
        record({ story: id, type: 'turn-ended', assignment: released.id, outcome, wake: Boolean(code || signal), code, signal, detail: describe(outcome, code, signal, recorded, released.turn.log) });
      } catch (error) {
        log('The end of a released worker turn on ' + id + ' could not be recorded (' + error.message + ').');
      }
      return;
    }
    if (!turn || turn.pid !== pid) return;
    let found;
    if (story.worker.session === undefined) {
      found = fill(story);
      story = find(id) ?? story;
    }
    const recorded = recordedSince(story);
    const { outcome, wake } = verdict({ code, signal, recorded, story, history: service.store.history(id) });
    const detail = describe(outcome, code, signal, recorded, turn.log, !waitsOnSomebody(story));
    try {
      record({ story: id, type: 'turn-ended', assignment: story.worker.id, outcome, wake, code, signal, detail });
    } catch (error) {
      log('The end of a worker turn on ' + id + ' could not be recorded (' + error.message + ').');
    }
    let after = find(id)?.worker;
    const stranded = () => after && after.id === story.worker.id && after.session === undefined && !after.turn;
    if (found && stranded()) {
      try {
        record({ story: id, type: 'worker-session', assignment: after.id, session: found });
      } catch (error) {
        log('The session of a worker on ' + id + ' could not be recorded after its turn ended (' + error.message + ').');
      }
      after = find(id)?.worker;
    }
    if (stranded()) {
      const reason = found
        ? 'ended with its session id ' + found + ' in the log, but it could not be recorded'
        : 'ended without reporting a session id';
      try {
        record({ story: id, type: 'release-worker', assignment: after.id, by: 'jarvis', detail: row(story.harness).name + ' ' + reason + '. See ' + turn.log + '.' });
      } catch (error) {
        log('The worker on ' + id + ' without a recorded session could not be released (' + error.message + ').');
      }
    }
  }

  const adopted = (id, turn) => turn && !owned.has(id + ':' + turn.pid) && Date.parse(turn.at) >= bootedAt && alive(turn.pid);
  const turnsOf = story => [story?.releasedWorker?.turn, story?.worker?.turn].filter(Boolean);
  const running = id => {
    if ([...owned].some(key => key.startsWith(id + ':'))) return true;
    for (const turn of turnsOf(find(id))) if (!adopted(id, turn)) finish(id, turn.pid, null);
    return turnsOf(find(id)).length > 0;
  };

  const waitingOn = id => {
    if (!running(id)) return undefined;
    const owner = [...owned].find(key => key.startsWith(id + ':'));
    if (owner) return Number(owner.slice(id.length + 1));
    return turnsOf(find(id))[0]?.pid;
  };

  const waits = new Map();
  let stopped = false;

  const supervisor = {
    record,
    waitingOn,
    async stop(story, reason) {
      const worker = find(story)?.worker;
      const key = story + ':' + worker?.turn?.pid;
      const halt = handles.get(key);
      if (!halt) return;
      record({ story, type: 'release-worker', assignment: worker.id, by: 'jarvis', detail: reason });
      halted.add(key);
      await halt();
    },
    track({ story, pid, log: file, ended, stop }, { hold = false } = {}) {
      const assignment = find(story)?.worker?.id;
      try {
        if (!assignment) throw new Error('no worker is assigned');
        record({ story, type: 'turn-started', assignment, pid, log: file });
      } catch (error) {
        log('A worker turn on ' + story + ' is running but could not be recorded (' + error.message + ').');
        return;
      }
      const key = story + ':' + pid;
      owned.add(key);
      if (stop) handles.set(key, stop);
      const retire = () => {
        handles.delete(key);
        owned.delete(key);
      };
      const follow = () => ended.then(code => {
        retire();
        finish(story, pid, code);
      });
      if (!hold) return void follow();
      return { follow, drop: () => ended.then(retire) };
    },
    sweep() {
      for (const story of service.snapshot()) {
        for (const turn of turnsOf(story)) {
          if (owned.has(story.id + ':' + turn.pid)) continue;
          if (!adopted(story.id, turn)) finish(story.id, turn.pid, null);
          else if (turn === story.worker?.turn && story.worker.session === undefined) fill(story);
        }
      }
    },
    idle(id, pollMs = 1000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          waits.delete(check);
          if (!running(id)) return resolve();
          if (stopped) return reject(new Error('The Command Center stopped before the earlier turn ended.'));
          waits.set(check, { timer: setTimeout(check, pollMs), reject });
        };
        check();
      });
    },
    session(id, pollMs = 250) {
      return new Promise((resolve, reject) => {
        const check = () => {
          waits.delete(check);
          const worker = find(id)?.worker;
          if (!worker || worker.session !== undefined) return resolve();
          if (stopped) return reject(new Error('The Command Center stopped before the earlier turn ended.'));
          waits.set(check, { timer: setTimeout(check, pollMs), reject });
        };
        check();
      });
    },
    start(pollMs = 5000) {
      const safely = () => {
        try {
          supervisor.sweep();
        } catch (error) {
          log('Worker turns could not be checked (' + error.message + ').');
        }
      };
      safely();
      const timer = setInterval(safely, pollMs);
      timer.unref();
      return () => {
        stopped = true;
        clearInterval(timer);
        for (const { timer: wait, reject } of waits.values()) {
          clearTimeout(wait);
          reject(new Error('The Command Center stopped before the earlier turn ended.'));
        }
        waits.clear();
      };
    },
  };
  return supervisor;
}
