import assert from 'node:assert/strict';
import { test } from 'node:test';

const load = async () => {
  const module = await import('./timeline.mjs').catch(() => ({}));
  assert.equal(typeof module.timelineOf, 'function', 'command-center/timeline.mjs must export timelineOf(events)');
  return module.timelineOf;
};

const zero = Date.UTC(2026, 10, 1, 9, 0, 0);
const T = minutes => new Date(zero + minutes * 60000).toISOString();
const w1 = { id: 'w1', role: 'tester' };
const w2 = { id: 'w2', role: 'implementer' };
const events = rows => rows.map(([minutes, type, phase, extra], index) => ({ seq: index + 1, at: T(minutes), type, phase, detail: type, ...extra }));
const part = (minutes, kind) => ({ kind, at: T(minutes) });
const step = (phase, minutes, ...parts) => ({ phase, at: T(minutes), parts });

test('a story with no history has no timeline', async () => {
  const timelineOf = await load();
  assert.equal(timelineOf([]), null);
});

test('a story with one event is a running story with one step of no length', async () => {
  const timelineOf = await load();
  assert.deepEqual(timelineOf(events([[0, 'create', 'scout']])), { start: T(0), end: null, steps: [step('scout', 0, part(0, 'idle'))] });
});

test('a step starts when the phase changes and the history may come in any order', async () => {
  const timelineOf = await load();
  const history = events([[0, 'create', 'scout'], [10, 'handoff', 'planning'], [30, 'handoff', 'approval']]);
  const expected = { start: T(0), end: null, steps: [step('scout', 0, part(0, 'idle')), step('planning', 10, part(10, 'idle')), step('approval', 30, part(30, 'waiting'))] };
  assert.deepEqual(timelineOf(history), expected);
  assert.deepEqual(timelineOf([...history].reverse()), expected);
  assert.deepEqual(timelineOf([history[1], history[2], history[0]]), expected);
});

test('a phase the story returns to is a new step each time', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [5, 'handoff', 'planning'], [10, 'handoff', 'building'], [15, 'handoff', 'planning'], [20, 'handoff', 'building']]));
  assert.deepEqual(result.steps.map(each => each.phase), ['scout', 'planning', 'building', 'planning', 'building']);
});

test('an unknown phase keeps its raw name', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [5, 'handoff', 'mystery-phase']]));
  assert.equal(result.steps[1].phase, 'mystery-phase');
});

test('a worker that records no turn is working from assignment to release', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [1, 'assign-worker', 'scout', { worker: w1 }], [5, 'release-worker', 'scout', { worker: w1 }], [6, 'handoff', 'planning']]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(1, 'working'), part(5, 'idle')]);
});

test('a worker that records no turn and is never released works until the next assignment', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [1, 'assign-worker', 'scout', { worker: w1 }], [9, 'assign-worker', 'scout', { worker: w2 }], [12, 'release-worker', 'scout', { worker: w2 }]]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(1, 'working'), part(12, 'idle')]);
});

test('a worker that records no turn and is never released works to the end of the bar', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [1, 'assign-worker', 'scout', { worker: w1 }], [4, 'activity', 'scout', { worker: w1 }]]));
  assert.equal(result.end, null);
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(1, 'working')]);
});

test('a worker with recorded turns is working only while a turn runs', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [0, 'assign-worker', 'testing', { worker: w1 }],
    [10, 'turn-started', 'testing', { worker: w1 }], [20, 'turn-ended', 'testing', { worker: w1 }],
    [30, 'turn-started', 'testing', { worker: w1 }], [35, 'turn-ended', 'testing', { worker: w1 }],
    [40, 'release-worker', 'testing', { worker: w1 }], [41, 'handoff', 'red'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(10, 'working'), part(20, 'idle'), part(30, 'working'), part(35, 'idle')]);
});

test('a turn whose end is recorded after the worker was released runs to that end', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [0, 'assign-worker', 'testing', { worker: w1 }],
    [5, 'turn-started', 'testing', { worker: w1 }], [10, 'release-worker', 'testing', { worker: w1 }],
    [12, 'handoff', 'red'], [15, 'turn-ended', 'red', { worker: w1 }],
  ]));
  assert.deepEqual(result.steps, [step('testing', 0, part(0, 'idle'), part(5, 'working')), step('red', 12, part(12, 'working'), part(15, 'idle'))]);
});

test('a turn with no recorded end stops at the worker release, without a mark', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [0, 'assign-worker', 'testing', { worker: w1 }],
    [5, 'turn-started', 'testing', { worker: w1 }], [10, 'release-worker', 'testing', { worker: w1 }], [14, 'handoff', 'red'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(10, 'idle')]);
  assert.deepEqual(Object.keys(result.steps[0].parts[1]).sort(), ['at', 'kind']);
});

test('a turn with neither an end nor a release stops at the next worker assignment', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [0, 'assign-worker', 'testing', { worker: w1 }], [5, 'turn-started', 'testing', { worker: w1 }],
    [20, 'assign-worker', 'testing', { worker: w2 }], [30, 'turn-started', 'testing', { worker: w2 }], [35, 'turn-ended', 'testing', { worker: w2 }],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(20, 'idle'), part(30, 'working'), part(35, 'idle')]);
});

test('a turn with neither an end nor a release or assignment runs to the end of the bar', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'testing'], [0, 'assign-worker', 'testing', { worker: w1 }], [5, 'turn-started', 'testing', { worker: w1 }], [8, 'activity', 'testing', { worker: w1 }]]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working')]);
});

test('a worker turn ends at the turn-ended of the same worker, not another worker', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [0, 'assign-worker', 'testing', { worker: w1 }], [5, 'turn-started', 'testing', { worker: w1 }],
    [8, 'turn-ended', 'testing', { worker: w2 }], [10, 'turn-ended', 'testing', { worker: w1 }], [30, 'activity', 'testing'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(10, 'idle')]);
});

test('a Jarvis turn counts as agents working', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'ci'], [5, 'jarvis-turn-started', 'ci'], [8, 'jarvis-turn-ended', 'ci'], [20, 'activity', 'ci']]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(8, 'idle')]);
});

test('overlapping agent turns are one working part', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'ci'], [0, 'assign-worker', 'ci', { worker: w1 }], [5, 'turn-started', 'ci', { worker: w1 }],
    [10, 'jarvis-turn-started', 'ci'], [15, 'turn-ended', 'ci', { worker: w1 }], [20, 'jarvis-turn-ended', 'ci'], [30, 'activity', 'ci'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(20, 'idle')]);
});

test('plan approval is waiting on you even with no question open', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'planning'], [10, 'plan', 'approval'], [40, 'approve', 'testing']]));
  assert.deepEqual(result.steps, [step('planning', 0, part(0, 'idle')), step('approval', 10, part(10, 'waiting')), step('testing', 40, part(40, 'idle'))]);
});

test('an open question is waiting on you until it is answered', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'planning'], [10, 'question', 'planning'], [25, 'answer', 'planning'], [30, 'activity', 'planning']]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(10, 'waiting'), part(25, 'idle')]);
});

test('with two questions open, answering one is still waiting on you', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'planning'], [10, 'question', 'planning'], [12, 'question', 'planning'], [20, 'answer', 'planning'], [30, 'answer', 'planning'], [31, 'activity', 'planning']]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(10, 'waiting'), part(30, 'idle')]);
});

test('waiting on you wins over a running turn', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'building'], [0, 'assign-worker', 'building', { worker: w1 }], [5, 'turn-started', 'building', { worker: w1 }],
    [10, 'question', 'building'], [20, 'answer', 'building'], [30, 'turn-ended', 'building', { worker: w1 }],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(10, 'waiting'), part(20, 'working'), part(30, 'idle')]);
});

test('a question still open when the phase changes keeps the new step waiting on you', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'planning'], [10, 'question', 'planning'], [20, 'handoff', 'building'], [30, 'answer', 'building'], [35, 'activity', 'building']]));
  assert.deepEqual(result.steps, [step('planning', 0, part(0, 'idle'), part(10, 'waiting')), step('building', 20, part(20, 'waiting'), part(30, 'idle'))]);
});

test('ready to merge, before-and-after decision and blocked time with no question open are idle', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'comparison-choice'], [10, 'handoff', 'merge'], [20, 'blocked', 'merge', { detail: 'Blocked.' }], [30, 'activity', 'merge']]));
  assert.deepEqual(result.steps.map(each => each.parts.map(item => item.kind)), [['idle'], ['idle']]);
});

test('blocked time while a question is open is waiting on you', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'merge'], [10, 'blocked', 'merge'], [12, 'question', 'merge'], [20, 'activity', 'merge']]));
  assert.deepEqual(result.steps[0].parts.map(item => item.kind), ['idle', 'waiting']);
});

test('the story ends at the merged event and nothing after it counts', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'ci'], [10, 'pr-ready', 'merge'], [30, 'merged', 'retro'],
    [35, 'assign-worker', 'retro', { worker: w1 }], [40, 'question', 'retro'], [50, 'handoff', 'closed'],
  ]));
  assert.equal(result.end, T(30));
  assert.deepEqual(result.steps, [step('ci', 0, part(0, 'idle')), step('merge', 10, part(10, 'idle'))]);
});

test('a merge during the retro ends the bar at the first merged event', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'ci'], [10, 'retro-start', 'retro'], [11, 'assign-worker', 'retro', { worker: w1 }],
    [20, 'merged', 'retro'], [25, 'merged', 'retro'], [30, 'release-worker', 'retro', { worker: w1 }],
  ]));
  assert.equal(result.end, T(20));
  assert.deepEqual(result.steps, [step('ci', 0, part(0, 'idle')), step('retro', 10, part(10, 'idle'), part(11, 'working'))]);
});

test('a story without a merged event is running and has no end', async () => {
  const timelineOf = await load();
  assert.equal(timelineOf(events([[0, 'create', 'ci'], [10, 'activity', 'ci']])).end, null);
});

test('an event dated before the one ahead of it counts as the same moment', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [10, 'handoff', 'planning'], [5, 'question', 'planning'], [20, 'answer', 'planning'], [25, 'activity', 'planning']]));
  assert.deepEqual(result.steps, [step('scout', 0, part(0, 'idle')), step('planning', 10, part(10, 'waiting'), part(20, 'idle'))]);
  for (const each of result.steps) assert.ok(each.parts.every((item, index) => index === 0 || Date.parse(item.at) > Date.parse(each.parts[index - 1].at)));
});

test('a part or step of no length is dropped, except the last one of a running story', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'scout'], [5, 'assign-worker', 'scout', { worker: w1 }], [5, 'release-worker', 'scout', { worker: w1 }],
    [10, 'handoff', 'planning'], [10, 'handoff', 'approval'], [20, 'plan', 'approval'],
  ]));
  assert.deepEqual(result.steps, [step('scout', 0, part(0, 'idle')), step('approval', 10, part(10, 'waiting'))]);
});

test('the last step of a running story keeps a part of no length', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [10, 'handoff', 'planning'], [10, 'question', 'planning']]));
  assert.deepEqual(result.steps.at(-1), step('planning', 10, part(10, 'waiting')));
});

test('neighbouring parts of one step with the same kind join', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'planning'], [5, 'activity', 'planning'], [9, 'activity', 'planning'], [12, 'question', 'planning'], [14, 'question', 'planning'], [30, 'activity', 'planning']]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(12, 'waiting')]);
});

test('parts of different steps with the same kind stay separate', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'scout'], [10, 'handoff', 'planning'], [20, 'activity', 'planning']]));
  assert.equal(result.steps.length, 2);
  assert.deepEqual(result.steps.map(each => each.parts.length), [1, 1]);
});

test('a missing history has no timeline', async () => {
  const timelineOf = await load();
  assert.equal(timelineOf(undefined), null);
  assert.equal(timelineOf(null), null);
});

test('events of one instant written differently keep the first spelling', async () => {
  const timelineOf = await load();
  const history = events([[0, 'create', 'scout'], [10, 'handoff', 'planning'], [10, 'question', 'approval']]);
  history[1].at = '2026-11-01T09:10:00.000Z';
  history[2].at = '2026-11-01T09:10:00Z';
  const result = timelineOf(history);
  assert.deepEqual(result.steps.map(each => each.phase), ['scout', 'approval']);
  assert.equal(result.steps[1].at, '2026-11-01T09:10:00.000Z');
  assert.equal(result.steps[1].parts[0].at, '2026-11-01T09:10:00.000Z');
});

test('events with no worker never throw and pair with each other', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [1, 'turn-started', 'testing'], [2, 'turn-ended', 'testing'], [3, 'release-worker', 'testing'],
    [5, 'turn-started', 'testing', { worker: w1 }], [6, 'turn-started', 'testing'], [8, 'turn-ended', 'testing'], [9, 'release-worker', 'testing'],
    [20, 'turn-ended', 'testing', { worker: w1 }], [30, 'activity', 'testing'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(1, 'working'), part(2, 'idle'), part(5, 'working'), part(20, 'idle')]);
});

test('a worker with no turn is not stopped by a release that has no worker', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'scout'], [1, 'assign-worker', 'scout', { worker: w1 }], [3, 'release-worker', 'scout'], [9, 'release-worker', 'scout', { worker: w1 }], [12, 'activity', 'scout'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(1, 'working'), part(9, 'idle')]);
});

test('a turn with no end stops at the release of its own worker, not another worker', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [5, 'turn-started', 'testing', { worker: w1 }], [8, 'release-worker', 'testing', { worker: w2 }],
    [12, 'release-worker', 'testing', { worker: w1 }], [20, 'activity', 'testing'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(5, 'working'), part(12, 'idle')]);
});

test('a worker with no turn works until its own release, not another worker\'s', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'scout'], [1, 'assign-worker', 'scout', { worker: w1 }], [4, 'release-worker', 'scout', { worker: w2 }],
    [9, 'release-worker', 'scout', { worker: w1 }], [20, 'activity', 'scout'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(1, 'working'), part(9, 'idle')]);
});

test('a turn is ended only by the turn-ended before the same worker starts again', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [10, 'turn-started', 'testing', { worker: w1 }], [15, 'release-worker', 'testing', { worker: w1 }],
    [20, 'turn-started', 'testing', { worker: w1 }], [30, 'turn-ended', 'testing', { worker: w1 }], [40, 'activity', 'testing'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(10, 'working'), part(15, 'idle'), part(20, 'working'), part(30, 'idle')]);
});

test('a turn is not bounded by another worker starting a turn', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([
    [0, 'create', 'testing'], [10, 'turn-started', 'testing', { worker: w1 }], [15, 'turn-started', 'testing', { worker: w2 }],
    [20, 'turn-ended', 'testing', { worker: w1 }], [30, 'turn-ended', 'testing', { worker: w2 }], [40, 'activity', 'testing'],
  ]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(10, 'working'), part(30, 'idle')]);
});

test('a turn-ended that is the last event ends its turn', async () => {
  const timelineOf = await load();
  const result = timelineOf(events([[0, 'create', 'testing'], [10, 'turn-started', 'testing', { worker: w1 }], [20, 'turn-ended', 'testing', { worker: w1 }]]));
  assert.deepEqual(result.steps[0].parts, [part(0, 'idle'), part(10, 'working'), part(20, 'idle')]);
});
