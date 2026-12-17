import assert from 'node:assert/strict';
import { test } from 'node:test';

const load = async () => {
  const module = await import('./ui/timeline.js').catch(() => ({}));
  for (const name of ['duration', 'measure', 'share', 'totalsText', 'stepText', 'nextIndex']) assert.equal(typeof module[name], 'function', 'command-center/ui/timeline.js must export ' + name);
  return module;
};

const MIN = 60000;
const zero = Date.UTC(2026, 10, 1, 9, 0, 0);
const T = minutes => new Date(zero + minutes * MIN).toISOString();
const part = (minutes, kind) => ({ kind, at: T(minutes) });
const step = (phase, minutes, ...parts) => ({ phase, at: T(minutes), parts });
const kinds = (working = 0, waiting = 0, idle = 0) => ({ working, waiting, idle });

test('duration uses the page format, with "<1m" under a minute and "0m" for nothing', async () => {
  const { duration } = await load();
  assert.equal(duration(0), '0m');
  assert.equal(duration(1), '<1m');
  assert.equal(duration(59999), '<1m');
  assert.equal(duration(MIN), '1m');
  assert.equal(duration(59 * MIN + 59999), '59m');
  assert.equal(duration(60 * MIN), '1h 0m');
  assert.equal(duration((6 * 60 + 29) * MIN), '6h 29m');
  assert.equal(duration(23 * 60 * MIN + 59 * MIN), '23h 59m');
  assert.equal(duration(26 * 60 * MIN), '1d 2h');
  assert.equal(duration((50 * 60 + 40) * MIN), '2d 2h');
});

test('measure totals a finished timeline from its first step to its end and ignores now', async () => {
  const { measure } = await load();
  const timeline = { start: T(0), end: T(100), steps: [step('planning', 0, part(0, 'working'), part(40, 'waiting'), part(90, 'idle')), step('building', 100 - 5, part(95, 'working'))] };
  for (const now of [zero + 100 * MIN, zero + 5000 * MIN]) {
    const measured = measure(timeline, now);
    assert.equal(measured.total, 100 * MIN);
    assert.deepEqual(measured.kinds, kinds(45 * MIN, 50 * MIN, 5 * MIN));
    assert.equal(measured.steps.length, 2);
    assert.equal(measured.steps[0].phase, 'planning');
    assert.equal(measured.steps[0].length, 95 * MIN);
    assert.deepEqual(measured.steps[0].kinds, kinds(40 * MIN, 50 * MIN, 5 * MIN));
    assert.deepEqual(measured.steps[0].parts.map(each => [each.kind, each.length]), [['working', 40 * MIN], ['waiting', 50 * MIN], ['idle', 5 * MIN]]);
    assert.equal(measured.steps[1].length, 5 * MIN);
    assert.deepEqual(measured.steps[1].kinds, kinds(5 * MIN));
  }
});

test('measure runs a story with no end to now', async () => {
  const { measure } = await load();
  const timeline = { start: T(0), end: null, steps: [step('planning', 0, part(0, 'working'), part(10, 'waiting'))] };
  const measured = measure(timeline, zero + 30 * MIN);
  assert.equal(measured.total, 30 * MIN);
  assert.deepEqual(measured.kinds, kinds(10 * MIN, 20 * MIN, 0));
  assert.equal(measured.steps[0].parts[1].length, 20 * MIN);
  const later = measure(timeline, zero + 45 * MIN);
  assert.equal(later.total, 45 * MIN);
  assert.equal(later.kinds.waiting, 35 * MIN);
});

test('a page clock behind the server gives the last part no length, so waiting never exceeds the total', async () => {
  const { measure } = await load();
  const timeline = { start: T(0), end: null, steps: [step('planning', 0, part(0, 'working'), part(10, 'waiting'))] };
  const measured = measure(timeline, zero + 4 * MIN);
  assert.equal(measured.steps[0].parts[1].length, 0);
  assert.equal(measured.total, 10 * MIN);
  assert.equal(measured.kinds.waiting, 0);
  assert.ok(measured.kinds.waiting <= measured.total);
});

test('measure keeps unrounded times and counts idle in the total', async () => {
  const { measure } = await load();
  const timeline = { start: T(0), end: T(10), steps: [step('planning', 0, part(0, 'idle'), part(5.5, 'waiting'))] };
  const measured = measure(timeline, zero);
  assert.equal(measured.total, 10 * MIN);
  assert.equal(measured.kinds.idle, 5.5 * MIN);
  assert.equal(measured.kinds.waiting, 4.5 * MIN);
});

test('share is the part of the total, rounded down to a whole percent', async () => {
  const { share } = await load();
  assert.equal(share(160 * MIN, 389 * MIN), '41%');
  assert.equal(share(419, 1000), '41%');
  assert.equal(share(999, 1000), '99%');
  assert.equal(share(1000, 1000), '100%');
  assert.equal(share(4, 1000), '<1%');
  assert.equal(share(1, 100), '1%');
  assert.equal(share(36 * 1000, 3600 * 1000), '1%');
  assert.equal(share(0, 1000), '0%');
  assert.equal(share(29, 100), '29%');
  assert.equal(share(57, 100), '57%');
});

test('share is empty when the total is nothing', async () => {
  const { share } = await load();
  assert.equal(share(0, 0), '');
});

test('totalsText reads as the owner\'s example', async () => {
  const { totalsText } = await load();
  assert.equal(totalsText({ total: (6 * 60 + 29) * MIN, kinds: kinds(0, 160 * MIN, 0), steps: [] }), '6h 29m total · 2h 40m waiting on you (41%)');
});

test('totalsText with no wait reads 0m and 0%', async () => {
  const { totalsText } = await load();
  assert.equal(totalsText({ total: 90 * MIN, kinds: kinds(60 * MIN, 0, 30 * MIN), steps: [] }), '1h 30m total · 0m waiting on you (0%)');
});

test('totalsText with a wait under a minute reads "<1m" and its share', async () => {
  const { totalsText } = await load();
  assert.equal(totalsText({ total: 10 * MIN, kinds: kinds(0, 30000, 0), steps: [] }), '10m total · <1m waiting on you (5%)');
  assert.equal(totalsText({ total: 1000 * MIN, kinds: kinds(0, 30000, 0), steps: [] }), '16h 40m total · <1m waiting on you (<1%)');
});

test('totalsText with all of the time waiting reads 100%', async () => {
  const { totalsText } = await load();
  assert.equal(totalsText({ total: 2 * 60 * MIN, kinds: kinds(0, 2 * 60 * MIN, 0), steps: [] }), '2h 0m total · 2h 0m waiting on you (100%)');
});

test('totalsText for a total of nothing has no share', async () => {
  const { totalsText } = await load();
  assert.equal(totalsText({ total: 0, kinds: kinds(), steps: [] }), '0m total · 0m waiting on you');
});

test('totalsText of a measured finished timeline stops at the merge', async () => {
  const { measure, totalsText } = await load();
  const timeline = { start: T(0), end: T(200), steps: [step('planning', 0, part(0, 'waiting', ), part(100, 'idle'))] };
  assert.equal(totalsText(measure(timeline, zero + 9999 * MIN)), '3h 20m total · 1h 40m waiting on you (50%)');
});

test('stepText names the step, its time and the time per kind, leaving out a kind with no time', async () => {
  const { stepText } = await load();
  assert.equal(stepText('Planning', { length: 130 * MIN, kinds: kinds(40 * MIN, 80 * MIN, 10 * MIN) }), 'Planning 2h 10m: agents working 40m, waiting on you 1h 20m, idle 10m');
  assert.equal(stepText('Implementation', { length: 25 * MIN, kinds: kinds(25 * MIN, 0, 0) }), 'Implementation 25m: agents working 25m');
  assert.equal(stepText('Plan approval', { length: 30000, kinds: kinds(0, 30000, 0) }), 'Plan approval <1m: waiting on you <1m');
});

test('stepText carries no share', async () => {
  const { stepText } = await load();
  assert.doesNotMatch(stepText('Planning', { length: 130 * MIN, kinds: kinds(40 * MIN, 80 * MIN, 10 * MIN) }), /%/);
});

test('nextIndex moves with the arrow keys, Home and End, and stops at the ends', async () => {
  const { nextIndex } = await load();
  assert.equal(nextIndex('ArrowRight', 1, 5), 2);
  assert.equal(nextIndex('ArrowLeft', 3, 5), 2);
  assert.equal(nextIndex('ArrowRight', 4, 5), 4);
  assert.equal(nextIndex('ArrowLeft', 0, 5), 0);
  assert.equal(nextIndex('Home', 3, 5), 0);
  assert.equal(nextIndex('End', 1, 5), 4);
  assert.equal(nextIndex('End', 0, 1), 0);
});

test('duration moves to days at exactly 24 hours', async () => {
  const { duration } = await load();
  assert.equal(duration(1439 * MIN), '23h 59m');
  assert.equal(duration(1440 * MIN), '1d 0h');
  assert.equal(duration(1441 * MIN), '1d 0h');
});

test('stepText of a step with no time in any kind names only the step and its length', async () => {
  const { stepText } = await load();
  assert.equal(stepText('Planning', { length: 0, kinds: kinds() }), 'Planning 0m');
});

test('nextIndex leaves the index alone for any other key', async () => {
  const { nextIndex } = await load();
  for (const key of ['Tab', 'Enter', 'a', 'ArrowUp', 'ArrowDown', 'PageDown', '']) assert.equal(nextIndex(key, 2, 5), 2, key);
});
