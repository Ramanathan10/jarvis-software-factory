import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as run } from 'node:test';
import { canReach, eventInputs, explore, follow, guarded, jarvisEvents, jarvisInputs, jarvisTable, modeInputs, unguarded } from './lifecycle-model.mjs';
import { phases } from './roles.mjs';
import * as storeModule from './store.mjs';
import { openStore, workerPhases } from './store.mjs';

const skip = process.env.SF_MODEL_CHECK === '1' ? false
  : 'the lifecycle model explores about 600,000 story states and takes half an hour or more; node affected-tests.mjs and the Tests workflow run it, and SF_MODEL_CHECK=1 runs it here.';
const test = skip ? name => run(name, { skip }, () => {}) : run;
const began = Date.now();
const progress = ({ states, done }) => console.error('lifecycle model: ' + states + ' story states found, ' + done + ' explored, ' +
  Math.round((Date.now() - began) / 1000) + ' s');
const states = skip ? new Map() : explore({ progress });
const live = [...states].filter(([, node]) => !node.state.deleted);
const story = node => node.path.join(' → ') || 'create';
const open = question => !question.answer && !question.withdrawn;
const edgeTo = (id, type) => states.get(id).edges.find(edge => edge.type === type)?.to;

run('the explorer covers every field a store guard reads, checked even when exploring is skipped because it only reads the source', () => {
  const read = new Set([...readFileSync(new URL('./store.mjs', import.meta.url), 'utf8').matchAll(/\bstory\.(\w+)/g)].map(match => match[1]));
  const unknown = [...read].filter(field => !guarded.includes(field) && !unguarded.includes(field));
  assert.deepEqual(unknown, [], 'store.mjs reads story.' + unknown.join(', story.') + '. Add it to `guarded` in lifecycle-model.mjs ' +
    'and to `abstract` and `concrete` if a guard reads it, or to `unguarded` if only the dashboard does.');
});

test('every reachable phase is a console phase, and every console phase is reachable', () => {
  const reached = new Set(live.map(([, node]) => node.state.phase));
  assert.deepEqual([...reached].filter(phase => !phases[phase]), [], 'store.mjs moves a story to a phase roles.mjs does not list');
  assert.deepEqual(Object.keys(phases).filter(phase => !reached.has(phase)), [], 'roles.mjs lists a phase no event reaches');
});

test('a story that is not being cleaned up can always still merge', () => {
  const shipping = new Map([...states].map(([id, node]) => [id, { ...node, edges: node.edges.filter(edge => !edge.type.includes('cleanup')) }]));
  const ships = canReach(shipping, state => state.phase === 'closed');
  const stuck = live.filter(([id, node]) => !node.state.cleanup && !ships.has(id));
  assert.deepEqual(stuck.map(([, node]) => story(node)), [], 'these stories can never reach closed');
});

test('the merge of a registered pull request from ci, merge or pr-review holds the story in retro unless the retro finished, and the retro handoff then closes it', () => {
  const inShip = live.filter(([, { state }]) => state.pr && ['ci', 'merge', 'pr-review'].includes(state.phase) && !state.cleanup);
  assert.ok(inShip.some(([, { state }]) => !state.retro?.completed), 'the explorer reaches ci, merge or pr-review with no finished retro');
  const wrong = [];
  for (const [id, { state }] of inShip) {
    const release = state.worker ? ['release-worker'] : [];
    const result = follow(states, id, [...release, 'merged']);
    if (state.retro?.completed) {
      if (result?.phase !== 'closed') wrong.push('merged did not close after ' + story(states.get(id)));
    } else if (result?.phase !== 'retro' || !result.retro?.merged || result.worker || result.blocked) wrong.push('merged did not hold the story in retro after ' + story(states.get(id)));
    else if (follow(states, id, [...release, 'merged', 'handoff'])?.phase !== 'closed') wrong.push('the retro handoff did not close the story after ' + story(states.get(id)));
  }
  assert.deepEqual(wrong, [], 'these merges closed or held the story the wrong way');
});

const merging = live.filter(([, { state }]) => state.pr && state.phase !== 'closed' && !state.cleanup);
const closesDirectly = state => state.retro?.completed;

test('merged during other work closes a story whose retro finished and otherwise holds it in retro until the retro handoff closes it', () => {
  const midWork = merging.filter(([, { state }]) => !['retro', 'lessons'].includes(state.phase) && !closesDirectly(state));
  assert.ok(midWork.some(([, { state }]) => state.phase === 'diagram') && midWork.some(([, { state }]) => state.phase === 'building'), 'the explorer reaches diagram and building with a registered PR');
  assert.ok(merging.some(([, { state }]) => !['ci', 'merge', 'pr-review', 'retro'].includes(state.phase) && state.retro?.completed), 'the explorer reaches open work after a finished retro');
  const wrong = [];
  for (const [id, { state }] of merging.filter(([, { state }]) => !['retro', 'lessons'].includes(state.phase))) {
    const release = state.worker ? ['release-worker'] : [];
    const held = follow(states, id, [...release, 'merged']);
    if (!held) wrong.push('merged was refused after ' + story(states.get(id)));
    else if (closesDirectly(state) ? held.phase !== 'closed' : held.phase !== 'retro' || !held.retro?.merged || held.worker || held.blocked) wrong.push('merged did not close or hold the story after ' + story(states.get(id)));
    else if (!closesDirectly(state) && follow(states, id, [...release, 'merged', 'handoff'])?.phase !== 'closed') wrong.push('the retro handoff did not close the merged story after ' + story(states.get(id)));
  }
  assert.deepEqual(wrong, []);
});

test('an observation of the registered PR is accepted in every open phase, and outside ci, merge and pr-review only a merged or closed one changes the story', () => {
  const watching = ['ci', 'merge', 'pr-review'];
  const outside = merging.filter(([, { state }]) => !watching.includes(state.phase));
  assert.ok(outside.length, 'the explorer reaches open phases outside ci, merge and pr-review with a registered PR');
  const wrong = [];
  for (const [id, node] of merging) {
    const seen = status => node.edges.filter(edge => edge.type === 'pr-observed' && edge.input.url.endsWith('/pull/1') && edge.input.observation.status === status);
    if (!seen('merged').length) wrong.push('a merge was not observable after ' + story(node));
    if (watching.includes(node.state.phase)) continue;
    for (const edge of [...seen('passed'), ...seen('failed')]) if (edge.to !== id) wrong.push(edge.input.observation.status + ' changed the story after ' + story(node));
    for (const edge of seen('merged')) if (states.get(edge.to).state.prObservation?.status !== 'merged') wrong.push('a merge was not stored after ' + story(node));
  }
  assert.deepEqual(wrong, []);
});

test('from retro, merged then the retro handoff closes the story, and a merged retro takes neither a second merge nor a replan', () => {
  const after = (id, type) => states.get(id).edges.find(edge => edge.type === type)?.to;
  const retros = live.filter(([, { state }]) => state.phase === 'retro' && state.pr && !state.cleanup && !state.blocked);
  assert.ok(retros.some(([, { state }]) => state.worker) && retros.some(([, { state }]) => !state.worker), 'the explorer reaches retro with and without a worker');
  const wrong = [];
  for (const [id, { state }] of retros) {
    const merged = state.retro?.merged;
    if (merged) {
      for (const type of ['merged', 'replan']) if (after(id, type)) wrong.push(type + ' was accepted on a merged retro after ' + story(states.get(id)));
    } else {
      const held = after(id, 'merged');
      const heldState = held && states.get(held).state;
      if (heldState?.phase !== 'retro' || !heldState.retro?.merged) wrong.push('merged did not hold the retro after ' + story(states.get(id)));
      else if (Boolean(heldState.worker) !== Boolean(state.worker)) wrong.push('merged changed the retro worker after ' + story(states.get(id)));
    }
    if ((merged || after(id, 'merged')) && !state.retro?.lessons) {
      const held = merged ? id : after(id, 'merged');
      const idle = states.get(held).state.worker ? after(held, 'release-worker') : held;
      const pending = idle && states.get(idle).state.questions.some(open);
      if (pending && after(idle, 'handoff')) wrong.push('the closing retro handoff was accepted with an open question after ' + story(states.get(id)) + ' then merged');
      const settled = pending ? after(idle, 'answer') : idle;
      const closed = settled && after(settled, 'handoff');
      if (!closed || states.get(closed).state.phase !== 'closed') wrong.push('the retro handoff did not close the story after ' + story(states.get(id)) + ' then merged' + (pending ? ' and an answer' : ''));
    }
  }
  assert.deepEqual(wrong, []);
});

test('a worker is assigned only in a phase that has one, and a phase never changes under it', () => {
  assert.deepEqual(live.filter(([, { state }]) => state.worker && !workerPhases.has(state.phase)).map(([, node]) => story(node)), []);
  for (const [, node] of live) {
    for (const edge of node.edges) {
      const next = states.get(edge.to).state;
      if (node.state.worker && !next.deleted && next.phase !== node.state.phase) assert.fail(edge.type + ' changed the phase with a worker assigned, after ' + story(node));
    }
  }
});

test('a story awaiting cleanup never changes phase', () => {
  for (const [, node] of live.filter(([, { state }]) => state.cleanup)) {
    for (const edge of node.edges) {
      const next = states.get(edge.to).state;
      if (!next.deleted) assert.equal(next.phase, node.state.phase, edge.type + ' moved a story awaiting cleanup, after ' + story(node));
    }
  }
});

test('the store accepts every event the Jarvis phase table records, in or into its phases', () => {
  const table = jarvisTable(readFileSync(new URL('../skills/jarvis/SKILL.md', import.meta.url), 'utf8'));
  assert.ok(table.length >= 9, 'the Jarvis phase table was not found');
  const notEvents = new Set(['before', 'after', 'diagram', 'recording', 'document', 'pipeline', 'comparison', 'run', 'pull-request']);
  const missing = [];
  for (const { row, phases: rowPhases, events } of table) {
    for (const type of events.filter(type => !notEvents.has(type) && type !== 'create')) {
      const accepted = live.some(([, node]) => node.edges.some(edge => edge.type === type &&
        (rowPhases.includes(node.state.phase) || rowPhases.includes(states.get(edge.to).state.phase))));
      if (!accepted) missing.push(row + ': ' + type);
    }
  }
  assert.deepEqual(missing, [], 'skills/jarvis/SKILL.md tells Jarvis to record events the store refuses in those phases');
});

test('the Jarvis phase table sends a publishing story back to build, and the store accepts it', () => {
  const table = jarvisTable(readFileSync(new URL('../skills/jarvis/SKILL.md', import.meta.url), 'utf8'));
  const row = table.find(item => item.phases.includes('publishing') && item.phases.includes('ci'));
  assert.ok(row, 'no Jarvis phase table row covers publishing and ci');
  for (const type of ['return-to-build', 'question', 'blocked', 'pr-opened']) assert.ok(row.events.includes(type), 'the publishing row does not name ' + type);
  assert.ok(live.some(([, node]) => node.state.phase === 'publishing' && node.edges.some(edge => edge.type === 'return-to-build')), 'the store refuses return-to-build in publishing');
});

test('a background Jarvis turn changes nothing but its own record, is never refused by a blocker or cleanup, and never runs twice', () => {
  const around = explore({ inputs: jarvisInputs });
  const others = state => JSON.stringify({ ...state, jarvis: undefined });
  const wrong = [];
  for (const [, node] of around) {
    if (node.state.deleted) continue;
    const accepted = new Set(node.edges.map(edge => edge.type));
    const jarvis = node.state.jarvis;
    const expected = { 'jarvis-woken': !jarvis, 'jarvis-turn-started': !jarvis?.turn, 'jarvis-turn-ended': Boolean(jarvis) };
    for (const type of jarvisEvents) if (accepted.has(type) !== expected[type]) wrong.push(type + (expected[type] ? ' refused' : ' accepted') + ' after ' + story(node));
    for (const edge of node.edges.filter(edge => jarvisEvents.includes(edge.type))) {
      if (others(around.get(edge.to).state) !== others(node.state)) wrong.push(edge.type + ' changed the story after ' + story(node));
    }
    const asked = node.state.questions.some(question => question.id === 'action-jarvis-1');
    if (!asked && !node.edges.some(edge => edge.type === 'question' && edge.input.question === 'action-jarvis-1')) wrong.push('the Jarvis failure question was refused after ' + story(node));
  }
  assert.ok([...around.values()].some(node => node.state.blocked && node.state.jarvis?.turn), 'no blocked story with a Jarvis turn was reached');
  assert.ok([...around.values()].some(node => node.state.cleanup && node.state.jarvis?.turn), 'no story awaiting cleanup with a Jarvis turn was reached');
  assert.deepEqual(wrong, []);
});

test('PR review is reached from an open PR, a merge closes it, and a retro never starts from it', () => {
  const reviewing = live.filter(([, { state }]) => state.phase === 'pr-review');
  assert.ok(reviewing.length, 'no event moves a story into pr-review');
  const entries = live.flatMap(([, node]) => node.edges.filter(edge => states.get(edge.to).state.phase === 'pr-review' && node.state.phase !== 'pr-review')
    .map(edge => node.state.phase + ' ' + edge.type));
  assert.deepEqual([...new Set(entries)].sort(), ['ci pr-review-start', 'merge pr-review-start']);
  const refused = reviewing.filter(([, { state }]) => !state.cleanup).filter(([id, { state }]) => {
    const release = state.worker ? ['release-worker'] : [];
    const merged = follow(states, id, [...release, 'merged']);
    return state.retro?.completed ? merged?.phase !== 'closed' : merged?.phase !== 'retro' || follow(states, id, [...release, 'merged', 'handoff'])?.phase !== 'closed';
  });
  assert.deepEqual(refused.map(([, node]) => story(node)), [], 'a merge in pr-review did not hold the story in retro, or close it after a finished retro, after these events');
  const retro = reviewing.filter(([, node]) => node.edges.some(edge => edge.type === 'retro-start'));
  assert.deepEqual(retro.map(([, node]) => story(node)), [], 'a retro started from pr-review');
  const handoffs = new Set(reviewing.flatMap(([, node]) => node.edges.filter(edge => edge.type === 'handoff').map(edge => states.get(edge.to).state.phase)));
  assert.deepEqual([...handoffs], ['ci'], 'the PR review handoff returns to ci');
});

test('a review blocker sends a ready story back to CI without readiness', () => {
  let checked = 0;
  for (const [, node] of live) {
    if (node.state.phase !== 'merge' || node.state.prObservation?.blocking) continue;
    for (const edge of node.edges) {
      const review = edge.input.observation?.review;
      if (!review || !(review.changesRequested.length || review.unresolved || review.moreThreads)) continue;
      const next = states.get(edge.to).state;
      if (next.phase !== 'ci' || next.readyHead) assert.fail('the review left readiness after ' + story(node));
      checked++;
    }
  }
  assert.ok(checked, 'the explorer observes a blocker on a ready story');
});

test('readiness is refused while the observed review blocks it, and allowed once it does not', () => {
  const ci = live.filter(([, { state }]) => state.phase === 'ci' && !state.worker && !state.blocked && !state.cleanup && state.prObservation?.status === 'passed');
  const blocked = ci.filter(([, { state }]) => state.prObservation.blocking === true);
  const clear = ci.filter(([, { state }]) => state.prObservation.blocking === false);
  assert.ok(blocked.length && clear.length, 'the explorer reaches ci with both a blocking and a clear review');
  const ready = ([, node]) => node.edges.some(edge => edge.type === 'pr-ready' && states.get(edge.to).state.phase === 'merge');
  assert.deepEqual(blocked.filter(ready).map(([, node]) => story(node)), [], 'pr-ready was accepted while the review blocks it');
  assert.ok(clear.some(ready), 'pr-ready is never accepted once the review is clear');
});

test('readiness with a head needs a passed observation of that head, and without one only works before any observation', () => {
  const ci = live.filter(([, { state }]) => state.phase === 'ci' && !state.worker && !state.blocked && !state.cleanup);
  const accepted = (node, headed) => node.edges.filter(edge => edge.type === 'pr-ready' && Boolean(edge.input.head) === headed && states.get(edge.to).state.phase === 'merge');
  const wrong = ci.flatMap(([, node]) => accepted(node, true).filter(edge => {
    const seen = node.state.prObservation;
    return !(seen && seen.status === 'passed' && seen.head === edge.input.head);
  }).map(() => story(node)));
  assert.deepEqual(wrong, [], 'pr-ready with a head was accepted without a passed observation of that head');
  assert.ok(ci.some(([, node]) => node.state.prObservation?.status === 'passed' && node.state.prObservation.blocking === false && accepted(node, true).length),
    'pr-ready is never accepted from a ci state with a passed, clear observation');
  const headless = ci.filter(([, node]) => accepted(node, false).length && node.state.prObservation);
  assert.deepEqual(headless.map(([, node]) => story(node)), [], 'pr-ready without a head was accepted after an observation');
});

test('diagram work starts only from publishing, ci or merge and always returns to the phase it started from', () => {
  const open = ['publishing', 'ci', 'merge'];
  const started = live.flatMap(([, node]) => node.edges.filter(edge => edge.type === 'diagram-start').map(edge => ({ node, next: states.get(edge.to).state })));
  assert.ok(started.length, 'no event starts diagram work');
  const wrong = started.filter(({ node, next }) => !open.includes(node.state.phase) || next.phase !== 'diagram' || next.diagram?.returnPhase !== node.state.phase)
    .map(({ node }) => node.state.phase + ' diagram-start after ' + story(node));
  assert.deepEqual(wrong, [], 'diagram-start was accepted outside publishing, ci and merge, or stored another return phase');
  const early = live.filter(([, { state }]) => ['review', 'comparison'].includes(state.phase));
  assert.ok(early.some(([, { state }]) => state.phase === 'review') && early.some(([, { state }]) => state.phase === 'comparison'), 'the explorer reaches review and comparison');
  assert.deepEqual(early.filter(([, node]) => node.edges.some(edge => edge.type === 'diagram-start')).map(([, node]) => story(node)), [], 'diagram-start was accepted in review or comparison after these events');
  const returns = live.filter(([, { state }]) => state.phase === 'diagram').flatMap(([, node]) => node.edges.filter(edge => edge.type === 'handoff').map(edge => ({ node, next: states.get(edge.to).state })));
  assert.ok(returns.length, 'no handoff leaves diagram');
  assert.deepEqual(returns.filter(({ node, next }) => next.phase !== node.state.diagram.returnPhase).map(({ node }) => story(node)), [], 'a diagram handoff landed on a phase other than its return phase');
  const entered = new Set(started.map(({ node }) => node.state.phase));
  assert.deepEqual(open.filter(phase => !entered.has(phase)), [], 'diagram-start is never accepted in these phases');
  const back = new Set(returns.map(({ next }) => next.phase));
  assert.deepEqual([...back].sort(), [...open].sort(), 'a diagram handoff returns to each of publishing, ci and merge');
});

test('the explorer observes every status the store accepts for a pull request', () => {
  const statuses = eventInputs('evidence').filter(([type, input]) => type === 'pr-observed' && !input.observation.review).map(([, input]) => input.observation.status);
  assert.deepEqual([...new Set(statuses)].sort(), ['closed', 'failed', 'merged', 'no-checks', 'passed', 'running'], 'pr-observed inputs miss a status observePr accepts');
});

const publishing = live.filter(([, { state }]) => state.phase === 'publishing');
const staffed = publishing.filter(([, { state }]) => state.worker && !state.blocked && !state.cleanup);
const bare = publishing.filter(([, { state }]) => !state.worker && !state.blocked && !state.cleanup);

test('a worker can be assigned in publishing, and return-to-build leaves publishing for building only', () => {
  assert.ok(bare.some(([id]) => edgeTo(id, 'assign-worker')), 'assign-worker is never accepted in publishing');
  const back = publishing.filter(([id]) => edgeTo(id, 'return-to-build'));
  assert.ok(back.length, 'return-to-build is never accepted in publishing');
  const wrong = back.filter(([id]) => states.get(edgeTo(id, 'return-to-build')).state.phase !== 'building');
  assert.deepEqual(wrong.map(([, node]) => story(node)), [], 'return-to-build from publishing landed outside building');
});

test('return-to-build from ci or merge lands in building with no readiness, and waits for the worker and any blocker', () => {
  const open = live.filter(([, { state }]) => ['ci', 'merge'].includes(state.phase) && !state.worker && !state.blocked && !state.cleanup);
  assert.ok(open.some(([, { state }]) => state.phase === 'ci') && open.some(([, { state }]) => state.phase === 'merge' && state.readyHead), 'the explorer reaches ci and a ready merge with no worker');
  const refused = open.filter(([id]) => !edgeTo(id, 'return-to-build'));
  assert.deepEqual(refused.map(([, node]) => story(node)), [], 'return-to-build was refused in ci or merge');
  const wrong = open.map(([id]) => states.get(edgeTo(id, 'return-to-build'))).filter(node => node && (node.state.phase !== 'building' || node.state.readyHead));
  assert.deepEqual(wrong.map(node => story(node)), [], 'return-to-build from ci or merge landed outside building or kept readyHead');
  const staffed = live.filter(([, { state }]) => ['ci', 'merge'].includes(state.phase) && state.worker && !state.cleanup);
  assert.ok(staffed.length, 'the explorer reaches ci or merge with a worker');
  assert.deepEqual(staffed.filter(([id]) => edgeTo(id, 'return-to-build')).map(([, node]) => story(node)), [], 'return-to-build was accepted with a worker assigned');
});

test('return-to-testing leads from building, gates or mutation to testing with no worker assigned, and from nowhere else', () => {
  const sources = ['building', 'gates', 'mutation'];
  const open = live.filter(([, { state }]) => state.harness && !state.blocked && !state.cleanup);
  const due = open.filter(([, { state }]) => sources.includes(state.phase) && !state.worker);
  for (const phase of sources) assert.ok(due.some(([, { state }]) => state.phase === phase), 'the explorer reaches ' + phase + ' with no worker');
  assert.ok(open.some(([, { state }]) => sources.includes(state.phase) && state.worker), 'the explorer reaches these phases with a worker');
  const missed = due.filter(([id]) => !edgeTo(id, 'return-to-testing') || states.get(edgeTo(id, 'return-to-testing')).state.phase !== 'testing');
  assert.deepEqual(missed.slice(0, 5).map(([, node]) => story(node)), [], 'return-to-testing did not reach testing');
  const dueIds = new Set(due.map(([id]) => id));
  const extra = open.filter(([id]) => !dueIds.has(id) && edgeTo(id, 'return-to-testing'));
  assert.deepEqual(extra.slice(0, 5).map(([, node]) => story(node)), [], 'return-to-testing was accepted with a worker assigned or outside building, gates and mutation');
});

test('readiness is refused while the observed head conflicts with main, and allowed otherwise', () => {
  const ci = live.filter(([, { state }]) => state.phase === 'ci' && !state.worker && !state.blocked && !state.cleanup && !state.prOwed && state.prObservation?.status === 'passed' && state.prObservation.blocking !== true);
  const conflicting = ci.filter(([, { state }]) => state.prObservation.conflicting);
  const clean = ci.filter(([, { state }]) => !state.prObservation.conflicting && state.prObservation.blocking === false);
  assert.ok(conflicting.length && clean.length, 'the explorer reaches ci with a passed, clear observation that conflicts and one that does not');
  const ready = ([, node]) => node.edges.some(edge => edge.type === 'pr-ready' && edge.input.head === node.state.prObservation.head && states.get(edge.to).state.phase === 'merge');
  assert.deepEqual(conflicting.filter(ready).map(([, node]) => story(node)), [], 'pr-ready was accepted on a head that conflicts with main');
  assert.deepEqual(clean.filter(node => !ready(node)).map(([, node]) => story(node)), [], 'pr-ready was refused on a passed, clear head that does not conflict');
  assert.ok(live.some(([, { state }]) => state.phase === 'merge' && state.readyHead && state.prObservation?.conflicting), 'the explorer never reaches a ready merge story whose PR conflicts');
});

test('readiness is refused while a sent-back thread owes a reply, and allowed once the reply is observed', () => {
  const ci = live.filter(([, { state }]) => state.phase === 'ci' && !state.worker && !state.blocked && !state.cleanup);
  const owed = ci.filter(([, { state }]) => state.prOwed);
  assert.ok(owed.length, 'the explorer never reaches ci with a sent-back thread owing a reply');
  const ready = node => node.edges.some(edge => edge.type === 'pr-ready' && states.get(edge.to).state.phase === 'merge');
  assert.deepEqual(owed.filter(([, node]) => ready(node)).slice(0, 5).map(([, node]) => story(node)), [], 'pr-ready was accepted while a sent-back thread owes a reply');
  const wrong = [];
  let allowed = 0;
  for (const [, node] of owed) {
    const reply = node.edges.find(edge => edge.type === 'pr-observed' && edge.input.observation.review?.answered);
    const next = reply && states.get(reply.to);
    if (!next || next.state.prOwed) wrong.push('the observed reply did not clear the debt after ' + story(node));
    else if (next.state.phase === 'ci' && !next.state.prObservation.conflicting) {
      if (ready(next)) allowed++;
      else wrong.push('pr-ready was refused once the reply was observed after ' + story(node));
    }
  }
  assert.deepEqual(wrong.slice(0, 5), []);
  assert.ok(allowed, 'pr-ready is never accepted once the owed reply is observed');
});

test('pr-opened is refused while a publisher is assigned and accepted once it is released', () => {
  assert.ok(staffed.length, 'no reachable story has a worker in publishing');
  assert.deepEqual(staffed.filter(([id]) => edgeTo(id, 'pr-opened')).map(([, node]) => story(node)), [], 'pr-opened was accepted with a publisher assigned');
  assert.ok(bare.some(([id]) => states.get(edgeTo(id, 'pr-opened') ?? id).state.phase === 'ci'), 'pr-opened is never accepted in publishing once the worker is released');
});

test('a publisher can release and start diagram work, and the diagram handoff returns to publishing where a worker is assigned again', () => {
  assert.ok(staffed.length, 'no reachable story has a worker in publishing');
  const path = (id, types) => types.reduce((at, type) => at && edgeTo(at, type), id);
  const drawing = staffed.map(([id]) => path(id, ['release-worker', 'diagram-start'])).filter(Boolean);
  assert.ok(drawing.length, 'a publisher cannot release and then start diagram work');
  assert.deepEqual(drawing.filter(id => states.get(id).state.phase !== 'diagram' || states.get(id).state.diagram?.returnPhase !== 'publishing'), [], 'diagram work from publishing did not store publishing as its return phase');
  const returned = drawing.map(id => edgeTo(id, 'handoff')).filter(Boolean);
  assert.ok(returned.length, 'the diagram handoff is never accepted');
  assert.deepEqual(returned.filter(id => states.get(id).state.phase !== 'publishing'), [], 'a diagram handoff from publishing landed elsewhere');
  assert.ok(returned.some(id => edgeTo(id, 'assign-worker')), 'assign-worker is refused in publishing after the diagram returns');
});

const MODEL_PR = 'https://github.com/acme/widgets/pull/1';
const spellings = eventInputs('evidence.png').filter(([type, input]) => type === 'pr-opened' && input.url !== MODEL_PR).map(([, input]) => input.url);

test('the explorer records the pull request in a suffixed spelling and again in another spelling', () => {
  assert.ok(spellings.some(url => url.startsWith(MODEL_PR + '/')), 'no pr-opened input carries a path suffix after ' + MODEL_PR);
  assert.ok(spellings.some(url => !url.startsWith(MODEL_PR + '/') && url.split('#')[0].toLowerCase() === MODEL_PR.toLowerCase()),
    'no pr-opened input spells the pull request another way (case or fragment)');
});

test('a registered pull request is re-recorded in each spelling, accepted, and stays in its first spelling', () => {
  assert.ok(spellings.length, 'the explorer has no pr-opened input in another spelling');
  const registered = publishing.filter(([, { state }]) => state.pr && !state.worker && !state.blocked && !state.cleanup && !state.diagramDue);
  assert.ok(registered.length, 'no reachable story is back in publishing with a registered pull request');
  const refused = [];
  for (const [id, node] of registered) {
    for (const url of spellings) {
      const edge = node.edges.find(candidate => candidate.type === 'pr-opened' && candidate.input.url === url);
      if (!edge || states.get(edge.to).state.phase !== 'ci' || states.get(edge.to).state.pr !== MODEL_PR) refused.push(story(node) + ' with ' + url);
    }
  }
  assert.deepEqual(refused, [], 'pr-opened refused or rewrote the stored pull request for the same pull request');
  assert.deepEqual(live.filter(([, { state }]) => state.pr && state.pr !== MODEL_PR).map(([, node]) => story(node)), [], 'a story holds a pull request that is not the canonical one');
});

test('every event workerEvents names for a phase is accepted from some reachable state in that phase', () => {
  const { workerEvents } = storeModule;
  assert.ok(workerEvents, 'store.mjs exports no workerEvents');
  assert.deepEqual(Object.keys(workerEvents).filter(phase => !phases[phase]), [], 'workerEvents names a phase roles.mjs does not list');
  const refused = [];
  for (const [phase, types] of Object.entries(workerEvents)) {
    for (const type of types) {
      const accepted = live.some(([, node]) => node.state.phase === phase && node.edges.some(edge => edge.type === type));
      if (!accepted) refused.push(phase + ': ' + type);
    }
  }
  assert.deepEqual(refused, [], 'the store refuses these events in every reachable state of the phase workerEvents names them for');
  assert.deepEqual([...workerPhases].filter(phase => !workerEvents[phase] && !['testing', 'red', 'building'].includes(phase)), [], 'a worker phase has no events in workerEvents');
});

const waiting = live.filter(([, { state }]) => state.phase === 'lessons');

test('a story waiting in lessons takes none of the routes that would reopen work, and the model reaches it with and without a worker', () => {
  assert.ok(waiting.length, 'the explorer never reaches lessons');
  assert.ok(waiting.some(([, { state }]) => state.worker) && waiting.some(([, { state }]) => !state.worker), 'the explorer reaches lessons with and without a worker');
  const wrong = [];
  for (const [, node] of waiting) {
    for (const type of ['merged', 'replan', 'retro-start', 'pr-review-start', 'diagram-start', 'return-to-build']) {
      if (node.edges.some(edge => edge.type === type)) wrong.push(type + ' was accepted in lessons after ' + story(node));
    }
  }
  assert.deepEqual(wrong, []);
});

test('the only way out of lessons is the closing handoff, which needs no worker, and it always closes the story', () => {
  const wrong = [];
  for (const [, node] of waiting) {
    for (const edge of node.edges) {
      const next = states.get(edge.to).state;
      if (next.phase === 'lessons' || next.deleted) continue;
      if (edge.type !== 'handoff') wrong.push(edge.type + ' left lessons after ' + story(node));
      else if (next.phase !== 'closed' || node.state.worker) wrong.push('handoff from lessons went to ' + next.phase + ' after ' + story(node));
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(waiting.some(([, node]) => node.edges.some(edge => edge.type === 'handoff' && states.get(edge.to).state.phase === 'closed')), 'no lessons state closes on a handoff');
});

test('the closing handoff from lessons exists exactly when every lesson PR is merged or closed', () => {
  const idle = waiting.filter(([, { state }]) => !state.worker && !state.blocked && !state.cleanup && !state.questions.some(open));
  const stillOpen = idle.filter(([, { state }]) => Object.values(state.retro.lessons).some(status => status === 'open'));
  const done = idle.filter(([, { state }]) => Object.values(state.retro.lessons).every(status => status !== 'open'));
  assert.ok(stillOpen.length && done.length, 'the explorer reaches idle lessons states with and without an open lesson PR');
  const byId = new Set(done.map(([id]) => id));
  const mismatched = idle.filter(([id, node]) => node.edges.some(edge => edge.type === 'handoff') !== byId.has(id)).map(([, node]) => story(node));
  assert.deepEqual(mismatched, []);
});

test('a closed story has no open question beyond a Jarvis failure notice, and a merge outside the retro leaves none', () => {
  assert.deepEqual(live.filter(([, { state }]) => state.phase === 'closed' && state.questions.some(question => open(question) && !question.id.startsWith('action-jarvis-'))).map(([, node]) => story(node)), [], 'these closed stories still wait on an answer');
  const wrong = [];
  for (const [id, { state }] of merging.filter(([, { state }]) => !['retro', 'lessons'].includes(state.phase) && state.questions.some(open))) {
    const release = state.worker ? ['release-worker'] : [];
    const merged = follow(states, id, [...release, 'merged']);
    if (merged?.questions.some(open)) wrong.push('merged left a question open after ' + story(states.get(id)));
  }
  assert.deepEqual(wrong, []);
  assert.ok(merging.some(([, { state }]) => !['retro', 'lessons'].includes(state.phase) && state.questions.some(open)), 'the explorer reaches open work with an open question and a registered PR');
});

test('pr-opened is refused while a planned diagram is undrawn, and the diagram route lets it through', () => {
  const due = publishing.filter(([, { state }]) => state.diagramDue);
  assert.ok(due.length, 'the explorer never reaches publishing with a planned diagram undrawn');
  assert.deepEqual(live.filter(([, node]) => node.state.diagramDue && node.edges.some(edge => edge.type === 'pr-opened')).map(([, node]) => story(node)), [],
    'pr-opened was accepted with a planned diagram undrawn');
  const waitingOnDiagram = due.filter(([, { state }]) => !state.blocked && !state.cleanup);
  assert.ok(waitingOnDiagram.some(([, { state }]) => state.worker) && waitingOnDiagram.some(([, { state }]) => !state.worker), 'the explorer reaches a due diagram with and without a publisher');
  const stuck = waitingOnDiagram.filter(([id, { state }]) => {
    const route = [...(state.worker ? ['release-worker'] : []), 'diagram-start', 'handoff'];
    const drawn = route.reduce((at, type) => at && edgeTo(at, type), id);
    return !drawn || states.get(drawn).state.worker || !edgeTo(drawn, 'pr-opened');
  });
  assert.deepEqual(stuck.map(([, node]) => story(node)), [], 'the diagram route does not lead to an accepted pr-opened');
});

test('every closed state the explorer reaches through the store accepts the Jarvis failure notice and its answer, stays closed, and still refuses a plain question', () => {
  const folder = mkdtempSync(join(tmpdir(), 'closed-notice-'));
  const evidence = join(folder, 'after.png');
  writeFileSync(evidence, 'png');
  const fresh = eventInputs(evidence);
  const inputOf = edge => JSON.parse(JSON.stringify(edge.input, (key, value) => (typeof value === 'string' && value.endsWith('after.png') ? evidence : value)));
  const root = states.keys().next().value;
  const parent = new Map([[root, null]]);
  for (const id of parent.keys()) for (const edge of states.get(id).edges) if (!parent.has(edge.to)) parent.set(edge.to, { from: id, edge });
  const route = id => { const edges = []; for (let at = parent.get(id); at; at = parent.get(at.from)) edges.unshift(at.edge); return edges; };
  const wrong = [];
  let replayed = 0;
  let attempts = 0;
  let key = 0;
  try {
    for (const [id, node] of live.filter(([, { state }]) => state.phase === 'closed')) {
      const name = 'closed-' + attempts++;
      const store = openStore(':memory:');
      const send = (type, input = {}) => store.record({ ...input, story: name, type, key: 'c' + key++, revision: store.snapshot().find(item => item.id === name)?.revision ?? 1 });
      const read = () => store.snapshot().find(item => item.id === name);
      const kept = () => JSON.stringify({ ...read(), events: undefined, questions: undefined, revision: undefined, updatedAt: undefined });
      try {
        send('create', { title: 'Story', detail: 'Brief.', branch: 'story', worktree: '/worktrees/story', harness: 'Codex' });
        try {
          for (const edge of route(id)) send(edge.type, inputOf(edge));
        } catch (error) {
          if (!error.status) throw error;
          continue;
        }
        if (read()?.phase !== 'closed') continue;
        replayed += 1;
        const plain = { question: 'plain-1', prompt: 'Too late?', options: ['Yes', 'No'], recommended: 0 };
        const refusal = read().cleanup ? 'Story is awaiting cleanup.' : 'The story is closed.';
        const refuses = fn => { try { fn(); return false; } catch (error) { return error.status === 409 && error.message === refusal; } };
        if (!refuses(() => send('question', plain))) wrong.push('a plain question was not refused 409 after ' + story(node));
        try {
          send('question', { question: 'action-jarvis-1', prompt: 'Action for you: Jarvis failed.', options: ['Seen - nothing more to do', 'Seen - I will follow up myself'], recommended: 0 });
          if (!read().questions.some(question => question.id === 'action-jarvis-1')) wrong.push('the notice is not listed after ' + story(node));
          const before = kept();
          const recorded = store.history(name).length;
          send('answer', { question: 'action-jarvis-1', answer: 0 });
          const after = read();
          const added = store.history(name).slice(0, -recorded);
          if (after.questions.find(question => question.id === 'action-jarvis-1')?.answer !== 'Seen - nothing more to do') wrong.push('the answer was not kept after ' + story(node));
          if (added.length !== 1 || added[0].type !== 'answer') wrong.push('the answer did not add exactly one answer event after ' + story(node));
          if (after.phase !== 'closed' || kept() !== before) wrong.push('the answer changed the story after ' + story(node));
        } catch (error) {
          wrong.push('the notice or its answer was refused (' + error.message + ') after ' + story(node));
        }
        if (!refuses(() => send('question', { ...plain, question: 'plain-2' }))) wrong.push('a plain question was accepted after the notice, after ' + story(node));
      } finally {
        store.close();
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  assert.ok(replayed >= 3, 'only ' + replayed + ' closed states replayed through the store');
  assert.deepEqual(wrong, []);
});

test('review hands off to comparison or publishing from the plan\'s choice, and the owner decision is reached only by a story with no recorded choice', () => {
  const inReview = live.filter(([, { state }]) => state.phase === 'review' && !state.cleanup);
  const exits = new Map();
  for (const [id, { state }] of inReview) {
    const next = follow(states, id, [...(state.worker ? ['release-worker'] : []), 'handoff']);
    if (!next || next.phase === 'review') continue;
    const key = String(state.comparisonRequested);
    exits.set(key, new Set([...(exits.get(key) ?? []), next.phase]));
  }
  assert.deepEqual([...exits.keys()].sort(), ['false', 'true', 'undefined'], 'the explorer reaches review with each recorded choice and with none');
  assert.deepEqual([...exits.get('true')], ['comparison']);
  assert.deepEqual([...exits.get('false')], ['publishing']);
  assert.deepEqual([...exits.get('undefined')], ['comparison-choice']);
  const choosing = live.filter(([, { state }]) => state.phase === 'comparison-choice');
  assert.ok(choosing.length, 'no story reached the comparison choice');
  assert.deepEqual(choosing.filter(([, { state }]) => state.comparisonRequested !== undefined).map(([, node]) => story(node)), [], 'a story with a recorded choice reached the comparison choice');
});

test('comparison hands off only on acceptance for this round and discards it on exit', () => {
  const comparisons = live.filter(([, node]) => node.state.phase === 'comparison');
  assert.ok(comparisons.some(([id]) => edgeTo(id, 'handoff')));
  assert.ok(comparisons.some(([, node]) => node.state.comparisonDecision?.accepted === false));
  for (const [id, node] of comparisons) {
    const { state } = node;
    const next = edgeTo(id, 'handoff');
    assert.equal(Boolean(next), !state.cleanup && !state.blocked && !state.worker && state.comparisonDecision?.accepted === true, story(node));
    if (next) assert.equal(states.get(next).state.phase, 'publishing');
    for (const edge of node.edges) {
      const target = states.get(edge.to).state;
      if (target.phase !== 'comparison') assert.equal(target.comparisonDecision, undefined, story(node));
    }
  }
});

test('a plan without comparison is refused in every planning state, and a plan with it is accepted', () => {
  const planning = live.filter(([, { state }]) => state.phase === 'planning' && !state.questions.some(open) && !state.worker);
  assert.ok(planning.length, 'the explorer reaches planning with no open question');
  const accepted = [];
  for (const [, node] of planning) accepted.push(...node.edges.filter(edge => edge.type === 'plan').map(edge => typeof edge.input.comparison));
  assert.ok(accepted.length && accepted.every(type => type === 'boolean'), 'the store accepts a plan whose comparison is ' + JSON.stringify([...new Set(accepted)]));
});

test('plan-feedback and replan leave no recorded choice, so the next plan sets it again', () => {
  const wrong = [];
  for (const [id, { state }] of live.filter(([, { state }]) => state.phase === 'approval' && state.comparisonRequested !== undefined)) {
    const back = follow(states, id, ['plan-feedback']);
    if (back && back.comparisonRequested !== undefined) wrong.push('plan-feedback kept the choice after ' + story(states.get(id)));
  }
  for (const [id, { state }] of live.filter(([, { state }]) => state.comparisonRequested !== undefined && !state.cleanup && !['planning', 'closed', 'retro', 'lessons'].includes(state.phase))) {
    const release = state.worker ? ['release-worker'] : [];
    const back = follow(states, id, [...release, 'replan']);
    if (back && back.comparisonRequested !== undefined) wrong.push('replan kept the choice after ' + story(states.get(id)));
  }
  assert.deepEqual(wrong, []);
});

test('the explorer forgets the recorded choice once a story has a pull request or a diagram', () => {
  const past = live.filter(([, { state }]) => state.pr || state.diagram);
  assert.ok(past.some(([, { state }]) => state.pr) && past.some(([, { state }]) => state.diagram), 'the explorer reaches both a pull request and a diagram');
  const kept = past.filter(([, { state }]) => state.comparisonRequested !== undefined);
  assert.deepEqual(kept.slice(0, 5).map(([, node]) => story(node)), [], kept.length + ' states with a pull request or a diagram carry comparisonRequested');
});

run('a story whose mode is set while planning can still reach closed, and after approval the mode only rises to strict', () => {
  const graph = explore({ inputs: modeInputs, limit: 20000 });
  const nodes = [...graph].filter(([, node]) => !node.state.deleted);
  for (const mode of ['fast', 'standard', 'strict', undefined]) {
    assert.ok(nodes.some(([, { state }]) => state.mode === mode && state.approved && state.phase === 'closed'), 'no ' + mode + ' story reaches closed');
  }
  assert.ok(nodes.some(([, { state }]) => state.mode === 'fast' && !state.approved && state.questions.some(question => question.modeChoice && open(question))),
    'no unapproved story with a mode asks the mode question again');
  const ships = canReach(graph, state => state.phase === 'closed');
  assert.deepEqual(nodes.filter(([id]) => !ships.has(id)).slice(0, 5).map(([, node]) => story(node)), [], 'these stories can never reach closed');
  const wrong = [];
  for (const [, node] of nodes) {
    for (const edge of node.edges) {
      const next = graph.get(edge.to).state;
      if (node.state.approved && next.mode !== node.state.mode && next.mode !== 'strict') wrong.push(edge.type + ' lowered or changed the mode after ' + story(node));
      if (edge.type === 'replan' && edge.input.mode === 'strict' && next.questions.some(question => question.modeChoice && open(question))) wrong.push('replan to strict left the mode question open after ' + story(node));
    }
  }
  assert.deepEqual(wrong.slice(0, 5), []);
});

for (const mode of ['fast', 'standard', 'strict']) run('workflow graph for ' + mode + ' enforces handoffs and one-way upgrades', () => {
  const detail = { detail: 'Checked', command: 'node --test' };
  const graph = explore({ mode, limit: 100, inputs: () => [
    ['plan', { detail: 'Plan', comparison: false }], ['approve', {}],
    ['replan', { detail: 'Scope changed', mode: 'strict' }],
    ['replan', { detail: 'Lower', mode: 'fast' }],
    ['handoff', detail],
    ['handoff', { ...detail, counts: { passed: 1, failed: 0 } }],
    ['handoff', { ...detail, counts: { passed: 0, failed: 1 } }],
    ['handoff', { ...detail, counts: { killed: 1, total: 1 } }],
    ...['focused', 'independent', 'adversarial'].map(reviewMethod => ['handoff', { ...detail, reviewMethod }]),
  ] });
  const nodes = [...graph.values()];
  for (const target of new Set([mode, 'strict'])) {
    assert.ok(nodes.some(node => node.state.mode === target && node.state.phase === 'publishing'));
  }
  for (const { state, edges } of nodes) {
    const accepted = edges.filter(edge => edge.type === 'handoff').map(edge => edge.input);
    if (state.phase === 'gates') assert.deepEqual(accepted.map(input => input.counts), [{ passed: 1, failed: 0 }]);
    if (state.phase === 'mutation') assert.deepEqual(accepted.map(input => input.counts), [{ killed: 1, total: 1 }]);
    if (state.phase === 'review') {
      const methods = ['focused', 'independent', 'adversarial'].slice(['fast', 'standard', 'strict'].indexOf(state.mode));
      assert.deepEqual(accepted.map(input => input.reviewMethod), methods);
    }
    for (const edge of edges.filter(edge => edge.type === 'replan')) {
      assert.notEqual(state.mode, 'strict');
      assert.equal(graph.get(edge.to).state.mode, 'strict');
      assert.equal(graph.get(edge.to).state.phase, 'planning');
    }
  }
});
