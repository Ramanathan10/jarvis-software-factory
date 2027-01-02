import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanes, phases, roles } from '../mission-console/roles.mjs';

const loose = new Proxy(function () {}, {
  get: (target, key) => key === Symbol.iterator ? [][Symbol.iterator].bind([]) : key === Symbol.toPrimitive ? () => '' : loose,
  apply: () => loose,
  set: () => true,
});

const compound = (node, text) => {
  const match = text.match(/^([a-z][\w-]*)?((?:\.[\w-]+|\[[^\]]+\])*)$/i);
  if (!match || (match[1] && node.tag !== match[1].toLowerCase())) return false;
  for (const part of match[2].match(/\.[\w-]+|\[[^\]]+\]/g) ?? []) {
    if (part[0] === '.') {
      if (!node.classes().includes(part.slice(1))) return false;
    } else {
      const [, name, value] = part.match(/^\[([\w-]+)(?:=["']?(.*?)["']?)?\]$/);
      const have = node.attributes[name];
      if (have === undefined || (value !== undefined && have !== value)) return false;
    }
  }
  return true;
};
const selects = (node, selector) => selector.split(',').some(group => {
  const chain = group.trim().split(/\s+/);
  if (!compound(node, chain.at(-1))) return false;
  let index = chain.length - 2;
  for (let up = node.parent; index >= 0 && up; up = up.parent) if (compound(up, chain[index])) index--;
  return index < 0;
});

class Node {
  constructor(tag) {
    Object.assign(this, { tag: String(tag).toLowerCase(), attributes: {}, children: [], className: '', style: {}, listeners: {}, value: '', parent: null });
    this.classList = {
      contains: name => this.classes().includes(name),
      toggle: (name, on = !this.classes().includes(name)) => { this.className = [...this.classes().filter(each => each !== name), ...(on ? [name] : [])].join(' '); return on; },
      add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
      remove: (...names) => names.forEach(name => this.classList.toggle(name, false)),
    };
    return new Proxy(this, { get: (target, key) => key in target ? target[key] : typeof key === 'symbol' ? undefined : loose });
  }
  classes() { return this.className.split(/\s+/).filter(Boolean); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  removeAttribute(key) { delete this.attributes[key]; }
  hasAttribute(key) { return key in this.attributes; }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  adopt(nodes) { for (const child of nodes) if (child && typeof child === 'object') child.parent = this; }
  append(...nodes) { this.adopt(nodes); this.children.push(...nodes); }
  prepend(...nodes) { this.adopt(nodes); this.children.unshift(...nodes); }
  remove() {}
  replaceChildren(...nodes) { this.children = nodes.flat(); this.adopt(this.children); }
  focus() { document.activeElement = this; }
  blur() { if (document.activeElement === this) document.activeElement = null; }
  get dataset() { return Object.fromEntries(Object.entries(this.attributes).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5), value])); }
  matches(selector) { return selects(this, selector); }
  closest(selector) { for (let at = this; at; at = at.parent) if (selects(at, selector)) return at; return null; }
  querySelectorAll(selector) { return this.children.filter(child => child instanceof Object).flatMap(child => [...(selects(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  get textContent() { return this.children.map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : child.textContent).join(''); }
  set textContent(value) { this.children = [String(value)]; }
}

const ids = new Map();
const sources = [];
const saved = new Map();
const intervals = [];
const meta = { roles, phases, columns: lanes(phases, 2) };
const MIN = 60000;
const clock0 = Date.now();
let clock = clock0;
Date.now = () => clock;
const at = minutes => new Date(clock0 + minutes * MIN).toISOString();
const reply = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const viewButtons = ['lanes', 'agents', 'track', 'archive'].map(name => {
  const button = new Node('button');
  button.setAttribute('data-view', name);
  return button;
});

for (const id of ['detail', 'plan-reader']) {
  const dialog = new Node('dialog');
  const title = new Node('span');
  title.className = 'win-title';
  dialog.append(title);
  ids.set(id, dialog);
}

Object.assign(globalThis, {
  document: {
    body: new Node('body'),
    activeElement: null,
    createElement: tag => new Node(tag),
    createElementNS: (space, tag) => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node(id.startsWith('stat-') && id.endsWith('-button') ? 'button' : 'div')).get(id),
    querySelectorAll: selector => selector === '.views button' ? viewButtons : [...new Set([...ids.values(), document.body])].flatMap(root => [...(selects(root, selector) ? [root] : []), ...root.querySelectorAll(selector)]),
    querySelector: selector => document.querySelectorAll(selector)[0] ?? null,
    addEventListener() {},
  },
  localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value)), removeItem: key => saved.delete(key) },
  fetch: async url => reply(String(url) === '/api/meta' ? meta : String(url).startsWith('/api/history') ? [] : {}),
  EventSource: class { constructor() { this.listeners = {}; sources.push(this); } addEventListener(type, listener) { this.listeners[type] = listener; } close() {} },
  setInterval: fn => intervals.push(fn),
  CSS: { escape: value => value },
  window: globalThis,
});
await import('./ui/app.js');

const part = (minutes, kind) => ({ kind, at: at(minutes) });
const step = (phase, minutes, ...parts) => ({ phase, at: at(minutes), parts });
const base = { branch: 'story/x', worktree: 'C:/w/x', harness: 'Claude Code', repo: 'acme/one', questions: [], artifacts: [], files: [], updatedAt: at(-1) };
const turn = { pid: 1, log: 'x.log', at: at(-1) };
const frame = list => sources.at(-1).listeners.stories({ data: JSON.stringify({ stories: list }) });
const walk = node => node && typeof node === 'object' ? [node, ...node.children.flatMap(walk)] : [];
const board = () => document.getElementById('board');
const detail = () => document.getElementById('detail-body');
const settle = async () => { for (let index = 0; index < 5; index++) await new Promise(done => setTimeout(done, 0)); };
const dispatch = (node, type, extra = {}) => {
  const event = { type, target: node, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
  for (let up = node; up && !event.stopped; up = up.parent) {
    event.currentTarget = up;
    for (const listener of up.listeners[type] ?? []) listener(event);
  }
  return event;
};
const click = async node => { dispatch(node, 'click'); await settle(); };
const show = async name => click(viewButtons.find(button => button.getAttribute('data-view') === name));
const rowOf = id => walk(board()).find(node => node.tag === 'article' && node.querySelector('.id')?.textContent === id);
const rail = () => walk(detail()).find(node => node.tag === 'nav' && node.classes().includes('stage-rail'));
const railRow = label => rail().children.find(node => node.querySelector('.stage-name').textContent === label);
const pane = () => walk(detail()).find(node => node.classes().includes('stage-pane'));
const inPane = name => walk(pane()).filter(node => node.classes().includes(name));
const headings = () => walk(pane()).filter(node => ['h3', 'h4'].includes(node.tag)).map(node => node.textContent);
const withHistory = async (history, run) => {
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async url => { asked.push(String(url)); return String(url).startsWith('/api/history') ? (typeof history === 'function' ? history() : reply(history)) : realFetch(url); };
  try { await run(asked); } finally { globalThis.fetch = realFetch; }
};

const order = ['scout', 'planning', 'approval', 'planning', 'approval', 'testing', 'red', 'building', 'gates', 'mutation', 'review', 'building', 'gates', 'mutation', 'review',
  'building', 'gates', 'mutation', 'review', 'publishing', 'ci', 'pr-review', 'ci'];
const timeline = { start: at(-400), end: null, steps: order.map((phase, index) => step(phase, -400 + index * 10, part(-400 + index * 10, 'working'))) };
const story = { ...base, id: 'DATA-1', title: 'Story with stage data', brief: 'Shows what each stage produced.', phase: 'ci', createdAt: at(-400), plan: 'Second plan.',
  reviewRounds: 2, pr: 'https://github.com/acme/one/pull/9', timeline, events: [] };
const finding = { kind: 'bug', path: 'src/export.mjs', line: 42, summary: 'An empty list exports a header twice.' };
const gap = { kind: 'test-gap', path: 'test/export.test.mjs', summary: 'No test covers an empty list.' };
const replied = { author: 'reviewer-a', path: 'src/export.mjs', line: 7, comment: 'Rename this helper.', outcome: 'replied' };
const fixed = { author: 'bot-a', comment: 'Unused import.', outcome: 'fixed', commit: 'abc1234def5678900' };
const yours = { author: 'reviewer-b', path: 'docs/guide.md', comment: 'Is this the right default?', outcome: 'needs-owner' };
const going = { author: 'reviewer-c', path: 'src/list.mjs', line: 3, comment: 'Sort before export.', outcome: 'to-build' };
const event = (minutes, type, phase, detail, extra = {}) => ({ at: at(minutes), type, phase, detail, ...extra });
const full = [
  event(-400, 'create', 'scout', 'Created.'),
  event(-380, 'plan', 'approval', 'Planner submitted the plan for approval.', { plan: 'First plan.' }),
  event(-370, 'plan-feedback', 'planning', 'the owner requested plan changes.\nSmaller, please.'),
  event(-360, 'plan', 'approval', 'Planner submitted the plan for approval.', { plan: 'Second plan.' }),
  event(-350, 'approve', 'testing', 'Plan approved.'),
  event(-310, 'handoff', 'mutation', 'Gates passed.', { command: 'npm test', counts: { passed: 400, failed: 0 } }),
  event(-300, 'handoff', 'review', 'Three explained.', { command: 'npx stryker run', counts: { killed: 57, total: 60 } }),
  event(-295, 'ack', 'review', 'Reviewer saw the handoff.'),
  event(-290, 'return-to-build', 'building', 'Round one, in words only.'),
  event(-270, 'handoff', 'mutation', 'Gates passed.', { command: 'npm test', counts: { passed: 415, failed: 1 } }),
  event(-260, 'handoff', 'review', 'Two explained.', { command: 'npx stryker run', counts: { killed: 58, total: 60 } }),
  event(-250, 'return-to-build', 'building', 'Two findings to fix.', { findings: [finding, gap] }),
  event(-230, 'handoff', 'mutation', 'Gates passed again.', { command: 'npm test' }),
  event(-220, 'handoff', 'review', 'Nothing changed.', { command: 'npx stryker run' }),
  event(-210, 'handoff', 'publishing', 'Reviewed.'),
  event(-180, 'handoff', 'ci', 'Threads settled.', { threads: [replied, fixed, yours] }),
].map((item, index) => ({ seq: index + 1, ...item })).reverse();
const plain = full.map(({ counts, findings, threads, plan, ...rest }) => rest);
const open = async (item, history, stage, run) => {
  await frame([item]);
  await show('track');
  await withHistory(history, async asked => {
    await click(rowOf(item.id));
    if (!detail().textContent.startsWith(item.id)) await click(document.querySelectorAll('button').find(button => button.textContent === 'Details'));
    if (stage) await click(railRow(stage));
    await run(asked);
  });
};

test('the gates pane shows the newest test and mutant counts above the log, and says they are from an earlier pass', async () => {
  await open(story, full, 'Gates', () => {
    assert.deepEqual(inPane('stage-counts').map(node => node.textContent),
      ['Tests · 415 passed · 1 failed · from an earlier pass', 'Mutants · 58 of 60 killed · 2 survived · from an earlier pass']);
    const parts = pane().children;
    assert.ok(parts.indexOf(inPane('stage-counts')[0]) < parts.indexOf(inPane('stage-log')[0]));
    assert.equal(pane().querySelector('.stage-state').textContent, 'Done');
  });
});

test('gates read Passed only when the newest pass recorded its counts with nothing failing', async () => {
  const clean = full.map(item => item.detail === 'Gates passed again.' ? { ...item, counts: { passed: 420, failed: 0 } } : item);
  await open(story, clean, 'Gates', () => {
    assert.equal(inPane('stage-counts')[0].textContent, 'Tests · 420 passed · 0 failed');
    assert.equal(pane().querySelector('.stage-state').textContent, 'Passed');
  });
  const failing = full.map(item => item.detail === 'Gates passed again.' ? { ...item, counts: { passed: 420, failed: 2 } } : item);
  await open(story, failing, 'Gates', () => assert.equal(pane().querySelector('.stage-state').textContent, 'Done'));
});

test('gates that did not run say so, with the reason, in the pane and on the rail', async () => {
  const skip = (...details) => full.map(item => details.includes(item.detail) ? { ...item, notRun: 'Docs only.' } : item);
  await open(story, skip('Gates passed again.', 'Nothing changed.'), 'Gates', () => {
    assert.deepEqual(inPane('stage-counts').map(node => node.textContent), ['Tests · not run · Docs only.', 'Mutants · not run · Docs only.']);
    assert.equal(pane().querySelector('.stage-state').textContent, 'Not run');
    assert.ok(railRow('Gates').classes().includes('not-run'));
    assert.match(railRow('Gates').getAttribute('aria-label'), /^Gates, not run, /);
  });
  await open(story, skip('Nothing changed.'), 'Gates', () => assert.equal(pane().querySelector('.stage-state').textContent, 'Mutation not run'));
  await open(story, skip('Gates passed again.'), 'Gates', () => assert.equal(pane().querySelector('.stage-state').textContent, 'Tests not run'));
});

test('mutant counts with none surviving say so without a survivor count', async () => {
  const clean = full.map(item => item.counts?.total ? { ...item, counts: { killed: 60, total: 60 } } : item);
  await open(story, clean, 'Gates', () => {
    assert.equal(inPane('stage-counts')[1].textContent, 'Mutants · 60 of 60 killed · from an earlier pass');
  });
});

test('the review pane gives each round its verdict, newest first, with findings or the note it was sent back with', async () => {
  await open(story, full, 'Review', () => {
    assert.deepEqual(headings().slice(0, 4), ['Verdict', 'Round 3 · passed', 'Round 2 · sent back', 'Round 1 · sent back']);
    assert.ok(inPane('stage-findings')[0].textContent.includes('Round one, in words only.'));
    assert.ok(!inPane('stage-findings')[0].textContent.includes('Two findings to fix.'));
    assert.equal(pane().querySelector('.stage-state').textContent, 'Passed');
    const items = inPane('stage-findings')[0].querySelectorAll('li');
    assert.deepEqual(items.map(item => item.querySelector('.chip').textContent), ['Bug', 'Test gap']);
    assert.deepEqual(items.map(item => item.querySelector('code').textContent), ['src/export.mjs:42', 'test/export.test.mjs']);
    assert.deepEqual(items.map(item => item.querySelector('.finding-summary').textContent), [finding.summary, gap.summary]);
    assert.deepEqual(items.map(item => item.getAttribute('data-kind')), ['bug', 'test-gap']);
  });
});

test('findings from two rounds each sit under their own round', async () => {
  const both = full.map(item => item.detail === 'Round one, in words only.' ? { ...item, findings: [{ ...finding, kind: 'security', summary: 'A path escapes the folder.' }] } : item);
  await open(story, both, 'Review', () => {
    assert.deepEqual(headings().slice(0, 4), ['Verdict', 'Round 3 · passed', 'Round 2 · sent back', 'Round 1 · sent back']);
    assert.deepEqual(inPane('stage-findings')[0].querySelectorAll('ul').map(list => list.children.length), [2, 1]);
    assert.equal(inPane('stage-findings')[0].querySelectorAll('ul')[1].querySelector('.chip').textContent, 'Security');
  });
});

test('the PR review pane lists the threads, the ones that need the owner first', async () => {
  await open(story, full, 'PR review', () => {
    assert.ok(headings().includes('Review threads'));
    const items = inPane('stage-threads')[0].querySelectorAll('li');
    assert.deepEqual(items.map(item => item.querySelector('.chip').textContent), ['Needs you', 'Fixed', 'Replied']);
    assert.deepEqual(items.map(item => item.querySelector('.thread-author').textContent), ['reviewer-b', 'bot-a', 'reviewer-a']);
    assert.deepEqual(items.map(item => item.querySelector('.thread-comment').textContent), [yours.comment, fixed.comment, replied.comment]);
    assert.deepEqual(items.map(item => item.querySelectorAll('code').map(code => code.textContent)), [['docs/guide.md'], ['abc1234def56'], ['src/export.mjs:7']]);
    assert.deepEqual(items.map(item => item.getAttribute('data-outcome')), ['needs-owner', 'fixed', 'replied']);
  });
});

test('threads from a return to build come after the ones that need the owner, and a later pass comes first', async () => {
  const again = { ...story, timeline: { ...timeline, steps: [...timeline.steps, step('pr-review', -170, part(-170, 'working')), step('building', -160, part(-160, 'working'))] }, phase: 'building' };
  const later = [{ seq: 99, ...event(-160, 'return-to-build', 'building', 'Sort first.', { threads: [{ ...replied, author: 'reviewer-d' }, going] }) }, ...full];
  await open(again, later, 'PR review', () => {
    const items = inPane('stage-threads')[0].querySelectorAll('li');
    assert.deepEqual(items.map(item => item.querySelector('.chip').textContent), ['Needs you', 'Sent to build', 'Fixed', 'Replied', 'Replied']);
    assert.deepEqual(items.map(item => item.querySelector('.thread-author').textContent), ['reviewer-b', 'reviewer-c', 'bot-a', 'reviewer-d', 'reviewer-a']);
  });
});

const history = () => inPane('plan-history');

test('the Plan stage leads with the approved plan, and keeps the version before it in a collapsed history with the feedback', async () => {
  await open(story, full, 'Plan', () => {
    assert.equal(headings()[0], 'Approved plan');
    assert.equal(pane().querySelector('.stage-state').textContent, 'Approved');
    assert.match(inPane('plan-outcome')[0].textContent, /^Version 2 · Approved /);
    assert.ok(inPane('plan-approved')[0].textContent.includes('Second plan.'));
    assert.ok(!inPane('plan-approved')[0].textContent.includes('First plan.'));
    assert.equal(history().length, 1);
    assert.ok(!history()[0].hasAttribute('open'));
    assert.equal(history()[0].querySelector('summary').textContent, 'How the plan evolved · 1 earlier version');
    assert.match(history()[0].querySelector('h4').textContent, /^Version 1 · sent back /);
    assert.equal(history()[0].querySelectorAll('.plan-feedback')[0].textContent, 'the owner requested plan changes.\nSmaller, please.');
    assert.ok(history()[0].textContent.includes('First plan.'));
    assert.ok(!history()[0].textContent.includes('Second plan.'));
  });
});

test('a replanned story leads with the new draft and keeps the approved plan as history, not as the plan', async () => {
  const replan = { seq: 98, ...event(-160, 'replan', 'planning', 'The scope grew.') };
  const again = { ...story, id: 'DATA-9', phase: 'planning', draftPlan: { text: '## Design\n\nThird plan.', at: at(-150) }, timeline: { ...timeline, steps: [...timeline.steps, step('planning', -160, part(-160, 'working'))] } };
  await open(again, [replan, ...full], null, () => {
    assert.equal(railRow('Plan').getAttribute('aria-current'), 'true');
    assert.ok(inPane('stage-return')[0].textContent.includes('The scope grew.'));
    assert.ok(headings().includes('Working plan (draft)'));
    const draft = inPane('md').find(node => node.textContent.includes('Third plan.'));
    assert.ok(!draft.textContent.includes('##'), 'a draft plan shows its headings, not the marks that make them');
    assert.ok(!headings().includes('Approved plan'));
    assert.match(history()[0].querySelectorAll('h4')[0].textContent, /^Version 2 · approved, then reopened /);
    assert.ok(history()[0].textContent.includes('Second plan.'));
  });
  await open({ ...again, id: 'DATA-10' }, () => ({ ok: false, status: 500, json: async () => [] }), null, () => {
    assert.equal(history()[0].querySelector('summary').textContent, 'Plan being replaced');
    assert.ok(headings().includes('Working plan (draft)'));
  });
});

test('once a reopened plan is approved, the approved plan leads and the reason it was reopened is in the history only', async () => {
  const replan = { seq: 98, ...event(-160, 'replan', 'planning', 'The scope grew.') };
  const third = { seq: 99, ...event(-150, 'plan', 'approval', 'Planner submitted the plan for approval.', { plan: 'Third plan.' }) };
  const yes = { seq: 100, ...event(-140, 'approve', 'testing', 'Plan approved.') };
  const settled = { ...story, id: 'DATA-12', phase: 'testing', plan: 'Third plan.', timeline: { ...timeline, steps: [...timeline.steps, step('planning', -160, part(-160, 'working')), step('approval', -150, part(-150, 'waiting')), step('testing', -140, part(-140, 'working'))] } };
  await open(settled, [yes, third, replan, ...full], 'Plan', () => {
    assert.equal(headings()[0], 'Approved plan');
    assert.ok(inPane('plan-approved')[0].textContent.includes('Third plan.'));
    assert.equal(inPane('stage-return').length, 0);
    assert.ok(!outsideOf(pane()).includes('The scope grew.'));
    assert.equal(history()[0].querySelector('summary').textContent, 'How the plan evolved · 2 earlier versions');
  });
});

test('captures show in the stage that took them, and its documents stay links', async () => {
  const taken = { ...story, id: 'DATA-11', artifacts: [
    { id: 'c1', kind: 'before', path: '/e/board-before.png', caption: 'Board before', at: at(-360) },
    { id: 'c2', kind: 'document', path: '/e/notes.md', caption: 'Notes', at: at(-360) },
    { id: 'c3', kind: 'before', path: '/e/clip-before.mp4', caption: 'Clip before', at: at(-360) }] };
  await open(taken, full, 'Plan', async () => {
    const captured = inPane('stage-captures')[0];
    assert.equal(captured.querySelectorAll('img').length, 1);
    assert.equal(captured.querySelectorAll('video').length, 1);
    assert.equal(captured.querySelector('img').getAttribute('src'), '/api/media?story=DATA-11&id=c1');
    assert.deepEqual(inPane('stage-documents')[0].querySelectorAll('a').map(link => link.textContent), ['document · Notes (notes.md)']);
    await click(railRow('Scouting'));
    assert.equal(inPane('stage-captures').length, 0);
    await click(railRow('Pull request'));
    const link = pane().querySelectorAll('button').find(button => button.textContent === 'View before and after');
    await click(link);
    assert.equal(pane().querySelector('.stage-head').querySelector('strong').textContent, 'Before and after');
  });
});

test('a story waiting for approval loads its history once and keeps the plan in the decision, with no history for one version', async () => {
  const waiting = { ...story, id: 'DATA-2', phase: 'approval', plan: 'First plan.', timeline: { ...timeline, steps: timeline.steps.slice(0, 3) } };
  await open(waiting, full.filter(item => item.seq <= 2), null, asked => {
    assert.deepEqual(asked, ['/api/history?story=DATA-2']);
    assert.equal(railRow('Plan').getAttribute('aria-current'), 'true');
    assert.equal(history().length, 0);
    assert.equal(pane().textContent.split('First plan.').length, 2);
  });
});

test('a story waiting on a second version lists the earlier one under the decision, with what the owner said', async () => {
  const waiting = { ...story, id: 'DATA-6', phase: 'approval', plan: 'Second plan.', timeline: { ...timeline, steps: timeline.steps.slice(0, 5) } };
  await open(waiting, full.filter(item => item.seq <= 4), null, () => {
    assert.match(history()[0].querySelector('h4').textContent, /^Version 1 · sent back /);
    assert.equal(inPane('plan-feedback')[0].textContent, 'the owner requested plan changes.\nSmaller, please.');
    assert.equal(pane().textContent.split('Second plan.').length, 2);
    assert.ok(history()[0].textContent.includes('First plan.'));
  });
});

test('a plan sent back leads with what the owner asked for and the draft while the planner works', async () => {
  const back = { ...story, id: 'DATA-3', phase: 'planning', plan: undefined, draftPlan: { text: 'First plan.', at: at(-370) }, feedback: { comments: [], note: 'Smaller, please.', at: at(-370) }, timeline: { ...timeline, steps: timeline.steps.slice(0, 4) } };
  await open(back, full.filter(item => item.seq <= 3), null, asked => {
    assert.deepEqual(asked, ['/api/history?story=DATA-3']);
    assert.match(history()[0].querySelector('h4').textContent, /^Version 1 · sent back /);
    assert.deepEqual(headings().slice(0, 2), ['What you asked to change', 'Working plan (draft)']);
  });
});

test('a history answer that is not a list of events leaves the plan as the story holds it', async () => {
  const waiting = { ...story, id: 'DATA-5', phase: 'approval', plan: 'First plan.', timeline: { ...timeline, steps: timeline.steps.slice(0, 3) } };
  await open(waiting, {}, null, asked => {
    assert.deepEqual(asked, ['/api/history?story=DATA-5']);
    assert.equal(history().length, 0);
    assert.ok(pane().textContent.includes('First plan.'));
  });
});

test('a story with no plan yet shows no plan versions', async () => {
  const fresh = { ...story, id: 'DATA-4', phase: 'planning', plan: undefined, timeline: { ...timeline, steps: timeline.steps.slice(0, 2) } };
  await open(fresh, full.filter(item => item.seq <= 1), null, asked => {
    assert.deepEqual(asked, ['/api/history?story=DATA-4']);
    assert.equal(history().length, 0);
  });
});

test('a story recorded without the new data shows the notes it was recorded with', async () => {
  await open(story, plain, 'Gates', async asked => {
    assert.equal(inPane('stage-counts').length, 0);
    assert.equal(pane().querySelector('.stage-state').textContent, 'Done');
    assert.deepEqual(headings(), ["Jarvis's note"]);
    await click(railRow('Review'));
    assert.equal(inPane('findings').length, 0);
    assert.ok(inPane('stage-findings')[0].textContent.includes('Two findings to fix.'));
    await click(railRow('PR review'));
    assert.equal(inPane('stage-threads').length, 0);
    assert.ok(!headings().includes('Review threads'));
    await click(railRow('Plan'));
    assert.deepEqual(headings(), ['Approved plan']);
    assert.equal(history().length, 0);
    assert.ok(pane().textContent.includes('Second plan.'));
    assert.deepEqual(asked, ['/api/history?story=DATA-1']);
  });
});

test('a plan with no answer on record, in a story past approval, is kept in the history as not decided', async () => {
  await open(story, full.filter(item => item.seq <= 2), 'Plan', () => {
    assert.equal(history()[0].querySelector('h4').textContent, 'Version 1 · not decided');
    assert.ok(inPane('plan-approved')[0].textContent.includes('Second plan.'));
  });
});

test('a history request the server refuses leaves the plan stage as the story holds it', async () => {
  const back = { ...story, id: 'DATA-7', phase: 'planning', plan: undefined, draftPlan: { text: 'First plan.', at: at(-370) }, feedback: { comments: [], note: 'Smaller, please.', at: at(-370) }, timeline: { ...timeline, steps: timeline.steps.slice(0, 4) } };
  await open(back, () => ({ ok: false, status: 500, json: async () => full }), null, asked => {
    assert.deepEqual(asked, ['/api/history?story=DATA-7']);
    assert.equal(history().length, 0);
    assert.deepEqual(headings(), ['Working plan (draft)']);
  });
});

test('a history with no plan in it leaves the window on the events the story sent', async () => {
  const waiting = { ...story, id: 'DATA-8', phase: 'approval', plan: 'First plan.', events: [{ seq: 3, ...event(-375, 'ack', 'approval', 'Seen.') }, ...plain.filter(item => item.seq <= 2)], timeline: { ...timeline, steps: timeline.steps.slice(0, 3) } };
  await open(waiting, [], null, async asked => {
    assert.deepEqual(asked, ['/api/history?story=DATA-8']);
    assert.equal(history().length, 0);
    await click(railRow('Plan'));
    assert.ok(inPane('stage-log')[0].textContent.includes('Planner submitted the plan for approval.'));
  });
});

const changes = { base: 'a'.repeat(40), head: 'b'.repeat(40), uncommitted: true, untracked: ['notes.txt'], files: [
  { path: 'src/new.mjs', from: 'src/old.mjs', status: 'renamed', added: 1, removed: 1, patch: '@@ -3 +3 @@ list\n-const a = 1;\n+const a = 2;' },
  { path: 'logo.png', status: 'added', added: 0, removed: 0, binary: true, patch: '' },
  { path: 'long.mjs', status: 'modified', added: 900, removed: 0, patch: '@@ -1 +1 @@\n+x', cut: 12 },
] };
const withChanges = async (diff, stage, run) => {
  const realFetch = globalThis.fetch;
  const viewer = document.getElementById('viewer');
  viewer.open = false;
  viewer.showModal = () => { viewer.open = true; };
  globalThis.fetch = async url => String(url).startsWith('/api/diff') ? diff : realFetch(url);
  try { await open({ ...story, id: 'DIFF-1', files: [{ path: 'a.mjs', change: 'added' }] }, full, stage, () => run(viewer)); }
  finally { globalThis.fetch = realFetch; }
};
const buttonIn = (root, label) => walk(root).find(node => node.tag === 'button' && node.textContent === label);
const openFiles = viewer => viewer.querySelectorAll('.diff-file').map(file => Boolean(file.open));

test('the implementation pane lists the changed files with their counts and opens them side by side', async () => {
  await withChanges(reply(changes), 'Implementation', async viewer => {
    assert.equal(inPane('changes-total')[0].textContent, '3 files +901 −1 · aaaaaaa to bbbbbbb and uncommitted work');
    assert.deepEqual(inPane('changed-files')[0].children.map(item => item.textContent), ['src/old.mjs → src/new.mjs +1 −1', 'logo.png +0 −0', 'long.mjs +900 −0']);
    assert.match(inPane('changes')[0].textContent, /New files git does not track yet: notes\.txt/);
    await click(buttonIn(pane(), 'View side by side'));
    assert.equal(viewer.open, true);
    assert.deepEqual(openFiles(viewer), [true, true, false], 'a long file starts collapsed');
    const [renamed, binary, long] = viewer.querySelectorAll('.diff-file');
    assert.equal(renamed.querySelector('summary').textContent, 'src/old.mjs → src/new.mjs Renamed +1 −1');
    assert.deepEqual(renamed.querySelectorAll('tr').map(row => row.children.map(cell => cell.textContent)), [['list'], ['3', 'const a = 1;', '3', 'const a = 2;']]);
    assert.match(binary.textContent, /Binary file changed\.$/);
    assert.equal(long.querySelectorAll('tr').length, 0, 'a collapsed file is not drawn');
    await click(buttonIn(viewer, 'Expand all'));
    assert.deepEqual(openFiles(viewer), [true, true, true]);
    assert.match(long.textContent, /12 more lines are not shown\.$/);
    await click(buttonIn(viewer, 'Collapse all'));
    assert.deepEqual(openFiles(viewer), [false, false, false]);
    await click(buttonIn(pane(), 'long.mjs'));
    assert.deepEqual(openFiles(viewer), [false, false, true], 'a file picked from the list opens on its own');
  });
});

test('changes git cannot show give the reason and keep the recorded files and the pull request link', async () => {
  for (const [answer, reason] of [[reply({ files: [], reason: 'The story has no worktree yet.' }), 'The story has no worktree yet.'], [{ ok: false, status: 500, json: async () => ({}) }, 'The changes could not be loaded.']]) {
    await withChanges(answer, 'Implementation', () => {
      assert.ok(inPane('changes')[0].textContent.includes(reason));
      assert.ok(inPane('changes')[0].textContent.includes('a.mjs'));
      assert.ok(walk(pane()).some(node => node.tag === 'a' && node.textContent === 'Files changed in the pull request'));
    });
  }
});

test('the review and pull request panes open the same changes, or say why they cannot', async () => {
  for (const stage of ['Review', 'Pull request']) {
    await withChanges(reply(changes), stage, async viewer => {
      await click(buttonIn(pane(), 'View the changes side by side'));
      assert.equal(viewer.open, true);
      assert.equal(viewer.querySelectorAll('.diff-file').length, 3);
    });
  }
  await withChanges(reply({ files: [], reason: 'Git could not read the changes.' }), 'Review', async viewer => {
    await click(buttonIn(pane(), 'View the changes side by side'));
    assert.equal(viewer.open, false);
    assert.match(pane().textContent, /Git could not read the changes\./);
  });
});

test('a story with no changes yet says so', async () => {
  await withChanges(reply({ ...changes, files: [], uncommitted: false, untracked: [] }), 'Implementation', () => {
    assert.equal(inPane('changes')[0].textContent, 'No files changed yet · aaaaaaa to bbbbbbb');
    assert.equal(buttonIn(pane(), 'View side by side'), undefined);
  });
});

test('a change too large to show lists its files and says so when one is opened', async () => {
  await withChanges(reply({ ...changes, listOnly: true, files: [{ path: 'huge.mjs', added: 60000, removed: 0 }] }), 'Implementation', async viewer => {
    await click(buttonIn(pane(), 'huge.mjs'));
    assert.match(viewer.textContent, /The change is too large to show here\.$/);
  });
});

test('a reused mutation pass identifies its original commit instead of showing old counts', async () => {
  const history = full.map(item => item.detail === 'Nothing changed.' ? { ...item, reusedPass: 'b'.repeat(40) } : item);
  await open(story, history, 'Gates', () => {
    assert.equal(inPane('stage-counts')[1].textContent, 'Mutation passed · unchanged since bbbbbbbbbbbb');
    assert.ok(!railRow('Gates').classes().includes('not-run'));
  });
});

const chain = (id, list, current, extra = {}) => {
  const phaseAfter = index => list[index + 1]?.[0] ?? current;
  const history = [event(-400, 'create', list[0][0], 'Created.')];
  const steps = [];
  list.forEach(([phase, type, data = {}, worker = true], index) => {
    const from = -400 + index * 10;
    steps.push(step(phase, from, part(from, 'working')));
    if (worker) history.push(event(from + 1, 'assign-worker', phase, 'Assigned.', { worker: { id: id + '-w' + index, role: 'tester' } }));
    history.push(event(from + 10, type, phaseAfter(index), 'Handed off at abc1234def after event 9 (' + index + ').', data));
  });
  const end = -400 + list.length * 10;
  steps.push(step(current, end, part(end, 'working')));
  return {
    story: { ...base, id, title: 'Summaries ' + id, brief: 'Brief.', phase: current, createdAt: at(-400), plan: 'The whole plan.', events: [],
      timeline: { start: at(-400), end: null, steps }, ...extra },
    history: history.map((item, index) => ({ seq: index + 1, ...item })).reverse(),
  };
};
const said = 'Agent closing words: released the assignment at abc1234def.';
const render = async ({ story, history }, stage, run, turns = [{ at: at(-1), text: said }]) => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => String(url).startsWith('/api/message') ? reply({ turns, running: false }) : realFetch(url);
  try { await open(story, history, stage, async () => { await settle(); await run(); }); }
  finally { globalThis.fetch = realFetch; }
};
const outsideOf = node => typeof node !== 'object' ? String(node) : node.classes().includes('stage-log') ? '' : node.children.map(outsideOf).join(' ');
const shown = () => outsideOf(pane()).replace(/\s+/g, ' ');
const titles = () => {
  const found = [];
  const visit = node => {
    if (!node || typeof node !== 'object' || node.classes().includes('stage-log')) return;
    if (['h3', 'h4'].includes(node.tag)) found.push(node.textContent);
    node.children.forEach(visit);
  };
  visit(pane());
  return found;
};
const stageLog = async () => {
  const log = inPane('stage-log')[0];
  assert.ok(log, 'the pane has a Stage log');
  assert.ok(!log.hasAttribute('open'), 'the Stage log starts collapsed');
  log.setAttribute('open', '');
  log.open = true;
  dispatch(log, 'toggle');
  await settle();
  return log.textContent;
};
const inOrder = (text, ...marks) => {
  const places = marks.map(mark => text.indexOf(mark));
  assert.ok(places.every((place, index) => place >= 0 && (!index || place > places[index - 1])), 'expected in order: ' + marks.join(' | ') + ' in ' + text);
};
const summarised = async (notes = true) => {
  const heads = titles();
  assert.equal(heads.filter(title => title === 'Summary').length, 1, 'one Summary heading in ' + heads.join(', '));
  assert.equal(heads.includes('Notes'), notes, 'Notes heading in ' + heads.join(', '));
  if (notes) assert.ok(heads.indexOf('Summary') < heads.indexOf('Notes'));
  assert.ok(!heads.includes('What the agent said'));
  const text = shown();
  assert.ok(!/abc1234|event 9|Agent closing words/.test(text), 'the summary area shows only recorded fields: ' + text);
  const children = pane().children;
  assert.ok(children.at(-1) === inPane('stage-log')[0], 'the Stage log comes last');
};
const row = text => walk(pane()).filter(node => ['li', 'tr'].includes(node.tag) && node.textContent.includes(text));
const note = 'The README still names macOS.';
const tests = { new: 16, updated: 3, types: { unit: 7, integration: 8, e2e: 3, docs: 1 }, covers: 'Choosing affected scenarios.', notCovered: 'The CI workflow stays unchanged.' };
const red = { asExpected: true, reason: 'The rule does not exist yet.' };
const writing = (id, summary = tests, redSummary = red, notes = [note]) => chain(id, [
  ['testing', 'handoff', { summary }], ['red', 'handoff', { summary: redSummary, ...(notes ? { notes } : {}) }],
], 'building', { questions: [{ id: 'lane', prompt: 'Which lane?', options: ['A', 'B'], recommended: 0, answer: 'Lane A' }] });

test('Writing tests shows the counts, types, coverage and red result, then notes, then the log', async () => {
  const made = writing('SUM-1');
  made.history.splice(-2, 0, { seq: 50, ...event(-398, 'question', 'testing', 'Which lane?') });
  await render(made, 'Writing tests', async () => {
    await summarised();
    const text = shown();
    for (const pattern of [/19 tests/i, /16 new/i, /3 updated/i, /7 unit/i, /8 integration/i, /3 end-to-end/i, /1 documentation/i, /as expected/i]) assert.match(text, pattern);
    for (const value of [tests.covers, tests.notCovered, red.reason, note]) assert.ok(text.includes(value), value);
    inOrder(text, 'Summary', tests.covers, 'Notes', note);
    assert.ok(!titles().includes('Verify red'));
    assert.ok(!titles().includes('Questions and answers'), 'answered questions move into the log');
    const log = await stageLog();
    for (const value of ['Agent closing words', 'Verify red', 'Lane A', 'abc1234def']) assert.ok(log.includes(value), value + ' is in the log');
  });
});

test('a red run that did not fail as expected says so, and no notes means no Notes heading', async () => {
  const { notCovered, ...covered } = tests;
  await render(writing('SUM-2', covered, { asExpected: false, reason: 'It failed to load.' }, []), 'Writing tests', async () => {
    await summarised(false);
    assert.match(shown(), /not [^.]*as expected|unexpected/i);
    assert.ok(shown().includes('It failed to load.'));
  });
});

test('a harness with no readable message shows the same summary, and the log keeps the closing note', async () => {
  await render(writing('SUM-3'), 'Writing tests', async () => {
    await summarised();
    assert.ok(shown().includes(tests.covers));
    assert.match(await stageLog(), /Closing note/);
  }, []);
});

test('Scout shows what the change touches, the main finding and the risks', async () => {
  const summary = { touches: 'The export menu.', finding: 'One component owns it.', risks: 'Long notes may split.' };
  await render(chain('SUM-4', [['scout', 'handoff', { summary }]], 'planning'), 'Scouting', async () => {
    await summarised(false);
    for (const value of Object.values(summary)) assert.ok(shown().includes(value), value);
  });
});

test('Plan shows the whole plan open, then notes, then the log, with no Summary heading', async () => {
  for (const [id, notes] of [['SUM-5', ['The planner chose one export per note.']], ['SUM-6', undefined]]) {
    const made = chain(id, [['planning', 'plan', { plan: '## Design\n\nExport one note.', ...(notes ? { notes } : {}) }], ['approval', 'approve', {}, false]], 'testing',
      { plan: '## Design\n\nExport one note.', questions: [] });
    await render(made, 'Plan', async () => {
      const heads = titles();
      assert.ok(!heads.includes('Summary'));
      assert.ok(!heads.includes('What the agent said'), 'the message is in the log: ' + heads.join(', '));
      assert.equal(heads.includes('Notes'), Boolean(notes));
      const plan = walk(pane()).find(node => node.classes().includes('md') && node.textContent.includes('Export one note.'));
      assert.equal(plan.closest('details'), null, 'the plan is open without a click');
      if (notes) inOrder(shown(), 'Export one note.', 'Notes', notes[0]);
      assert.equal(pane().children.at(-1), inPane('stage-log')[0]);
      assert.match(await stageLog(), /Agent closing words/);
    });
  }
});

test('Implementation shows what changed in behaviour above the files changed', async () => {
  const changed = ['The menu offers an export.', 'Long notes break between lines.'];
  await render(chain('SUM-7', [['building', 'handoff', { summary: { changed } }]], 'gates'), 'Implementation', async () => {
    await summarised(false);
    inOrder(shown(), changed[0], changed[1], 'Files changed');
  });
});

const checks = [{ name: 'Lint', result: 'passed' }, { name: 'Secrets scan', result: 'failed', note: 'One key in a fixture.' }, { name: 'Type check', result: 'not-run', note: 'No types here.' }];
const gated = (id, gates, mutation) => chain(id, [['gates', 'handoff', { summary: { checks }, command: 'npm test', ...gates }], ['mutation', 'handoff', { summary: {}, command: 'stryker', ...mutation }]], 'review');

test('Gates shows one row per check with its result, count and reason', async () => {
  await render(gated('SUM-8', { counts: { passed: 415, failed: 0 } }, { counts: { killed: 58, total: 60 } }), 'Gates', async () => {
    await summarised(false);
    assert.match(row('Lint')[0]?.textContent ?? '', /passed/i);
    assert.match(row('Secrets scan')[0]?.textContent ?? '', /failed[^]*One key in a fixture\.|One key in a fixture\.[^]*failed/i);
    assert.match(row('Type check')[0]?.textContent ?? '', /not run[^]*No types here\./i);
    assert.match(row('415')[0]?.textContent ?? '', /passed/i);
    assert.match(row('58')[0]?.textContent ?? '', /60/);
    assert.ok(!titles().includes('Mutation'));
  });
});

test('Gates rows say why tests did not run and that a reused mutation pass is unchanged, with no commit', async () => {
  await render(gated('SUM-9', { notRun: 'Documentation only.' }, { reusedPass: 'b'.repeat(40) }), 'Gates', async () => {
    assert.ok(shown().includes('Documentation only.'));
    assert.match(shown(), /unchanged since the last pass/i);
    assert.ok(!shown().includes('bbbbbbb'));
  });
});

const found = [
  { kind: 'bug', path: 'src/a.mjs', summary: 'The header repeats.', severity: 'high' },
  { kind: 'test-gap', path: 'src/b.mjs', summary: 'No empty list test.' },
  { kind: 'docs', path: 'docs/c.md', summary: 'The guide is stale.', severity: 'medium' },
];

test('Review shows the verdict, findings by severity, and each finding once with whether it is fixed', async () => {
  const made = chain('SUM-10', [
    ['review', 'return-to-build', { summary: { verdict: 'BLOCK' }, findings: found }],
    ['building', 'handoff'],
    ['review', 'return-to-build', { summary: { verdict: 'CONCERNS' }, findings: [found[2]] }],
    ['building', 'handoff'],
    ['review', 'handoff', { summary: { verdict: 'ACCEPTED' }, findings: [found[2]] }],
  ], 'publishing');
  await render(made, 'Review', async () => {
    await summarised(false);
    const text = shown();
    for (const pattern of [/accepted/i, /1 high/i, /1 medium/i, /1 unrated/i]) assert.match(text, pattern);
    for (const finding of found) assert.equal(row(finding.summary).length, 1, finding.summary + ' is listed once');
    assert.match(row(found[0].summary)[0].textContent, /Fixed/);
    assert.match(row(found[1].summary)[0].textContent, /Fixed/);
    assert.match(row(found[2].summary)[0].textContent, /Left open \(accepted\)/);
    assert.ok(!row(found[2].summary)[0].textContent.includes('Fixed'));
  });
});

test('findings of a review that sent the story back are open', async () => {
  await render(chain('SUM-11', [['review', 'return-to-build', { summary: { verdict: 'BLOCK' }, findings: [found[0]] }]], 'building'), 'Review', async () => {
    assert.ok(titles().includes('Summary'));
    assert.match(shown(), /block/i);
    assert.match(row(found[0].summary)[0]?.textContent ?? '', /\bOpen\b/);
    assert.ok(!/Fixed|Left open/.test(row(found[0].summary)[0].textContent));
  });
});

test('Before and after and Architecture diagram show the capture or diagram with one line', async () => {
  const artifacts = [
    { id: 'b', kind: 'before', path: '/e/menu-before.png', caption: 'Menu before', at: at(-399) },
    { id: 'a', kind: 'after', path: '/e/menu-after.png', caption: 'Menu after', at: at(-398) },
    { id: 'd', kind: 'diagram', path: '/e/flow.png', caption: 'Flow', at: at(-389) },
  ];
  const made = chain('SUM-12', [['comparison', 'handoff', { summary: { differs: 'The menu gains an export.' } }], ['diagram', 'handoff', { summary: { shows: 'Where the writer sits.' } }]],
    'publishing', { artifacts, comparisonRequested: true, diagram: { completedAt: at(-380), detail: 'Scope.' }, diagramRequested: 'Scope.' });
  for (const [stage, line] of [['Before and after', 'The menu gains an export.'], ['Architecture diagram', 'Where the writer sits.']]) {
    await render(made, stage, async () => {
      await summarised(false);
      assert.ok(shown().includes(line));
      assert.ok(walk(pane()).some(node => node.tag === 'img'));
    });
  }
});

const ci = [{ name: 'Tests (linux)', result: 'passed' }, { name: 'Tests (windows)', result: 'failed' }];
const pr = 'https://github.com/acme/one/pull/9';
const seen = checks => ({ at: at(-1), head: 'c'.repeat(40), status: 'passed', failedCount: 0, failures: [], checks });
const published = (id, list, current, extra = {}) => chain(id, list, current, { pr, prObservation: seen(ci), ...extra });
const opened = ['publishing', 'pr-opened', { summary: { draft: true } }];

test('Pull request shows the link, the draft state, each check and that nothing waits on the owner', async () => {
  await render(published('SUM-13', [opened], 'ci'), 'Pull request', async () => {
    await summarised(false);
    assert.ok(walk(pane()).some(node => node.tag === 'a' && node.textContent === pr));
    assert.match(shown(), /\bDraft\b/);
    for (const check of ci) assert.match(row(check.name)[0]?.textContent ?? '', new RegExp(check.result, 'i'), check.name);
    assert.match(shown(), /Waiting on you[^]*Nothing/i);
  });
});

test('Pull request keeps its summary through ready and merged, whose events carry none', async () => {
  await render(published('SUM-14', [opened, ['ci', 'pr-ready']], 'merge'), 'Pull request', async () => {
    assert.ok(titles().includes('Summary'));
    assert.match(shown(), /\bReady\b/);
    assert.ok(!/\bDraft\b/.test(shown()));
    assert.match(shown(), /Waiting on you/i);
    assert.ok(!/Waiting on you\W*Nothing/i.test(shown()), 'the merge waits on the owner');
  });
  await render(published('SUM-15', [opened, ['ci', 'pr-ready'], ['merge', 'merged', {}, false]], 'retro'), 'Pull request', async () => {
    assert.ok(titles().includes('Summary'));
    assert.match(shown().slice(shown().indexOf('Summary')), /Merged/);
  });
});

test('a pull request sent back to build drops its summary until it is opened again', async () => {
  await render(published('SUM-16', [opened, ['ci', 'return-to-build']], 'building'), 'Pull request', async () => {
    assert.ok(!titles().includes('Summary'));
  });
  await render(published('SUM-17', [opened, ['ci', 'return-to-build'], ['building', 'handoff'], ['publishing', 'pr-opened', { summary: { draft: false } }]], 'ci'), 'Pull request', async () => {
    assert.ok(titles().includes('Summary'));
    assert.match(shown(), /\bReady\b/);
  });
});

test('a pull request with no summary still lists every observed check', async () => {
  await render(published('SUM-18', [['publishing', 'pr-opened']], 'ci'), 'Pull request', async () => {
    assert.ok(!titles().includes('Summary'));
    assert.ok(titles().includes('What the agent said'));
    for (const check of ci) assert.match(row(check.name)[0]?.textContent ?? '', new RegExp(check.result, 'i'), check.name);
  });
});

test('PR review shows the feedback, the thread count by outcome and the threads without commits', async () => {
  const made = published('SUM-19', [['pr-review', 'handoff', { summary: { feedback: 'Two naming comments.' }, threads: [replied, fixed, yours] }]], 'ci', { prReview: { completedAt: at(-1) } });
  await render(made, 'PR review', async () => {
    await summarised(false);
    for (const pattern of [/1 fixed/i, /1 replied/i, /1 needs you/i]) assert.match(shown(), pattern);
    inOrder(shown(), 'Two naming comments.', yours.comment);
    for (const thread of [replied, fixed, yours]) assert.ok(shown().includes(thread.comment));
  });
});

test('Retro shows lessons, lesson pull requests and follow-ups, from a handoff or a release-worker', async () => {
  const summary = { lessons: ['Name the test for each layout rule.'], followups: ['Export a whole notebook.'] };
  const lessonPr = { url: 'https://github.com/acme/skills/pull/31', at: at(-380) };
  for (const [id, type] of [['SUM-20', 'handoff'], ['SUM-21', 'release-worker']]) {
    await render(chain(id, [['retro', type, { summary }]], 'lessons', { retro: { mergedAt: at(-400), lessonPrs: [lessonPr] } }), 'Retro', async () => {
      await summarised(false);
      for (const value of [...summary.lessons, ...summary.followups]) assert.ok(shown().includes(value), value);
      assert.ok(walk(pane()).some(node => node.tag === 'a' && node.getAttribute('href') === lessonPr.url));
    });
  }
});

const secondPass = (id, current, last) => chain(id, [
  ['building', 'handoff', { summary: { changed: ['First pass behaviour.'] } }],
  ['gates', 'return-to-build'],
  ['building', 'handoff', last],
].slice(0, current === 'building' ? 2 : 3), current);

test('a stage running again shows no earlier summary until its new pass records one', async () => {
  await render(secondPass('SUM-22', 'building', {}), 'Implementation', async () => {
    assert.ok(!titles().includes('Summary'));
    assert.ok(!shown().includes('First pass behaviour.'));
  });
  await render(secondPass('SUM-23', 'gates', { summary: { changed: ['Second pass behaviour.'] } }), 'Implementation', async () => {
    assert.ok(titles().includes('Summary'));
    assert.ok(shown().includes('Second pass behaviour.'));
    assert.ok(!shown().includes('First pass behaviour.'));
  });
});

const limit = "You've hit your usage limit.";
const stopped = (id, list, current) => {
  const made = chain(id, list, current);
  made.story.worker = { id: id + '-late', role: 'tester', lastTurn: { outcome: 'failed', at: at(-2), code: 1 } };
  made.story.events = [{ seq: 90, ...event(-2, 'turn-ended', current, 'Worker turn failed (exit code 1).\n' + limit) }];
  made.history.unshift({ seq: 89, ...event(-3, 'assign-worker', current, 'Assigned.', { worker: { id: id + '-late', role: 'tester' } }) }, made.story.events[0]);
  made.history.sort((a, b) => b.seq - a.seq);
  return made;
};

test('a stage whose turn failed says it stopped, and never shows the failed message as its result', async () => {
  for (const made of [stopped('SUM-24', [['planning', 'plan']], 'building'), stopped('SUM-25', [['testing', 'handoff', { summary: tests }]], 'red')]) {
    await render(made, null, async () => {
      assert.match(shown(), /This stage stopped/);
      assert.ok(!titles().includes('What the agent said'), 'the failed message is not offered as the result');
      const everything = pane().textContent + await (inPane('stage-log').length ? stageLog() : Promise.resolve(''));
      assert.match(everything, /Last output before it stopped/);
    }, [{ at: at(-2), text: limit }]);
  }
});

const planned = (id, ...versions) => chain(id, versions.flatMap((text, index) => [
  ['planning', 'plan', { plan: text }], ['approval', index === versions.length - 1 ? 'approve' : 'plan-feedback', {}, false],
]), 'testing', { plan: versions.at(-1), questions: [] });

test('an approved plan with one version is not numbered, and a version with the same text is not repeated as history', async () => {
  await render(planned('SUM-26', 'The only plan.'), 'Plan', async () => {
    assert.match(inPane('plan-outcome')[0].textContent, /^Approved /);
  });
  await render(planned('SUM-27', 'Same plan.', 'Same plan.'), 'Plan', async () => {
    assert.equal(history().length, 0);
    assert.equal(pane().textContent.split('Same plan.').length, 2);
  });
});

test('a plan that was sent back shows no notes from the rejected version while the planner works', async () => {
  const made = chain('SUM-28', [['planning', 'plan', { plan: 'Draft one.', notes: ['Rejected note.'] }], ['approval', 'plan-feedback', {}, false]], 'planning', { questions: [] });
  await render(made, 'Plan', async () => {
    assert.ok(!titles().includes('Notes'));
    assert.ok(!shown().includes('Rejected note.'));
  });
});

test('a review sent back with concerns words the verdict and shows each severity and kind', async () => {
  await render(chain('SUM-29', [['review', 'return-to-build', { summary: { verdict: 'CONCERNS' }, findings: [found[0], found[1]] }]], 'building'), 'Review', async () => {
    assert.match(shown(), /Verdict: Concerns/);
    assert.match(row(found[0].summary)[0].textContent, /^Bug high /);
    assert.match(row(found[1].summary)[0].textContent, /^Test gap unrated /);
    assert.ok(!/\b0 (critical|high|medium|low|unrated)/.test(shown()), shown());
    assert.ok(buttonIn(pane(), 'View the changes side by side'));
  });
});

test('a finding stays open while only other stages have passed since the review', async () => {
  const made = chain('SUM-30', [['review', 'return-to-build', { summary: { verdict: 'BLOCK' }, findings: [found[0]] }], ['building', 'handoff']], 'gates');
  await render(made, 'Review', async () => {
    assert.match(row(found[0].summary)[0].textContent, /\bOpen$/);
  });
});

test('two findings in one file are two findings, and a finding keeps the severity it was first listed with', async () => {
  const other = { kind: 'bug', path: found[0].path, summary: 'The footer repeats.', severity: 'low' };
  const { severity, ...unrated } = found[0];
  const made = chain('SUM-31', [
    ['review', 'return-to-build', { summary: { verdict: 'BLOCK' }, findings: [found[0], other] }], ['building', 'handoff'],
    ['review', 'return-to-build', { summary: { verdict: 'BLOCK' }, findings: [unrated] }],
  ], 'building');
  await render(made, 'Review', async () => {
    assert.match(shown(), /2 findings: 1 high, 1 low/);
    assert.match(row(found[0].summary)[0].textContent, /^Bug high /);
    assert.equal(row(other.summary).length, 1);
  });
});

const acceptedThen = (id, ...last) => chain(id, [
  ['review', 'handoff', { summary: { verdict: 'ACCEPTED' }, findings: [found[0]] }],
  ['publishing', 'return-to-build'], ['building', 'handoff'], ['review', ...last],
], 'building');

test('an accepted finding is not fixed until a later review passes without it', async () => {
  await render(acceptedThen('SUM-32', 'return-to-build', { summary: { verdict: 'BLOCK' }, findings: [found[2]] }), 'Review', async () => {
    assert.ok(!row(found[0].summary)[0].textContent.includes('Fixed'));
  });
  await render(acceptedThen('SUM-33', 'handoff', { summary: { verdict: 'CLEAN' } }), 'Review', async () => {
    assert.match(row(found[0].summary)[0].textContent, /Fixed$/);
  });
});

test('two endings recorded at the same instant are read in the order they were recorded', async () => {
  const made = chain('SUM-34', [['testing', 'handoff', { summary: tests }], ['red', 'handoff', { summary: red }, false]], 'building');
  const first = made.history.find(item => item.detail.endsWith('(0).')).at;
  made.history = made.history.map(item => item.detail.endsWith('(1).') ? { ...item, at: first } : item);
  await render(made, 'Writing tests', async () => {
    assert.ok(shown().includes(red.reason), shown());
    assert.ok(shown().includes(tests.covers), shown());
  });
});

test('a summary still shows when the history holds only the event that carries it', async () => {
  const summary = { touches: 'The export menu.', finding: 'One owner.', risks: 'None known.' };
  const made = chain('SUM-35', [['scout', 'handoff', { summary }]], 'planning');
  made.story.events = [made.history[0]];
  await render({ story: made.story, history: [] }, 'Scouting', async () => {
    assert.ok(titles().includes('Summary'), titles().join(', '));
    assert.ok(shown().includes(summary.touches));
  });
});

test('Writing tests leaves out absent coverage gaps and test types with no tests', async () => {
  const unit = { new: 2, updated: 0, types: { unit: 2, integration: 0, e2e: 0, docs: 0 }, covers: 'The writer.' };
  await render(writing('SUM-36', unit, red, []), 'Writing tests', async () => {
    assert.match(shown(), /2 unit/);
    assert.ok(!/Not covered|0 integration|0 end-to-end|0 documentation/.test(shown()), shown());
    for (const item of walk(pane()).filter(node => node.tag === 'li')) assert.notEqual(item.textContent, '', 'no empty row');
  });
});

test('Implementation links the files changed in the pull request, and one check is listed on its own', async () => {
  await render(chain('SUM-37', [['building', 'handoff', { summary: { changed: ['One change.'] } }]], 'gates', { pr }), 'Implementation', async () => {
    assert.ok(walk(pane()).some(node => node.tag === 'a' && node.textContent === 'Files changed in the pull request'));
  });
  await render(published('SUM-38', [opened], 'ci', { prObservation: seen([ci[0]]) }), 'Pull request', async () => {
    assert.match(row(ci[0].name)[0]?.textContent ?? '', /passed/);
  });
  await render(published('SUM-39', [opened], 'ci', { prObservation: { ...seen(ci), moreChecks: 2 } }), 'Pull request', async () => {
    assert.equal(row('2 more checks').length, 1);
  });
});

test('Pull request shows required runs, the merge conflict, the captures button and the changes button', async () => {
  const run = { name: 'Nightly', head: 'c'.repeat(40), result: 'passed', url: 'https://ci.example.com/1', id: 1 };
  const artifacts = [{ id: 'b', kind: 'before', path: '/e/menu-before.png', caption: 'Menu before', at: at(-399) }, { id: 'a', kind: 'after', path: '/e/menu-after.png', caption: 'Menu after', at: at(-398) }];
  const made = published('SUM-40', [opened], 'ci', { requiredPipelines: ['Nightly'], pipelineRuns: [run], artifacts, prObservation: { ...seen(ci), merge: 'conflicting' } });
  await render(made, 'Pull request', async () => {
    assert.match(shown(), /Nightly: passed · link/);
    assert.match(shown(), /Merge conflict with main/);
    assert.ok(buttonIn(pane(), 'View before and after'));
    assert.ok(buttonIn(pane(), 'View the changes side by side'));
  });
});

const summaryText = () => inPane('stage-summary')[0].textContent;

test('Pull request counts one open question as waiting on the owner', async () => {
  const questions = [{ id: 'one', prompt: 'Which?', options: ['A', 'B'], recommended: 0 }];
  await render(published('SUM-41', [opened], 'ci', { questions }), 'Pull request', async () => {
    assert.match(summaryText(), /Waiting on you: answer 1 question/);
  });
});

test('a pull request the watcher has not looked at yet still shows its summary', async () => {
  const readyAtOpen = ['publishing', 'pr-opened', { summary: { draft: false } }];
  for (const [id, event, state] of [['SUM-53', opened, 'Draft'], ['SUM-54', readyAtOpen, 'Ready']]) {
    await render(published(id, [event], 'ci', { prObservation: undefined }), 'Pull request', async () => {
      assert.ok(titles().includes('Summary'), titles().join(', '));
      assert.match(summaryText(), new RegExp('State: ' + state));
      assert.match(summaryText(), /Waiting on you: Nothing/);
    });
  }
});

test('Pull request separates the things waiting on the owner with semicolons', async () => {
  const questions = [{ id: 'one', prompt: 'Which?', options: ['A', 'B'], recommended: 0 }];
  const review = { changesRequested: ['reviewer-a', 'reviewer-b'] };
  await render(published('SUM-55', [opened, ['ci', 'pr-ready']], 'merge', { questions, prObservation: { ...seen(ci), review } }), 'Pull request', async () => {
    assert.ok(summaryText().includes('Waiting on you: answer 1 question; changes requested by reviewer-a, reviewer-b; review and merge the pull request'), summaryText());
  });
});

test('a review with no changes requested leaves nothing waiting on the owner', async () => {
  const review = { changesRequested: [] };
  await render(published('SUM-58', [opened], 'ci', { prObservation: { ...seen(ci), review } }), 'Pull request', async () => {
    assert.match(summaryText(), /Waiting on you: Nothing/);
  });
});

test('a merge known from Hawkeye or from the retro record reads Merged, with no changes left waiting', async () => {
  const review = { changesRequested: ['reviewer-a'] };
  for (const [id, extra] of [['SUM-42', { prObservation: { ...seen(ci), status: 'merged', review } }], ['SUM-43', { retro: { mergedAt: at(-1) }, prObservation: { ...seen(ci), review } }]]) {
    await render(published(id, [opened], 'retro', extra), 'Pull request', async () => {
      assert.match(summaryText(), /State: Merged/);
      assert.match(summaryText(), /Waiting on you: Nothing/);
    });
  }
});

for (const [id, status, state] of [['SUM-56', 'merged', 'Merged'], ['SUM-57', 'closed', 'Closed without merge']]) {
  test('a ' + status + ' pull request still in the merge phase leaves nothing waiting on the owner', async () => {
    const review = { changesRequested: ['reviewer-a'] };
    await render(published(id, [opened, ['ci', 'pr-ready']], 'merge', { prObservation: { ...seen(ci), status, review } }), 'Pull request', async () => {
      assert.match(summaryText(), new RegExp('State: ' + state));
      assert.match(summaryText(), /Waiting on you: Nothing/);
    });
  });
}

test('a pull request closed without merge says so, not Ready or Draft', async () => {
  await render(published('SUM-47', [opened], 'ci', { prObservation: { ...seen(ci), status: 'closed' } }), 'Pull request', async () => {
    assert.match(summaryText(), /State: Closed without merge/);
    assert.ok(!/\b(Ready|Draft)\b/.test(summaryText()), summaryText());
  });
});

test('a pull request opened again as a draft is not ready because an earlier one was', async () => {
  const made = published('SUM-44', [opened, ['ci', 'pr-ready'], ['merge', 'return-to-build'], ['building', 'handoff'], opened], 'ci');
  await render(made, 'Pull request', async () => assert.match(summaryText(), /State: Draft/));
});

test('a return from PR review drops the Pull request summary', async () => {
  const made = published('SUM-45', [opened, ['ci', 'handoff'], ['pr-review', 'return-to-build', { summary: { feedback: 'Rename it.' } }]], 'building', { prReview: { completedAt: at(-1) } });
  await render(made, 'Pull request', async () => assert.ok(!titles().includes('Summary'), titles().join(', ')));
});

test('PR review counts only the outcomes it had and links the pull request', async () => {
  const made = published('SUM-46', [['pr-review', 'handoff', { summary: { feedback: 'One import.' }, threads: [fixed] }]], 'ci', { prReview: { completedAt: at(-1) } });
  await render(made, 'PR review', async () => {
    assert.match(shown(), /1 fixed/);
    assert.ok(!/\b0 /.test(shown()), shown());
    assert.ok(walk(pane()).some(node => node.tag === 'a' && node.getAttribute('href') === pr));
  });
});

test('Retro gives each lesson pull request its state, and says there is nothing only when there is nothing', async () => {
  const none = { lessons: [], followups: [] };
  const lessonPr = { url: 'https://github.com/acme/skills/pull/31', at: at(-380), observation: { status: 'merged' } };
  await render(chain('SUM-47', [['retro', 'handoff', { summary: none }]], 'lessons', { retro: { mergedAt: at(-400), lessonPrs: [lessonPr] } }), 'Retro', async () => {
    assert.match(row(lessonPr.url)[0].textContent, / · merged$/);
    assert.ok(!shown().includes('No lessons or follow-ups.'));
  });
  await render(chain('SUM-48', [['retro', 'handoff', { summary: none }]], 'lessons', { retro: { mergedAt: at(-400) } }), 'Retro', async () => {
    assert.ok(shown().includes('No lessons or follow-ups.'));
  });
});

test('reopening the Stage log does not repeat the messages, and it prints no stray values', async () => {
  await render(writing('SUM-49'), 'Writing tests', async () => {
    const once = await stageLog();
    const log = inPane('stage-log')[0];
    log.open = false;
    dispatch(log, 'toggle');
    log.open = true;
    dispatch(log, 'toggle');
    await settle();
    assert.equal(log.textContent, once);
    assert.equal(walk(log).filter(node => node.classes().includes('stage-said')).length, 1);
    const stray = walk(log).flatMap(node => node.children).filter(child => child === false || child === null || child === undefined);
    assert.deepEqual(stray, [], 'a browser prints these as words');
  });
});

test('a summarised stage keeps the captures it took', async () => {
  const artifacts = [{ id: 's', kind: 'before', path: '/e/scout-before.png', caption: 'As found', at: at(-395) }];
  const summary = { touches: 'The menu.', finding: 'One owner.', risks: 'None known.' };
  await render(chain('SUM-50', [['scout', 'handoff', { summary }]], 'planning', { artifacts }), 'Scouting', async () => {
    assert.ok(titles().includes('Captured here'), titles().join(', '));
  });
});

test('the Gates log keeps the mutation note', async () => {
  await render(gated('SUM-51', { counts: { passed: 1, failed: 0 } }, { counts: { killed: 1, total: 1 } }), 'Gates', async () => {
    const log = await stageLog();
    assert.match(log, /Mutation[^]*after event 9 \(1\)\./);
  });
});

test('a review with findings and no summary does not repeat them as a closing note', async () => {
  await render(chain('SUM-52', [['review', 'return-to-build', { findings: [found[0]] }]], 'building'), 'Review', async () => {
    assert.ok(shown().includes(found[0].summary));
    assert.ok(!titles().includes('Closing note'), titles().join(', '));
  }, []);
});

const listed = () => walk(pane()).filter(node => node.tag === 'li').map(node => node.textContent);
const onOneLine = (...lines) => {
  const items = listed();
  for (const line of lines) assert.ok(items.includes(line), 'expected one list item "' + line + '" in ' + JSON.stringify(items));
};

test('Scout puts each label and its value in one list item', async () => {
  const summary = { touches: 'The export menu.', finding: 'One component owns it.', risks: 'Long notes may split.' };
  await render(chain('ROW-1', [['scout', 'handoff', { summary }]], 'planning'), 'Scouting', async () => {
    onOneLine('Touches: The export menu.', 'Main finding: One component owns it.', 'Risks: Long notes may split.');
  });
});

test('Writing tests puts the red result and its reason in one list item', async () => {
  for (const [id, asExpected, label] of [['ROW-2', true, 'Red run failed as expected'], ['ROW-3', false, 'Red run did not fail as expected']]) {
    await render(writing(id, tests, { asExpected, reason: red.reason }), 'Writing tests', async () => {
      onOneLine(label + ': ' + red.reason, 'Covers: ' + tests.covers, 'Not covered: ' + tests.notCovered);
    });
  }
});

test('Review puts the verdict label and its value in one list item', async () => {
  await render(chain('ROW-4', [['review', 'handoff', { summary: { verdict: 'CLEAN' } }]], 'publishing'), 'Review', async () => {
    onOneLine('Verdict: Clean');
  });
});

test('Pull request puts the state and what waits on the owner in one list item each', async () => {
  await render(published('ROW-5', [opened], 'ci'), 'Pull request', async () => {
    onOneLine('State: Draft', 'Waiting on you: Nothing');
  });
});

test('while a second Gates pass waits on mutation, the first pass mutation row does not show', async () => {
  const gatesPass = passed => ['gates', 'handoff', { summary: { checks }, command: 'npm test', counts: { passed, failed: 0 } }];
  const made = chain('SUM-53', [['building', 'handoff'], gatesPass(415), ['mutation', 'handoff', { summary: {}, command: 'stryker', counts: { killed: 58, total: 60 } }],
    ['review', 'return-to-build'], ['building', 'handoff'], gatesPass(420)], 'mutation');
  await render(made, 'Gates', async () => {
    assert.match(summaryText(), /420 passed/);
    assert.ok(!/Mutants|58 of 60/.test(summaryText()), summaryText());
  });
});

test('the opened Stage log shows the agent messages, not hidden', async () => {
  await render(writing('SUM-54'), 'Writing tests', async () => {
    await stageLog();
    const log = inPane('stage-log')[0];
    const message = walk(log).find(node => node.classes().includes('stage-said'));
    assert.ok(message, 'the opened log holds the agent message');
    for (let node = message; node !== log; node = node.parent) assert.ok(!node.hasAttribute('hidden'), 'hidden: ' + node.tag);
  });
});

test('a new pull request observation redraws its rows and leaves an open Stage log open', async () => {
  const running = [{ name: 'Tests (linux)', result: 'passed' }, { name: 'Tests (windows)', result: 'running' }];
  for (const [id, event] of [['LIVE-1', opened], ['LIVE-2', ['publishing', 'pr-opened']]]) {
    const made = published(id, [event], 'ci', { prObservation: seen(running) });
    await render(made, 'Pull request', async () => {
      await stageLog();
      const log = inPane('stage-log')[0];
      await frame([{ ...made.story, prObservation: seen(ci) }]);
      await settle();
      assert.equal(inPane('stage-log')[0], log, 'the Stage log is not redrawn');
      assert.ok(log.open);
      assert.match(row('Tests (windows)')[0].textContent, /failed/);
      assert.equal(row('Tests (windows)').length, 1);
    });
  }
});

test('the Stage log keeps the earlier agents when the newest agent has no message', async () => {
  await render(writing('LIVE-3'), 'Writing tests', async () => {
    const log = await stageLog();
    assert.match(log, /Handed off at abc1234def after event 9 \(1\)\./);
    assert.match(log, /1 earlier agent/);
  }, []);
});

test('PR review keeps the latest pass in the Summary and lists every pass with commits in the Stage log', async () => {
  const early = { ...fixed, comment: 'First pass comment.', commit: 'feed1234beef5678900' };
  const pass = (type, threads) => ['pr-review', type, { summary: { feedback: 'Naming.' }, threads }];
  const made = published('LIVE-4', [pass('return-to-build', [early, going]), ['building', 'handoff'], ['publishing', 'pr-opened', { summary: { draft: false } }], pass('handoff', [fixed])], 'ci',
    { prReview: { completedAt: at(-1) } });
  await render(made, 'PR review', async () => {
    assert.ok(shown().includes(fixed.comment));
    assert.ok(!shown().includes(early.comment) && !shown().includes(going.comment), shown());
    const log = await stageLog();
    for (const value of [early.comment, going.comment, fixed.comment, 'feed1234beef', 'abc1234def56']) assert.ok(log.includes(value), value);
    assert.ok(!/abc1234|feed1234/.test(shown()), shown());
  });
});

test('Pull request shows the check status and failures when the observation has no check list', async () => {
  const cases = [['LIVE-5', 'failed', ['Build', 'Lint'], 'Checks: failed · Build, Lint'], ['LIVE-6', 'running', [], 'Checks: running'], ['LIVE-7', 'passed', [], undefined]];
  for (const [id, status, failures, line] of cases) {
    await render(published(id, [opened], 'ci', { prObservation: { ...seen(undefined), status, failures } }), 'Pull request', async () => {
      assert.equal(listed().find(item => item.startsWith('Checks:')), line);
    });
  }
  await render(published('LIVE-8', [opened], 'ci', { prObservation: { ...seen(ci), status: 'failed' } }), 'Pull request', async () => {
    assert.ok(!listed().some(item => item.startsWith('Checks:')));
  });
});

const observedAgain = async (story, observation) => {
  await frame([{ ...story, prObservation: structuredClone(observation) }]);
  await settle();
};

test('redrawn pull request rows hold only nodes, with no false or nested list for the page to print', async () => {
  for (const [id, event] of [['LIVE-9', opened], ['LIVE-10', ['publishing', 'pr-opened']]]) {
    const made = published(id, [event], 'ci', { prObservation: seen([ci[0]]) });
    await render(made, 'Pull request', async () => {
      const holder = row(ci[0].name)[0].parent.parent;
      const replace = holder.replaceChildren;
      let passed;
      holder.replaceChildren = (...nodes) => { passed = nodes; replace.call(holder, ...nodes); };
      await observedAgain(made.story, seen(ci));
      assert.ok(passed?.length, 'the rows were redrawn');
      assert.deepEqual(passed.filter(node => !(node instanceof Node)), []);
    });
  }
});

test('an unchanged pull request observation keeps the same rows, before and after a change, and each change is drawn', async () => {
  const running = [{ name: 'Tests (windows)', result: 'running' }];
  for (const [id, event] of [['LIVE-11', opened], ['LIVE-12', ['publishing', 'pr-opened']]]) {
    const made = published(id, [event], 'ci', { prObservation: seen(running) });
    await render(made, 'Pull request', async () => {
      const line = () => row('Tests (windows)')[0];
      const first = line();
      await observedAgain(made.story, seen(running));
      assert.equal(line(), first, 'the first row was drawn again with nothing new');
      for (const [checks, result] of [[running, 'running'], [ci, 'failed'], [[{ name: 'Tests (windows)', result: 'skipped' }], 'skipped']]) {
        await observedAgain(made.story, seen(checks));
        assert.match(line().textContent, new RegExp(result + '$'));
        const drawn = line();
        await observedAgain(made.story, seen(checks));
        assert.equal(line(), drawn, 'the ' + result + ' row was drawn again with nothing new');
      }
    });
  }
});

test('a pull request pane with no summary links the pull request', async () => {
  await render(published('LIVE-13', [['publishing', 'pr-opened']], 'ci'), 'Pull request', async () => {
    assert.ok(!titles().includes('Summary'));
    assert.ok(walk(pane()).some(node => node.tag === 'a' && node.getAttribute('href') === pr && node.textContent === pr));
  });
});

const newestMessage = () => inPane('stage-said')[0].querySelector('.said');
const twoAgents = [['testing', 'handoff'], ['red', 'handoff']];

test('an ending no agent attended does not stand in for the newest agent message', async () => {
  const made = chain('LIVE-14', [...twoAgents, ['building', 'handoff'], ['testing', 'handoff', {}, false]], 'building');
  await render(made, 'Writing tests', async () => {
    assert.equal(newestMessage().textContent, 'No message was kept.');
  }, []);
});

test('the closing note stands in for a missing newest message without a heading outside the Stage log', async () => {
  await render(chain('LIVE-15', twoAgents, 'building'), 'Writing tests', async () => {
    const holder = newestMessage();
    assert.deepEqual(holder.children.filter(node => !(node instanceof Node)), []);
    assert.equal(holder.textContent, 'Handed off at abc1234def after event 9 (1).');
  }, []);
});

test('a new frame does not reopen or redraw a story window the owner closed', async () => {
  const made = published('LIVE-16', [opened], 'ci');
  await render(made, 'Pull request', async () => {
    const dialog = document.getElementById('detail');
    let reopened = 0;
    const before = pane();
    dialog.open = false;
    dialog.showModal = () => { reopened++; };
    try {
      await frame([{ ...made.story, phase: 'merge', blocked: 'Waiting.' }]);
      await settle();
      assert.equal(reopened, 0);
      assert.equal(pane(), before);
    } finally {
      delete dialog.open;
      delete dialog.showModal;
    }
  });
});
