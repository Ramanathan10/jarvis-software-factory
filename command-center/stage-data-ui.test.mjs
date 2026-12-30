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
    assert.equal(pane().textContent.split('The scope grew.').length, 2 + inPane('stage-log')[0].textContent.split('The scope grew.').length - 1);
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
