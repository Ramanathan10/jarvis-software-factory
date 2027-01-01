import { workflow } from '../mission-console/workflow.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { harnessName, harnesses, messageWorker, modelPlan, row, sessionRan, sessionSaid, skillsFingerprint, startWorker } from '../adapters/harnesses.mjs';
import { harnessKey } from '../mission-console/roles.mjs';
import { InputError, workerPhases } from '../mission-console/store.mjs';
import { watchOnce } from '../mission-console/watcher.mjs';
import { createConsoleService, DEFAULT_DB_PATH } from './console-service.mjs';
import { commandLine, createCoordinator, sentence } from './coordinator.mjs';
import { workerKickoff } from './kickoff.mjs';
import { createSupervisor } from './supervisor.mjs';
import { isMain } from '../mission-console/is-main.mjs';
import { readStdin } from '../mission-console/read-stdin.mjs';

export const DEFAULT_PORT = 4174;
export const testAuthorSections = ['2. Test-first handoff', 'Gates'];
const testStartIntent = 'Starting an independent Bruce Banner session after plan approval.';

function assignmentRan(history, assigned) {
  const id = assigned.worker?.id;
  const release = history.find(event => event.type === 'release-worker' && event.worker?.id === id);
  return !(release?.by === 'jarvis' && !history.some(event => event.type === 'turn-ended' && event.worker?.id === id));
}

function interruptedTestStart(history) {
  const attempt = history.find(event => event.type === 'activity' && event.detail.startsWith(testStartIntent));
  const outcome = history.find(event => ['assign-worker', 'blocked'].includes(event.type));
  return attempt && (!outcome || attempt.seq > outcome.seq);
}

export function loadAdapters(table = harnesses, send = messageWorker) {
  return new Map(Object.keys(table).filter(harness => table[harness].workers === 'command-line')
    .map(harness => [harnessKey(harness), { messageWorker: (message, options) => send({ harness, ...message }, options) }]));
}

export async function deliver({ story, seqs, types, session, worktree, phase, onTurn, after, current, pending, undelivered }, adapter, log = console.log) {
  const event = '[Mission Console event] The owner recorded ' + types.join(', ') + ' on story ' + story + ' (event seq ' + seqs.join(', ') + '). ';
  let reason = !adapter ? 'its harness has no adapter' : !session ? 'no worker is assigned' : '';
  if (!reason) {
    try {
      const sent = await adapter.messageWorker({ session, worktree, phase, prompt: event + 'Read the console, act on these events, acknowledge them, and continue.' }, { onTurn, after, current, pending });
      return sent === 'acknowledged' ? sent : 'worker';
    } catch (error) {
      if (error.code === 'STALE_ASSIGNMENT') return 'stale';
      if (current && !current()) return 'stale';
      reason = 'the worker could not be messaged (' + error.message + ')';
      await undelivered?.(reason);
    }
  }
  const prompt = event + 'It was not delivered: ' + reason + '. It stays pending. ' +
    'Follow "Undelivered decisions" in the factory runbook and tell the owner what to do next.';
  log(prompt);
  return { told: 'nobody', reason };
}

export async function startStoryWorker({ story: id, prompt, expectedPhase, carriedBy, queue }, { service, supervisor, launch = startWorker, prepare }) {
  const startable = () => {
    const story = service.snapshot().find(story => story.id === id);
    if (!story) throw new InputError('Story does not exist.', 404);
    if (typeof prompt !== 'string' || !prompt.trim()) throw new InputError('Send the kickoff prompt.');
    if (story.blocked || story.cleanup) throw new InputError('Resolve the story blocker or cleanup before starting a worker.', 409);
    if (expectedPhase && story.phase !== expectedPhase) throw new InputError('The story phase changed before the worker could start.', 409);
    if (row(story.harness).workers !== 'command-line') return story;
    if (story.worker) throw new InputError('Story ' + id + ' already has a worker. Message it with deliver, or record release-worker first.', 409);
    if (!workerPhases.has(story.phase)) throw new InputError('The ' + story.phase + ' phase has no worker to start.', 409);
    return story;
  };
  let story = startable();
  if (row(story.harness).workers !== 'command-line') return launch({ harness: story.harness, worktree: story.worktree, prompt: story.mode ? prompt + '\n\n' + workflow(story.mode) : prompt });
  const behind = supervisor.waitingOn?.(id);
  const queued = behind !== undefined;
  if (queued) queue?.begin(behind);
  const refuse = error => {
    const reason = sentence(String(error.message));
    const current = service.snapshot().find(item => item.id === id);
    try {
      if (current?.worker) throw new Error('another worker was assigned meanwhile');
      service.recordEvent({ story: id, type: 'activity', detail: 'A queued start was refused when the running turn ended: ' + reason });
    } catch (failure) {
      console.error('A queued start on ' + id + ' was refused when the running turn ended: ' + reason + ' (not recorded: ' + failure.message + ').');
    }
    return error;
  };
  try {
    await supervisor.idle(id);
  } catch (error) {
    throw queued ? refuse(error) : error;
  } finally {
    if (queued) queue?.end();
  }
  try {
    story = startable();
    if (!existsSync(story.worktree)) throw new InputError('The worktree ' + story.worktree + ' does not exist. Create it, then record it on the story.', 409);
    if (prepare) prompt = prepare(story, prompt);
    if (story.mode) prompt += '\n\n' + workflow(story.mode);
  } catch (error) {
    throw queued ? refuse(error) : error;
  }
  const chosen = row(story.harness).sessionFrom ? undefined : randomUUID();
  const assignment = randomUUID();
  service.recordEvent({ story: id, type: 'assign-worker', key: assignment, ...(chosen ? { session: chosen } : { provisional: true }) });
  let spawned;
  let hold;
  let turn;
  const abandon = async error => {
    const stopped = error.stopped ?? (!spawned || await Promise.resolve().then(() => spawned.stop()).then(result => result !== false, () => false));
    const failure = String(error.message || 'The worker start failed.');
    if (!stopped && hold) {
      if (queued) {
        try {
          supervisor.record({ story: id, type: 'activity', assignment, detail: ('A queued start failed after the running turn ended and its process may still be running: ' + sentence(failure)).slice(0, 3900) });
        } catch (problem) {
          console.error('The failed queued start on ' + id + ' could not be recorded (' + problem.message + ').');
        }
      }
      hold.follow();
      return;
    }
    try {
      supervisor.record({ story: id, type: 'release-worker', key: randomUUID(), assignment, by: 'jarvis', ...(hold ? { stopped: true } : {}),
        detail: (queued ? 'A queued start failed after the running turn ended: ' + sentence(failure) : failure).slice(0, 3900) });
    } catch (failure) {
      console.error('The worker started for ' + id + ' could not be released (' + failure.message + ').');
    }
    hold?.drop();
  };
  const learnSession = session => {
    const worker = service.snapshot().find(item => item.id === id)?.worker;
    if (worker?.id !== assignment || worker.session !== undefined) return;
    try {
      supervisor.record({ story: id, type: 'worker-session', assignment, session });
    } catch (error) {
      if (error.status !== 409) throw error;
    }
  };
  let started;
  try {
    started = await launch({ harness: story.harness, worktree: story.worktree, prompt, phase: story.phase, ...(chosen ? { session: chosen } : {}) }, {
      onSpawn: child => {
        spawned = child;
        if (child.pid) hold = supervisor.track({ story: id, pid: child.pid, log: child.log, ended: child.ended }, { hold: true });
      },
      onTurn: running => { turn = running; carriedBy?.(running.ended); },
    });
    if (!chosen) learnSession(started.session);
  } catch (error) {
    await abandon(error);
    throw Object.assign(error, { status: 502, expose: true });
  }
  if (hold) hold.follow();
  else if (turn) supervisor.track({ story: id, ...turn });
  return started;
}

function testingKickoff(story, seqs, dbPath) {
  return [
    'You are Bruce Banner, the independent test author for story ' + story.id + ' in ' + story.harness + '. Keep this harness; do not switch providers.',
    'The owner approved the plan (event seq ' + seqs.join(', ') + '). This is test-first work, not a new planning interview.',
    'Read only the "' + testAuthorSections.join('" and "') + '" sections, and any passage they send you to, in ' + fileURLToPath(new URL('../skills/ai-sdlc/SKILL.md', import.meta.url)),
    'Read the repository instructions, current preflight, saved profile and the approved spec before acting; the spec contains the context pack. Section 2 of the skill says where the spec is.',
    'Console CLI: ' + fileURLToPath(new URL('../mission-console/jarvis.mjs', import.meta.url)),
    'Console database: ' + dbPath,
    "Read this story's handover. Use current revisions, fresh event keys and your active assignment on worker reports. The daemon assigns you; do not duplicate it.",
    'Repository: ' + (story.repo ?? '(read the worktree remote)') + '\nWorktree: ' + story.worktree + '\nBranch: ' + story.branch,
    'Record progress immediately. Preserve existing story work. If missing, record and commit the approved spec only where section 2 of the skill says.',
    'Honor any approved before capture before production changes; reuse verified existing evidence rather than recapturing unnecessarily.',
    story.mode === 'fast'
      ? 'Write only tests and necessary fixtures: no production implementation, PR, deployment, database mutation or unrelated edits. For behavior changes, write failing tests and verify red. For approved prose-only work with no applicable automated check, use editorial evidence. Run a read-only inspection command against the original text, record the command, actual text and expected wording. Hand off that evidence in testing and verify the mismatch in red. Do not edit the target text. Keep required repository checks. If a check applies to prose, write only tests and fixtures and verify red. Stop for Strict replanning if the change affects behavior the plan did not include, or touches risky code.'
      : 'Write tests and necessary fixtures only. No production implementation, PR, deployment, database mutation or unrelated edits. Run the focused tests against unchanged production behavior and record valid red, not an environment/import failure.',
    'You are a separate session from the planner. Do not implement production code in this test-author session. After ' + (story.mode === 'fast' ? 'documenting the original mismatch or verifying red' : 'authoring and verifying red') + ', release your assignment when no longer writing, THEN record the testing handoff and then the red handoff, with the command and what failed; the store requires release before a phase transition. Then end the turn.',
    'Acknowledge only handled events. Ask any newly required owner decision through a console question and end the turn; do not infer approval or ask in chat.',
    'Brief:\n' + story.brief,
    'Approved plan (use only if the spec file is missing):\n' + story.plan,
  ].join('\n\n');
}

const factoryFile = path => fileURLToPath(new URL('../' + path, import.meta.url));

const oneLine = (text, limit = 500) => {
  const line = text.replace(/\s+/g, ' ');
  return line.length > limit ? line.slice(0, limit) + '…' : line;
};

function jarvisKickoff(story, news, dbPath, port, { skills, resumed, before }) {
  const serve = factoryFile('command-center/serve.mjs');
  const known = skills.skills ?? 'unknown (missing ' + skills.missing.join(', ') + ')';
  const changed = resumed && (!skills.skills || before !== skills.skills);
  return [
    'You are the background Jarvis for story ' + story.id + ' in ' + story.harness + '. The Command Center woke you because the story needs its coordinator. This is one turn: act on the news, then end the turn.',
    news.length ? 'News (event seq: type): ' + news.map(event => event.seq + ': ' + event.type + (event.reason ? ' (not delivered: ' + oneLine(event.reason) + ')' : '')).join(', ') + '.'
      : 'No news: nobody is working on ' + story.id + ' in ' + story.phase + ': no worker, nothing pending, no open question. Staff it, or record blocked or a question.',
    ...(changed ? ['The factory skills changed since your last turn in this session (skills ' + (before ?? 'unknown') + ' to ' + (skills.skills ?? 'unknown') + '), or this Command Center restarted since then. Read BACKGROUND.md again, completely, before acting, and read from the files, not memory, any part of the runbook or ai-sdlc you use.'] : []),
    'Read first, completely, and follow: ' + factoryFile('skills/jarvis/BACKGROUND.md'),
    'Skills: ' + known + '.',
    'Factory runbook: ' + factoryFile('skills/jarvis/RUNBOOK.md') + '\nAI SDLC skill: ' + factoryFile('skills/ai-sdlc/SKILL.md'),
    'Console CLI: node ' + factoryFile('mission-console/jarvis.mjs') + '\nConsole database: ' + dbPath,
    'Command Center port: ' + port + '. Start the next worker: node ' + serve + ' start ' + story.id + ' ' + port + ' with its kickoff on stdin. Hand pending decisions to the assigned worker: node ' + serve + ' deliver ' + story.id + ' ' + port + '.',
    'Worktree (read only for you): ' + story.worktree + '\nBranch: ' + story.branch,
  ].join('\n\n');
}

const codeFolders = ['command-center', 'mission-console', 'adapters'];
const run = promisify(execFile);

function watchCode(checkout, every) {
  const git = async (...args) => (await run('git', args, { cwd: checkout, windowsHide: true, timeout: 10000, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
  const changed = async (...args) => {
    const paths = (await git(...args, '--no-renames', '--name-only', '-z', '--', ...codeFolders)).split('\0');
    return codeFolders.filter(folder => paths.some(path => path.trim().startsWith(folder + '/'))).map(folder => folder + '/');
  };
  const listed = folders => folders.join(', ').replace(/, (?=[^,]*$)/, ' and ');
  const started = Object.fromEntries(new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map(part => [part.type, part.value]));
  let commit;
  const stale = async () => {
    const folders = await changed('diff', commit, 'HEAD');
    return folders.length && 'This Command Center runs ' + commit.slice(0, 7) + ' (started ' + started.month + ' ' + started.day + ', ' + started.hour + ':' + started.minute +
      '). Its checkout has newer code in ' + listed(folders) + '. Restart it to load the change.';
  };
  const behind = async () => {
    const range = 'HEAD..refs/remotes/origin/main';
    const count = Number(await git('rev-list', '--count', range, '--', ...codeFolders));
    return count && 'The checkout is ' + count + (count === 1 ? ' commit' : ' commits') + ' behind origin/main in ' +
      listed(await changed('log', range, '--format=')) + '. Pull, then restart.';
  };
  let notice;
  let checkedAt;
  let checking;
  let closed = false;
  const check = lines => {
    checkedAt = Date.now();
    return checking = Promise.all(lines.map(line => line().catch(() => undefined))).then(found => {
      notice = found.filter(Boolean).join('\n\n') || undefined;
      checking = undefined;
    });
  };
  const ready = Promise.all([git('rev-parse', 'HEAD').then(found => { commit = found; }, () => {}), check([behind])]);
  return {
    ready,
    read: () => {
      if (commit && !closed && !checking && Date.now() - checkedAt >= every) check([stale, behind]);
      return notice;
    },
    close: async () => {
      closed = true;
      await ready;
      await checking;
    },
  };
}

export async function start({ port = DEFAULT_PORT, dbPath = DEFAULT_DB_PATH, adapters = new Map(), watchSeconds, turnPollMs, quietMs, launch = startWorker, models = modelPlan, ran = sessionRan, checkout = factoryFile('.'), codeCheckMs = 30000 } = {}) {
  dbPath = resolve(dbPath);
  let supervisor;
  let coordinator;
  let stopping = false;
  const starts = new Map();
  const queuedStarts = new Map();
  const startCarriers = new Map();
  const blockTestStart = (id, error) => {
    const current = service.snapshot().find(item => item.id === id);
    if (stopping || current?.phase !== 'testing' || current.worker || current.blocked || current.cleanup) return;
    service.recordEvent({ story: id, type: 'blocked', detail: 'Bruce Banner could not start after plan approval: ' + error.message });
  };
  const beginWorker = input => {
    if (stopping) throw new InputError('The Command Center is stopping.', 503);
    if (starts.has(input.story) && !input.automatic) {
      const behind = queuedStarts.get(input.story);
      if (behind !== undefined) {
        throw new InputError('A worker start for ' + input.story + ' is already queued behind the running turn (pid ' + behind + '). This kickoff was not used. ' +
          'When that turn ends the daemon records assign-worker; deliver further instructions to that worker.', 409);
      }
      throw new InputError('A worker start is already in progress. Wait for its assignment, then deliver additional instructions to that worker.', 409);
    }
    if (starts.has(input.story)) startCarriers.get(input.story).push(input.carriedBy);
    else {
      const carriers = [input.carriedBy];
      startCarriers.set(input.story, carriers);
      let intended = false;
      const queue = { begin: pid => queuedStarts.set(input.story, pid), end: () => queuedStarts.delete(input.story) };
      const pending = startStoryWorker({ ...input, queue, carriedBy: ended => carriers.forEach(carry => carry?.(ended)) }, { service, supervisor, launch, prepare: (story, prompt) => {
        if (story.phase !== 'testing') return prompt;
        const history = service.store.history(story.id);
        const approval = history.find(event => event.type === 'approve');
        if (!approval) throw new InputError('The testing phase has no recorded approval.', 409);
        if (interruptedTestStart(history)) throw new InputError('An earlier start was interrupted before assignment. Verify its worker process and log before resuming; another worker has not been launched.', 409);
        if (!input.automatic && history.some(event => event.type === 'assign-worker' && event.seq > approval.seq && assignmentRan(history, event))) return prompt;
        const marker = testStartIntent + ' Approval event ' + approval.seq + '.';
        const previous = history.find(event => event.type === 'activity' && event.detail === marker);
        if (input.automatic && previous && history.some(event => event.type === 'assign-worker' && event.seq > previous.seq && assignmentRan(history, event))) {
          throw new InputError('This approval already started a test worker. Reconcile its handoff or failed turn before explicitly starting a replacement.', 409);
        }
        service.recordEvent({ story: story.id, type: 'activity', detail: marker });
        intended = true;
        const kickoff = testingKickoff(story, [approval.seq], dbPath);
        return input.automatic ? kickoff : kickoff + '\n\nAdditional coordinator handoff (within the approved tests-only boundary; this does not authorize implementation or a scope change):\n' + prompt;
      } }).catch(error => {
        if (intended) {
          try {
            blockTestStart(input.story, error);
          } catch (failure) {
            console.error('The failed start on ' + input.story + ' could not be recorded (' + failure.message + ').');
          }
        }
        throw error;
      });
      starts.set(input.story, pending);
      pending.finally(() => {
        starts.delete(input.story);
        startCarriers.delete(input.story);
      }).catch(() => {});
    }
    const behind = queuedStarts.get(input.story);
    if (behind !== undefined && !input.automatic && !input.awaited) {
      starts.get(input.story).catch(error => console.error('A queued start on ' + input.story + ' failed (' + error.message + ').'));
      return { story: input.story, queued: true, behind: { pid: behind } };
    }
    return starts.get(input.story);
  };
  const lastRan = new Map();
  const ranFailed = new Set();
  const workerRan = story => {
    const { session, turn } = story.worker;
    if (!session || !harnessName(story.harness)) return undefined;
    const known = lastRan.get(session);
    if (!known || ((turn || !known.value) && Date.now() - known.at > 5000)) {
      let value;
      try { value = ran(story.harness, session); } catch (error) {
        if (!ranFailed.has(session)) {
          ranFailed.add(session);
          console.error('The model the worker on ' + story.id + ' (session ' + session + ') ran on could not be read (' + (error?.message ?? error) + ').');
        }
      }
      lastRan.set(session, { at: Date.now(), value: value ?? known?.value });
    }
    return lastRan.get(session).value;
  };
  const queueBehind = decision => {
    const pid = supervisor.waitingOn(decision.story);
    if (pid !== undefined) decision.queue?.(pid, decision.seqs);
  };
  let code;
  const service = createConsoleService({
    dbPath,
    startQueued: id => queuedStarts.get(id),
    onDecision: async decision => {
      const story = service.snapshot().find(story => story.id === decision.story);
      if (story?.worker && story.worker.session === undefined && row(story.harness).workers === 'command-line') {
        await starts.get(story.id)?.catch(() => {});
        await supervisor.session(story.id);
        return 'stale';
      }
      if (!story?.worker && story?.phase === 'testing' && !story.blocked && !story.cleanup && decision.types.includes('approve') && row(story.harness).workers === 'command-line') {
        try {
          const begun = beginWorker({ story: story.id, expectedPhase: 'testing', automatic: true, carriedBy: decision.carriedBy, prompt: 'Continue the approved test-first phase.' });
          if (queuedStarts.has(story.id)) decision.queue?.(queuedStarts.get(story.id), decision.seqs);
          await begun;
          return 'worker';
        } catch (error) {
          blockTestStart(story.id, error);
          console.error('Bruce Banner could not start on ' + story.id + ': ' + error.message);
          return 'nobody';
        }
      }
      if (story && row(story.harness).workers === 'command-line') {
        const notices = coordinator.notices(story.id, decision.seqs);
        if (decision.stale && !decision.session) coordinator.owe(story.id, decision.seqs);
        if (notices.length || !decision.session) coordinator.nudge();
        if (!decision.session || notices.length === decision.seqs.length) return 'coordinator';
        decision = { ...decision, seqs: decision.seqs.filter(seq => !notices.includes(seq)) };
      }
      const onTurn = turn => {
        supervisor.track({ story: decision.story, ...turn });
        decision.carriedBy?.(turn.ended);
      };
      const current = () => service.snapshot().find(item => item.id === decision.story)?.worker?.id === decision.assignment;
      const pending = () => {
        const owed = new Set(service.store.pendingFor(decision.story).map(record => record.seq));
        return decision.seqs.some(seq => owed.has(seq));
      };
      const idle = supervisor.idle(decision.story);
      idle.catch(() => {});
      const after = { then: (resolve, reject) => {
        queueBehind(decision);
        return idle.then(resolve, reject);
      } };
      const undelivered = reason => coordinator.undelivered({ story: decision.story, seqs: decision.seqs, assignment: decision.assignment, reason });
      return deliver({ ...decision, worktree: story?.worktree, phase: story?.phase, onTurn, after, current, pending, undelivered },
        adapters.get(harnessKey(story?.harness)));
    },
    onStartWorker: beginWorker,
    modelPlan: () => {
      const codeNotice = code?.read();
      try {
        return { ...models(), codeNotice };
      } catch (error) {
        return { ...modelPlan({}), profileProblem: error.message, codeNotice };
      }
    },
    workerRan,
    workerSaid: sessionSaid,
    annotate: story => {
      const waiting = coordinator?.waiting(story);
      return waiting ? { waitingOnJarvis: waiting } : {};
    },
  });
  try {
    code = watchCode(checkout, codeCheckMs);
    const lastSkills = new Map();
    supervisor = createSupervisor({ service });
    const server = await service.startServer(port);
    const stopSupervisor = supervisor.start(turnPollMs);
    coordinator = createCoordinator({ service, launch, adapters, quietMs, busy: id => starts.has(id),
      startRole: async story => beginWorker({ story: story.id, expectedPhase: story.phase, awaited: true,
        prompt: workerKickoff({ story, history: service.store.history(story.id), dbPath }) }),
      kickoff: (story, news, { resumed = false } = {}) => {
        const skills = skillsFingerprint(join(checkout, 'skills'));
        const before = lastSkills.get(story.id);
        lastSkills.set(story.id, skills.skills);
        return jarvisKickoff(story, news, dbPath, Number(new URL(server.url).port), { skills, resumed, before });
      } });
    for (const story of service.snapshot()) {
      const staffed = story.worker && commandLine(story);
      if (staffed || (story.phase === 'testing' && !story.worker && !story.blocked && !story.cleanup)) {
        service.deliverPending(story.id).catch(error => console.error('Pending approval on ' + story.id + ' could not be delivered: ' + error.message));
      }
    }
    const stopCoordinator = coordinator.start(turnPollMs);
    const watching = new AbortController();
    if (watchSeconds) {
      const timer = setInterval(() => watchOnce(service.store, { signal: watching.signal }).catch(() => {}), watchSeconds * 1000);
      timer.unref();
      watching.signal.addEventListener('abort', () => clearInterval(timer));
    }
    await code.ready;
    return {
      url: server.url,
      close: async () => {
        stopping = true;
        stopSupervisor();
        watching.abort();
        await stopCoordinator();
        await server.close();
        await code.close();
        await Promise.allSettled([...starts.values()]);
        service.close();
      },
    };
  } catch (error) {
    await code?.close();
    service.close();
    throw error;
  }
}

async function post(path, body, port) {
  const origin = 'http://127.0.0.1:' + port;
  const response = await fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export const requestStart = (story, prompt, port = DEFAULT_PORT) => post('/api/worker/start', { story, prompt }, port);

export const requestDelivery = (story, port = DEFAULT_PORT) => post('/api/deliver', { story }, port);

const direct = isMain(import.meta.url);

if (direct && ['deliver', 'start'].includes(process.argv[2])) {
  const port = Number(process.argv[4] ?? DEFAULT_PORT);
  try {
    console.log(JSON.stringify(process.argv[2] === 'start'
      ? await requestStart(process.argv[3], (await readStdin('kickoff', 'Send the kickoff prompt on stdin, for example: <kickoff> | node serve.mjs start <story> [port].')).replace(/^\uFEFF/, ''), port)
      : await requestDelivery(process.argv[3], port)));
  } catch (error) {
    console.error(error.cause?.code === 'ECONNREFUSED' ? 'The Command Center is not running. Start it with: node ' + process.argv[1] : error.message);
    process.exitCode = 1;
  }
} else if (direct && !Number.isInteger(Number(process.argv[2] ?? DEFAULT_PORT))) {
  console.error('Usage: node serve.mjs [port] | start <story> [port] | deliver <story> [port]');
  process.exitCode = 2;
} else if (direct) {
  const port = Number(process.argv[2] ?? DEFAULT_PORT);
  try {
    const { url } = await start({ port, dbPath: process.env.AI_SDLC_CONSOLE_DB || undefined, adapters: loadAdapters(), watchSeconds: 30 });
    console.log('Command Center: ' + url);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    const address = 'http://127.0.0.1:' + port + '/';
    const ours = await fetch(address + 'api/meta').then(response => response.json()).then(meta => Boolean(meta.phases), () => false);
    console.log(ours ? 'Command Center is already running: ' + address : 'Port ' + port + ' is in use by another program. Pass a different port.');
    process.exitCode = ours ? 0 : 1;
  }
}
