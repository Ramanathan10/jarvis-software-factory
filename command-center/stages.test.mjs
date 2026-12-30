import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phases } from '../mission-console/roles.mjs';
import { timelineOf } from './timeline.mjs';
import { eventsOf, gateResult, outcomeOf, questionsOf, returnsOf, shownStages, spansOf, stageOf, STAGES, visitsOf, workersOf } from './ui/stages.js';

const start = Date.parse('2026-12-01T10:00:00Z');
const history = (...list) => list.map(([type, phase, extra], index) => ({ seq: index + 1, at: new Date(start + index * 60000).toISOString(), type, phase, detail: type + ' ' + (index + 1), ...extra }));
const viewOf = (events, story = {}) => {
  const timeline = timelineOf(events);
  return { story: { phase: events.at(-1).phase, questions: [], timeline, ...story }, spans: spansOf(timeline, events), events };
};
const outcome = ({ story, spans, events }, stage) => outcomeOf(story, stage, spans, events);
const labels = ({ story, spans, events }) => Object.fromEntries(shownStages(story, spans).map(stage => [stage.id, outcomeOf(story, stage.id, spans, events).label]));

const shipped = history(
  ['create', 'scout'], ['handoff', 'planning'], ['plan', 'approval'], ['approve', 'testing'], ['handoff', 'red'], ['handoff', 'building'],
  ['handoff', 'gates'], ['handoff', 'mutation'], ['handoff', 'review'], ['handoff', 'publishing'], ['pr-opened', 'ci'], ['merged', 'retro'],
  ['assign-worker', 'retro', { worker: { id: 'w-retro', role: 'coordinator' } }], ['release-worker', 'retro'], ['lesson-pr', 'retro'],
  ['handoff', 'lessons', { detail: 'Two lessons.' }], ['handoff', 'closed', { detail: 'Lesson PR merged.' }], ['jarvis-turn-ended', 'closed']);

test('every phase but closed belongs to one stage', () => {
  assert.deepEqual(STAGES.flatMap(stage => stage.phases).sort(), Object.keys(phases).filter(phase => phase !== 'closed').sort());
  assert.equal(stageOf('closed'), '');
  assert.equal(stageOf('merge'), 'publishing');
});

test('what happens after the merge belongs to the retro, and the merge itself to the pull request', () => {
  const view = viewOf(shipped, { retro: { mergedAt: shipped[11].at } });
  assert.deepEqual(eventsOf(view.spans, shipped, ['retro']).map(event => event.seq), [13, 14, 15, 16]);
  assert.deepEqual(eventsOf(view.spans, shipped, ['lessons']).map(event => event.seq), [17]);
  assert.equal(eventsOf(view.spans, shipped, ['publishing', 'ci', 'merge']).at(-1).type, 'merged');
  assert.deepEqual(workersOf(eventsOf(view.spans, shipped, ['retro'])).map(worker => worker.id), ['w-retro']);
  assert.deepEqual(labels(view), { scout: 'Done', planning: 'Approved', testing: 'Done', building: 'Done', gates: 'Done', review: 'Passed', publishing: 'Merged', retro: 'Done' });
});

test('a merged story reads its retro as done before its history loads', () => {
  const story = { phase: 'closed', retro: { mergedAt: shipped[11].at }, timeline: timelineOf(shipped) };
  assert.equal(outcomeOf(story, 'retro', spansOf(story.timeline, []), []).label, 'Done');
  assert.deepEqual(spansOf(null, shipped), []);
});

test('a merge while the retro is running keeps one retro visit', () => {
  const events = history(['create', 'ci'], ['retro-start', 'retro'], ['merged', 'retro'], ['handoff', 'closed', { detail: 'Lessons.' }]);
  const view = viewOf(events, { retro: { mergedAt: events[2].at } });
  assert.equal(visitsOf(view.spans, 'retro').length, 1);
  assert.deepEqual(eventsOf(view.spans, events, ['retro']).map(event => event.seq), [3, 4]);
});

test('a stage whose last visit was sent back says so, and one left clean afterwards does not', () => {
  const list = [['create', 'building'], ['handoff', 'gates'], ['handoff', 'mutation'], ['handoff', 'review'], ['return-to-build', 'building']];
  const back = viewOf(history(...list));
  assert.deepEqual(outcome(back, 'review'), { state: 'returned', label: 'Sent back' });
  assert.deepEqual(outcome(back, 'building'), { state: 'current', label: 'Current stage' });
  const clean = viewOf(history(...list, ['handoff', 'gates'], ['handoff', 'mutation'], ['handoff', 'review'], ['handoff', 'publishing']));
  assert.deepEqual(outcome(clean, 'review'), { state: 'done', label: 'Passed' });
  const declined = viewOf(history(['create', 'planning'], ['plan', 'approval'], ['plan-feedback', 'planning']));
  assert.equal(outcome(declined, 'planning').label, 'Current stage');
  assert.equal(visitsOf(declined.spans, 'planning').length, 1);
  assert.equal(outcome(viewOf(history(['create', 'planning'], ['plan', 'approval'], ['merged', 'closed'])), 'planning').label, 'Done');
});

test('a stage entered by a return carries the reason and where it came from, newest first', () => {
  const events = history(['create', 'testing'], ['handoff', 'red'], ['handoff', 'building'], ['handoff', 'gates'], ['return-to-testing', 'testing', { detail: 'A mutant survived.' }],
    ['handoff', 'red'], ['handoff', 'building'], ['handoff', 'gates'], ['handoff', 'mutation'], ['return-to-testing', 'testing', { detail: 'Another one.' }]);
  const { spans } = viewOf(events);
  assert.deepEqual(returnsOf(spans, events, 'testing').map(item => [item.event.detail, item.from]), [['Another one.', 'mutation'], ['A mutant survived.', 'gates']]);
  assert.deepEqual(returnsOf(spans, events, 'building'), []);
  const replanned = history(['create', 'planning'], ['plan', 'approval'], ['approve', 'building'], ['replan', 'planning', { detail: 'The scope grew.' }]);
  assert.deepEqual(returnsOf(viewOf(replanned).spans, replanned, 'planning').map(item => [item.event.detail, item.from]), [['The scope grew.', 'building']]);
  assert.equal(visitsOf(spans, 'testing').length, 3);
  assert.equal(visitsOf(spans, 'gates').length, 2);
});

test('optional stages show only when planned, reached or current', () => {
  const ids = (events, story) => { const view = viewOf(events, story); return shownStages(view.story, view.spans).map(stage => stage.id); };
  const early = history(['create', 'scout'], ['handoff', 'planning']);
  const usual = ['scout', 'planning', 'testing', 'building', 'gates', 'review', 'publishing', 'retro'];
  assert.deepEqual(ids(early), usual);
  assert.deepEqual(ids(early, { comparisonRequested: false }), usual);
  assert.ok(ids(early, { comparisonRequested: true }).includes('comparison'));
  assert.ok(ids(early, { diagramRequested: 'The flow.' }).includes('diagram'));
  assert.ok(ids(history(['create', 'ci'], ['pr-review-start', 'pr-review'])).includes('pr-review'));
  assert.ok(ids(history(['create', 'ci'], ['pr-review-start', 'pr-review'], ['handoff', 'ci'])).includes('pr-review'));
});

test('the scout stage shows only for a story that is in scout or has been', () => {
  const ids = events => { const view = viewOf(events); return shownStages(view.story, view.spans).map(stage => stage.id); };
  assert.ok(ids(history(['create', 'scout'])).includes('scout'));
  assert.ok(ids(history(['create', 'scout'], ['handoff', 'planning'], ['plan', 'approval'])).includes('scout'));
  assert.equal(ids(history(['create', 'planning']))[0], 'planning');
  assert.ok(!ids(history(['create', 'planning'], ['plan', 'approval'], ['approve', 'testing'])).includes('scout'));
  assert.ok(!ids(history(['create', 'planning'], ['merged', 'closed'])).includes('scout'));
});

test('a stage a closed story never entered is skipped, and one an open story has not reached is not started', () => {
  assert.equal(outcome(viewOf(history(['create', 'building'], ['merged', 'closed'])), 'review').label, 'Skipped');
  assert.equal(outcome(viewOf(history(['create', 'building'])), 'review').label, 'Not started');
});

test('a gate result takes the newest pass, and marks counts an earlier pass left', () => {
  const own = history(['handoff', 'mutation', { counts: { passed: 4, failed: 0 } }], ['handoff', 'review', { counts: { killed: 2, total: 2 } }], ['handoff', 'mutation'], ['handoff', 'review', { notRun: 'Docs only.' }]);
  assert.deepEqual(gateResult(own), [{ kind: 'tests', counts: { passed: 4, failed: 0 }, earlier: true }, { kind: 'mutants', notRun: 'Docs only.' }]);
  assert.deepEqual(gateResult(own.slice(0, 2)), [{ kind: 'tests', counts: { passed: 4, failed: 0 } }, { kind: 'mutants', counts: { killed: 2, total: 2 } }]);
  assert.deepEqual(gateResult([]), []);
});

test('settled questions are listed in the stage they were asked in, and open ones are left to the decision card', () => {
  const events = history(['create', 'planning'], ['question', 'planning', { detail: 'Which one?' }], ['answer', 'planning', { question: 'q1' }], ['plan', 'approval'], ['approve', 'testing'],
    ['answer', 'testing', { question: 'q2' }], ['activity', 'testing']);
  const questions = [{ id: 'q1', prompt: 'Which one? ', answer: 'This one' }, { id: 'q2', prompt: 'Not in the events', answer: 'Yes' }, { id: 'q3', prompt: 'Gone', withdrawn: { reason: 'Moot.' } }, { id: 'q4', prompt: 'Still open' }];
  const { story, spans } = viewOf(events, { questions });
  const ids = stage => questionsOf(story, spans, events, stage).map(question => question.id);
  assert.deepEqual(ids('planning'), ['q1']);
  assert.deepEqual(ids('testing'), ['q2']);
  assert.deepEqual(ids(), ['q1', 'q2', 'q3']);
});

test('an incremental pass supersedes older mutation counts without claiming a skip', () => {
  const reusedPass = 'b'.repeat(40);
  const events = [
    { type: 'handoff', phase: 'review', seq: 1, counts: { killed: 2, total: 2 } },
    { type: 'handoff', phase: 'review', seq: 2, reusedPass },
  ];
  assert.deepEqual(gateResult(events), [{ kind: 'mutants', reusedPass }]);
});
