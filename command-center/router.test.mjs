import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openStore } from '../mission-console/store.mjs';
import { route } from './router.mjs';

const head = 'a'.repeat(40);
const pr = 'https://github.com/owner/repo/pull/7';
const merged = { head, status: 'merged', failedCount: 0, failures: [] };

function fixture(t, { harness = 'Claude Code', url = pr } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'factory-router-'));
  const store = openStore(join(folder, 'stories.sqlite'));
  t.after(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  let key = 0;
  const story = () => store.snapshot()[0];
  const write = (type, fields = {}) => store.record({ story: 'rt-1', type, key: 'k' + (key += 1), ...(type === 'create' ? {} : { revision: story().revision, ...(story().worker ? { assignment: story().worker.id } : {}) }), ...fields });
  write('create', { title: 'Route', detail: 'Route handoffs.', branch: 'rt-1', worktree: folder, harness, repo: 'owner/repo' });
  const handoff = (fields = {}) => write('handoff', { detail: 'Done.', command: 'node --test', ...fields });
  const assign = () => write('assign-worker', { session: 'session-' + (key + 1) });
  const release = () => write('release-worker', { detail: 'Idle.' });
  const plan = (fields = {}) => write('plan', { detail: 'The plan.', comparison: false, ...fields });
  const walk = {
    planning: () => {},
    approval: () => plan(),
    testing: () => { walk.approval(); write('approve'); },
    red: () => { walk.testing(); handoff(); },
    building: () => { walk.red(); handoff(); },
    gates: () => { walk.building(); handoff(); },
    mutation: () => { walk.gates(); handoff(); },
    review: () => { walk.mutation(); handoff(); },
    publishing: () => { walk.review(); handoff(); },
    ci: () => { walk.publishing(); write('pr-opened', { url, detail: 'Opened.' }); },
    merge: () => { walk.ci(); write('pr-ready', { detail: 'Checks passed.' }); },
  };
  const decide = ({ tracker = 'none', failed = new Set(), releasing = false, pending } = {}) => route({
    story: story(), history: store.history('rt-1'), pending: pending ?? store.pendingFor('rt-1'), tracker, failed, releasing,
  }).action;
  return { store, story, write, handoff, assign, release, plan, walk, decide, settle: () => { for (const event of store.pendingFor('rt-1')) store.ack(event.seq); } };
}

const nextRole = {
  'planning after plan feedback': rig => { rig.walk.approval(); rig.write('plan-feedback', { note: 'Smaller.' }); },
  'testing after a return to testing': rig => { rig.walk.building(); rig.write('return-to-testing', { detail: 'Invalid test.' }); },
  'building after the red handoff': rig => rig.walk.building(),
  'building after a return from review': rig => { rig.walk.review(); rig.write('return-to-build', { detail: 'A bug.' }); },
  'building after a return from publishing': rig => { rig.walk.publishing(); rig.write('return-to-build', { detail: 'Gate failed.' }); },
  'gates after the building handoff': rig => rig.walk.gates(),
  'review after the mutation handoff': rig => rig.walk.review(),
  'publishing after the review handoff': rig => rig.walk.publishing(),
  'comparison after the review handoff': rig => { rig.walk.approval(); rig.write('plan-feedback', { note: 'Capture.' }); rig.plan({ comparison: true }); rig.write('approve'); for (let n = 0; n < 6; n += 1) rig.handoff(); },
  'diagram after diagram-start': rig => { rig.walk.publishing(); rig.write('diagram-start', { detail: 'Sequence.' }); },
  'publishing after the diagram handoff': rig => { rig.walk.publishing(); rig.write('diagram-start', { detail: 'Sequence.' }); rig.handoff(); },
};

for (const [name, reach] of Object.entries(nextRole)) {
  test('starts the next role: ' + name, t => {
    const rig = fixture(t);
    reach(rig);
    assert.ok(name.startsWith(rig.story().phase), 'the fixture is in ' + rig.story().phase);
    assert.equal(rig.decide(), 'start');
    assert.equal(rig.decide({ tracker: 'github' }), 'start', 'a tracker does not change who starts the next role');
  });
}

const leftToJarvis = {
  'a Copilot app story': [{ harness: 'GitHub Copilot app' }, rig => rig.walk.gates()],
  'a new story': [{}, () => {}],
  'testing straight after approval, which the daemon already starts': [{}, rig => rig.walk.testing()],
  'red': [{}, rig => rig.walk.red()],
  'mutation': [{}, rig => rig.walk.mutation()],
  'a handoff Jarvis recorded': [{}, rig => { rig.walk.building(); rig.handoff({ by: 'jarvis' }); }],
  'a blocked story': [{}, rig => { rig.walk.gates(); rig.write('blocked', { detail: 'Waiting.' }); }],
  'a story awaiting cleanup': [{}, rig => { rig.walk.gates(); rig.write('request-cleanup'); }],
  'an open question': [{}, rig => { rig.walk.gates(); rig.write('question', { question: 'scope', prompt: 'Which?', options: ['One', 'Two'], recommended: 0 }); }],
  'a pending owner answer': [{}, rig => { rig.walk.gates(); rig.write('question', { question: 'scope', prompt: 'Which?', options: ['One', 'Two'], recommended: 0 }); rig.write('answer', { question: 'scope', answer: 'One' }); }],
  'an open Jarvis failure question': [{}, rig => { rig.walk.gates(); rig.write('question', { question: 'action-jarvis-1', prompt: 'Jarvis failed.', options: ['Done', 'Hold'], recommended: 0, by: 'jarvis' }); }],
  'an assigned worker': [{}, rig => { rig.walk.gates(); rig.assign(); }],
  'a bare release': [{}, rig => { rig.walk.gates(); rig.assign(); rig.release(); }],
  'a phase entry whose start already failed': [{}, rig => { rig.walk.gates(); rig.write('activity', { by: 'jarvis', detail: 'The Command Center could not start the gates worker: the worktree does not exist.' }); }],
  'a failed worker turn in the news': [{}, rig => {
    rig.walk.building();
    rig.assign();
    const assignment = rig.story().worker.id;
    rig.write('turn-started', { pid: 1, log: 'turn.log' });
    rig.release();
    rig.handoff();
    rig.write('turn-ended', { assignment, outcome: 'failed', code: 1, detail: 'Worker turn failed.' });
  }],
};

for (const [name, [options, reach]] of Object.entries(leftToJarvis)) {
  test('leaves it to Jarvis: ' + name, t => {
    const rig = fixture(t, options);
    reach(rig);
    assert.equal(rig.decide(), 'jarvis');
  });
}

test('leaves a story with no news to Jarvis', t => {
  const rig = fixture(t);
  rig.walk.gates();
  rig.settle();
  assert.equal(rig.decide(), 'jarvis');
});

test('leaves a failed delivery to Jarvis', t => {
  const rig = fixture(t);
  rig.walk.approval();
  rig.write('plan-feedback', { note: 'Smaller.' });
  assert.equal(rig.decide({ failed: new Set([rig.store.pendingFor('rt-1').at(-1).seq]) }), 'jarvis');
});

test('leaves a pull request observation to Jarvis', t => {
  const rig = fixture(t);
  rig.walk.ci();
  rig.write('pr-observed', { url: pr, observation: { head, status: 'failed', failedCount: 1, failures: ['Tests'] } });
  assert.equal(rig.decide(), 'jarvis');
});

for (const phase of ['red', 'mutation']) {
  test('waits in ' + phase + ' while the released worker\'s turn runs, between its two handoffs', t => {
    const rig = fixture(t);
    rig.walk[phase]();
    assert.equal(rig.decide({ releasing: true }), 'wait');
    assert.equal(rig.decide({ releasing: false }), 'jarvis');
  });
}

test('only acknowledges a submitted plan', t => {
  const rig = fixture(t);
  rig.walk.approval();
  assert.equal(rig.decide(), 'acknowledge');
});

test('only acknowledges an opened pull request on a watched host with no tracker', t => {
  const rig = fixture(t);
  rig.walk.ci();
  assert.equal(rig.decide(), 'acknowledge');
  assert.equal(rig.decide({ tracker: 'github' }), 'jarvis');
});

const laterNews = {
  'a CI worker\'s release naming a failure': rig => { rig.assign(); rig.write('release-worker', { detail: 'CI failed on the observed head.' }); },
  'a block and resume': rig => { rig.write('blocked', { detail: 'Waiting.' }); rig.write('resume', { detail: 'Carry on.' }); },
};

for (const [name, report] of Object.entries(laterNews)) {
  for (const phase of name === 'a block and resume' ? ['approval', 'ci'] : ['ci']) {
    for (const settled of [true, false]) {
      test('leaves it to Jarvis: ' + name + ' after entering ' + phase + (settled ? '' : ', with the entry event still pending'), t => {
        const rig = fixture(t);
        rig.walk[phase]();
        if (settled) rig.settle();
        report(rig);
        assert.equal(rig.story().phase, phase);
        assert.equal(rig.decide(), 'jarvis');
      });
    }
  }
}

test('leaves a pull request on a host Hawkeye does not watch to Jarvis', t => {
  const rig = fixture(t, { url: 'https://gitlab.example.com/owner/repo/-/merge_requests/7' });
  rig.walk.ci();
  assert.equal(rig.decide(), 'jarvis');
});

for (const phase of ['ci', 'merge']) {
  test('records a merge observed in ' + phase, t => {
    const rig = fixture(t);
    rig.walk[phase]();
    rig.settle();
    rig.write('pr-observed', { url: pr, observation: merged });
    assert.equal(rig.decide(), 'merge');
    assert.equal(rig.decide({ tracker: 'github' }), 'jarvis');
    if (phase === 'merge') return;
    rig.assign();
    assert.equal(rig.decide(), 'jarvis', 'a worker is assigned');
  });
}

test('leaves a merge observed in any other phase to Jarvis', t => {
  const rig = fixture(t);
  rig.walk.ci();
  rig.write('return-to-build', { detail: 'Conflict.' });
  rig.settle();
  rig.write('pr-observed', { url: pr, observation: merged });
  assert.equal(rig.decide(), 'jarvis');
});

const decided = ({ story = {}, history, pending, tracker = 'none', releasing = false }) => route({
  story: { harness: 'Claude Code', phase: 'gates', questions: [], pr, ...story },
  history, pending: pending ?? history.slice(-1), tracker, failed: new Set(), releasing,
}).action;
const event = (seq, type, phase, fields = {}) => ({ seq, type, phase, detail: 'Done.', ...fields });
const handedOff = [event(1, 'handoff', 'gates')];

for (const [name, later] of Object.entries({
  'a worker\'s progress note': event(2, 'activity', 'gates'),
  'a note from Jarvis': event(2, 'activity', 'gates', { by: 'jarvis', detail: 'Owner asked for a full run.' }),
  'a worker quoting the start failure': event(2, 'activity', 'gates', { detail: 'The Command Center could not start the gates worker.' }),
  'a Jarvis event with no detail': { seq: 2, type: 'jarvis-woken', phase: 'gates', by: 'jarvis' },
})) {
  test('still starts the next role after ' + name, () => {
    assert.equal(decided({ history: [...handedOff, later] }), 'start');
  });
}

test('a worker assigned and released before the entry event does not count as a start for it', () => {
  assert.equal(decided({ history: [event(1, 'assign-worker', 'building'), event(2, 'handoff', 'gates')] }), 'start');
});

test('the history is read in event order, whatever order it arrives in', () => {
  assert.equal(decided({ history: [event(2, 'handoff', 'gates'), event(1, 'handoff', 'building', { by: 'jarvis' })], pending: [event(2, 'handoff', 'gates')] }), 'start');
});

test('an answered or withdrawn question does not hold the next role', () => {
  for (const closed of [{ answer: 'One' }, { withdrawn: { reason: 'Moot.' } }]) {
    assert.equal(decided({ story: { questions: [{ id: 'scope', ...closed }] }, history: handedOff }), 'start');
  }
});

test('an owner\'s comparison choice is left to Jarvis', () => {
  assert.equal(decided({ history: handedOff, pending: [event(1, 'comparison-choice', 'gates')] }), 'jarvis');
});

test('an opened Azure DevOps pull request is only acknowledged', () => {
  const url = 'https://dev.azure.com/org/project/_git/repo/pullrequest/7';
  assert.equal(decided({ story: { phase: 'ci', pr: url }, history: [event(1, 'pr-opened', 'ci')] }), 'acknowledge');
});

for (const [name, phase, entry] of [
  ['approval entered by something other than a plan', 'approval', 'handoff'],
  ['a plan entry outside approval', 'lessons', 'plan'],
  ['ci entered by something other than an opened pull request', 'ci', 'handoff'],
  ['an opened pull request entry outside ci', 'lessons', 'pr-opened'],
]) {
  test('leaves it to Jarvis: ' + name, () => {
    assert.equal(decided({ story: { phase }, history: [event(1, entry, phase)] }), 'jarvis');
  });
}

test('a watcher already assigned in ci leaves the opened pull request to Jarvis', () => {
  assert.equal(decided({ story: { phase: 'ci', worker: { id: 'w' } }, history: [event(1, 'pr-opened', 'ci'), event(2, 'assign-worker', 'ci')] }), 'jarvis');
});

test('a story with a worker is not waited on between handoffs', () => {
  assert.equal(decided({ story: { phase: 'red', worker: { id: 'w' } }, history: [event(1, 'handoff', 'red')], releasing: true }), 'jarvis');
});

const observed = (status, fields = {}) => event(1, 'pr-observed', 'ci', { observation: { head, status }, ...fields });
const mergeDecision = (pending, prObservation) => decided({ story: { phase: 'ci', prObservation }, history: pending, pending });

test('records a merge only when the story\'s own pull request is observed merged', () => {
  assert.equal(mergeDecision([observed('failed'), observed('merged')], { status: 'merged' }), 'merge');
  assert.equal(mergeDecision([observed('merged', { url: 'https://github.com/owner/lessons/pull/1' })], { status: 'merged' }), 'jarvis');
  assert.equal(mergeDecision([observed('failed')], { status: 'merged' }), 'jarvis');
  assert.equal(mergeDecision([observed('merged')], { status: 'running' }), 'jarvis');
  assert.equal(mergeDecision([observed('merged')], undefined), 'jarvis');
});
