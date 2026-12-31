import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const runningTimeline = { start: at(-389), end: null, steps: [
  step('scout', -389, part(-389, 'working')),
  step('planning', -349, part(-349, 'working'), part(-329, 'waiting')),
  step('building', -169, part(-169, 'working')),
] };
const running = { ...base, id: 'RUN-1', title: 'Running story', brief: 'Show where the time went.', phase: 'building', createdAt: at(-389), worker: { id: 'w1', role: 'implementer', session: 's1', turn }, timeline: runningTimeline, events: [{ seq: 5, at: at(-1), type: 'activity', phase: 'building', detail: 'Writing code.' }] };
const waitingTimeline = { start: at(-100), end: null, steps: [step('planning', -100, part(-100, 'working'), part(-50, 'waiting'))] };
const waiting = { ...base, id: 'WAIT-1', title: 'Waiting story', brief: 'Waits on the owner.', phase: 'planning', createdAt: at(-100), timeline: waitingTimeline, events: [] };
const doneTimeline = { start: at(-600), end: at(-300), steps: [step('planning', -600, part(-600, 'working'), part(-500, 'waiting')), step('ci', -400, part(-400, 'idle'))] };
const done = { ...base, id: 'DONE-1', title: 'Shipped story', brief: 'Already merged.', phase: 'closed', createdAt: at(-600), updatedAt: at(-1), timeline: doneTimeline, pr: 'https://github.com/acme/one/pull/7', events: [{ seq: 9, at: at(-300), type: 'merged', phase: 'retro', detail: 'Merged.' }] };
const bare = { ...base, id: 'BARE-1', title: 'No history story', brief: 'Nothing readable.', phase: 'planning', createdAt: at(-10), timeline: null, events: [] };
const odd = { ...base, id: 'ODD-1', title: 'Unknown phase story', brief: 'Odd.', phase: 'planning', createdAt: at(-30), timeline: { start: at(-30), end: null, steps: [step('mystery-phase', -30, part(-30, 'idle'))] }, events: [] };
const everyStory = [running, waiting, done, bare, odd];

const frame = list => sources.at(-1).listeners.stories({ data: JSON.stringify({ stories: list }) });
const tick = () => intervals.at(-1)();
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
const fireAll = (node, types) => types.forEach(type => dispatch(node, type));
const hover = node => fireAll(node, ['pointerenter', 'mouseenter', 'pointerover', 'mouseover']);
const leave = node => fireAll(node, ['pointerleave', 'mouseleave', 'pointerout', 'mouseout']);
const focus = node => { node.focus(); fireAll(node, ['focus', 'focusin']); };
const press = (node, key) => dispatch(node, 'keydown', { key });
const click = async node => { dispatch(node, 'click'); await settle(); };
const show = async name => click(viewButtons.find(button => button.getAttribute('data-view') === name));
const rowOf = id => walk(board()).find(node => node.tag === 'article' && node.textContent.includes(id) && node.querySelector('.id')?.textContent === id);
const groupIn = root => walk(root).find(node => node.attributes.role === 'group' && node.attributes['aria-label']?.startsWith('Where the time went'));
const segmentsIn = group => walk(group).filter(node => node.attributes.role === 'img');
const totalsOf = root => walk(root).find(node => node.classes().includes('time-totals'));
const barIn = root => {
  const group = groupIn(root);
  assert.ok(group, 'a bar: an element with role="group" named "Where the time went"');
  return group;
};
const totalsIn = root => {
  const line = totalsOf(root);
  assert.ok(line, 'a totals line: an element with class time-totals');
  return line;
};
const flexOf = node => Number(String(node.style.cssText ?? '').match(/flex-grow:\s*([\d.e+-]+)/)?.[1] ?? node.style.flexGrow ?? NaN);
const label = segment => segment.attributes['aria-label'];

await frame(everyStory);
await show('track');

const runningTotals = '6h 29m total · 2h 40m waiting on you (41%)';
const doneTotals = '5h 0m total · 1h 40m waiting on you (33%)';

test('a running story\'s Track row has a bar from creation to now, with the owner\'s totals line', () => {
  const row = rowOf('RUN-1');
  assert.ok(row, 'the Track row');
  const group = barIn(row);
  assert.ok(group, 'a group named "Where the time went" in the row');
  assert.equal(segmentsIn(group).length, 3);
  assert.equal(totalsIn(row).textContent, runningTotals);
  assert.ok(label(group).includes(runningTotals), 'the bar\'s accessible name carries the totals line');
});

test('the totals line replaces the elapsed time on a Track row and carries its Started tip', () => {
  const row = rowOf('RUN-1');
  assert.equal(walk(row).filter(node => node.tag === 'time' && node.classes().includes('elapsed')).length, 0);
  assert.match(totalsIn(row).attributes.title ?? '', /^Started .* · updated /);
});

test('segments follow the story\'s phases, name the step in their accessible name and carry the step\'s role', () => {
  const segments = segmentsIn(barIn(rowOf('RUN-1')));
  assert.deepEqual(segments.map(segment => segment.attributes['data-role']), ['scout', 'planner', 'implementer']);
  assert.equal(label(segments[1]), 'Planning 3h 0m: agents working 20m, waiting on you 2h 40m');
  assert.equal(label(segments[0]), 'Scouting 40m: agents working 40m');
});

test('segment widths follow the step lengths', () => {
  const segments = segmentsIn(barIn(rowOf('RUN-1')));
  const widths = segments.map(flexOf);
  assert.ok(widths.every(Number.isFinite), 'each segment sets flex-grow');
  assert.ok(Math.abs(widths[1] / widths[0] - 180 / 40) < 0.01);
  assert.ok(Math.abs(widths[2] / widths[0] - 169 / 40) < 0.01);
});

test('each segment holds one part for each kind run, marked by kind, in time order', () => {
  const segments = segmentsIn(barIn(rowOf('RUN-1')));
  const kinds = segment => walk(segment).filter(node => node !== segment && node.attributes['data-kind']).map(node => node.attributes['data-kind']);
  assert.deepEqual(segments.map(kinds), [['working'], ['working', 'waiting'], ['working']]);
});

test('a step with an unknown phase shows its raw name', () => {
  const [segment] = segmentsIn(barIn(rowOf('ODD-1')));
  assert.ok(label(segment).startsWith('mystery-phase '));
});

test('a story with no readable history shows no bar and still has its row', () => {
  const row = rowOf('BARE-1');
  assert.ok(row);
  assert.equal(groupIn(row), undefined);
  assert.equal(totalsOf(row), undefined);
});

test('a legend names the three kinds above the Track rows', () => {
  const head = walk(board()).find(node => node.classes().includes('track-head'));
  const legend = walk(head).find(node => node.classes().includes('time-legend'));
  assert.ok(legend, 'a legend in the Track head');
  for (const text of ['Agents working', 'Waiting on you', 'Idle']) assert.ok(legend.textContent.includes(text), text);
  assert.deepEqual(walk(legend).filter(node => node.attributes['data-kind']).map(node => node.attributes['data-kind']).sort(), ['idle', 'waiting', 'working']);
});

test('each bar is one Tab stop and arrow keys, Home and End move between its segments', () => {
  const group = barIn(rowOf('RUN-1'));
  const [first, second, third] = segmentsIn(group);
  assert.deepEqual([first, second, third].map(segment => segment.attributes.tabindex), ['0', '-1', '-1']);
  focus(first);
  press(first, 'ArrowRight');
  assert.equal(document.activeElement, second);
  assert.deepEqual([first, second, third].map(segment => segment.attributes.tabindex), ['-1', '0', '-1']);
  press(second, 'End');
  assert.equal(document.activeElement, third);
  press(third, 'ArrowRight');
  assert.equal(document.activeElement, third, 'arrow keys stop at the end');
  press(third, 'ArrowLeft');
  assert.equal(document.activeElement, second);
  press(second, 'Home');
  assert.equal(document.activeElement, first);
  press(first, 'ArrowLeft');
  assert.equal(document.activeElement, first, 'arrow keys stop at the start');
  assert.equal(segmentsIn(group).filter(segment => segment.attributes.tabindex === '0').length, 1);
  dispatch(first, 'blur');
  document.activeElement = null;
});

test('Enter on a row\'s segment reaches the row and opens the story', async () => {
  const [first] = segmentsIn(barIn(rowOf('RUN-1')));
  const event = press(first, 'Enter');
  assert.ok(!event.stopped, 'the bar leaves Enter to the row');
  await settle();
  assert.ok(detail().textContent.includes('Running story'));
});

test('pointing at a segment shows its text in the totals line, and leaving restores the totals', () => {
  const row = rowOf('RUN-1');
  const segment = segmentsIn(barIn(row))[1];
  hover(segment);
  assert.equal(totalsIn(row).textContent, label(segment));
  leave(segment);
  assert.equal(totalsIn(row).textContent, runningTotals);
});

test('a focused segment shows its text, and a pointer leaving another segment returns the focused one\'s text', () => {
  const row = rowOf('RUN-1');
  const [first, second] = segmentsIn(barIn(row));
  focus(first);
  assert.equal(totalsIn(row).textContent, label(first));
  hover(second);
  assert.equal(totalsIn(row).textContent, label(second));
  leave(second);
  assert.equal(totalsIn(row).textContent, label(first));
  dispatch(first, 'blur');
  dispatch(first, 'focusout');
  document.activeElement = null;
  hover(second);
  leave(second);
  assert.equal(totalsIn(row).textContent, runningTotals);
});

test('a segment that is not the Tab stop shows its text when focus reaches it, and keeps it after the pointer leaves another', () => {
  const row = rowOf('RUN-1');
  const [first, second, third] = segmentsIn(barIn(row));
  assert.equal(third.attributes.tabindex, '-1');
  focus(third);
  assert.equal(totalsIn(row).textContent, label(third));
  hover(second);
  leave(second);
  assert.equal(totalsIn(row).textContent, label(third), 'the focused segment text returns');
  assert.equal(third.attributes.tabindex, '0');
  assert.equal(first.attributes.tabindex, '-1');
  dispatch(third, 'blur');
  document.activeElement = null;
  assert.equal(totalsIn(row).textContent, runningTotals);
});

test('arrows, Home and End with Alt, Ctrl, Meta or Shift held are left to the browser', () => {
  const [first] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(first);
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
    for (const key of ['ArrowRight', 'End']) {
      const event = dispatch(first, 'keydown', { key, [modifier]: true });
      assert.ok(!event.defaultPrevented, modifier + ' ' + key + ' is not prevented');
      assert.equal(document.activeElement, first, modifier + ' ' + key + ' does not move focus');
    }
  }
  dispatch(first, 'blur');
  document.activeElement = null;
});

test('focus returns to the same segment after the row is redrawn', async () => {
  const [, second, third] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(third);
  const before = rowOf('RUN-1');
  frame(everyStory.map(story => story === running ? { ...story, updatedAt: at(0), events: [{ seq: 6, at: at(0), type: 'activity', phase: 'building', detail: 'More code.' }] } : story));
  const after = rowOf('RUN-1');
  assert.notEqual(after, before, 'the row was redrawn');
  const segments = segmentsIn(barIn(after));
  assert.equal(document.activeElement, segments[2]);
  assert.equal(segments.filter(segment => segment.attributes.tabindex === '0').length, 1);
  frame(everyStory);
  assert.ok(second);
});

test('focus falls back to the last segment when its own segment is gone', () => {
  const [, , third] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(third);
  const shorter = { ...runningTimeline, steps: runningTimeline.steps.slice(0, 2) };
  frame(everyStory.map(story => story === running ? { ...story, timeline: shorter, updatedAt: at(0) } : story));
  const segments = segmentsIn(barIn(rowOf('RUN-1')));
  assert.equal(segments.length, 2);
  assert.equal(document.activeElement, segments[1]);
  frame(everyStory);
});

test('a frame with a new step shows it on the next frame', () => {
  const longer = { ...runningTimeline, steps: [...runningTimeline.steps, step('gates', -1, part(-1, 'idle'))] };
  frame(everyStory.map(story => story === running ? { ...story, timeline: longer } : story));
  assert.equal(segmentsIn(barIn(rowOf('RUN-1'))).length, 4);
  frame(everyStory);
  assert.equal(segmentsIn(barIn(rowOf('RUN-1'))).length, 3);
});

test('a tick grows a running story\'s bar and totals, its share and its labels, without rebuilding the nodes', () => {
  const row = rowOf('RUN-1');
  const group = barIn(row);
  const segments = segmentsIn(group);
  focus(segments[2]);
  const widthBefore = flexOf(segments[2]);
  clock += 5 * MIN;
  tick();
  assert.equal(rowOf('RUN-1'), row);
  assert.equal(barIn(row), group);
  assert.ok(segmentsIn(group).every((segment, index) => segment === segments[index]) && segmentsIn(group).length === segments.length);
  assert.equal(document.activeElement, segments[2]);
  dispatch(segments[2], 'blur');
  document.activeElement = null;
  assert.equal(totalsIn(row).textContent === runningTotals, false);
  assert.equal(totalsIn(row).textContent, '6h 34m total · 2h 40m waiting on you (40%)');
  assert.equal(label(segments[2]), 'Implementation 2h 54m: agents working 2h 54m');
  assert.ok(label(group).includes('6h 34m total · 2h 40m waiting on you (40%)'));
  assert.ok(flexOf(segments[2]) > widthBefore);
  clock -= 5 * MIN;
  tick();
});

test('a tick refreshes the focused segment\'s text shown in the totals line', () => {
  const row = rowOf('RUN-1');
  const segments = segmentsIn(barIn(row));
  focus(segments[2]);
  clock += 5 * MIN;
  tick();
  assert.equal(totalsIn(row).textContent, 'Implementation 2h 54m: agents working 2h 54m');
  clock -= 5 * MIN;
  tick();
  document.activeElement = null;
  leave(segments[2]);
});

test('while waiting on you the share rises with each tick, and it falls once the question is answered', () => {
  const row = rowOf('WAIT-1');
  assert.equal(totalsIn(row).textContent, '1h 40m total · 50m waiting on you (50%)');
  clock += 100 * MIN;
  tick();
  assert.equal(totalsIn(row).textContent, '3h 20m total · 2h 30m waiting on you (75%)');
  const answered = { ...waitingTimeline, steps: [step('planning', -100, part(-100, 'working'), part(-50, 'waiting'), part(50, 'idle'))] };
  frame(everyStory.map(story => story === waiting ? { ...story, timeline: answered } : story));
  tick();
  const after = totalsIn(rowOf('WAIT-1')).textContent;
  assert.equal(after, '3h 20m total · 1h 40m waiting on you (50%)');
  clock += 100 * MIN;
  tick();
  assert.equal(totalsIn(rowOf('WAIT-1')).textContent, '5h 0m total · 1h 40m waiting on you (33%)');
  clock -= 200 * MIN;
  frame(everyStory);
  tick();
});

test('a tick leaves a finished story\'s bar as it was', async () => {
  await show('archive');
  const row = rowOf('DONE-1');
  assert.equal(totalsIn(row).textContent, doneTotals);
  clock += 24 * 60 * MIN;
  tick();
  assert.equal(totalsIn(rowOf('DONE-1')).textContent, doneTotals);
  clock -= 24 * 60 * MIN;
  tick();
});

test('an Archive row shows the bar to the merge, its totals line and the legend above the rows', async () => {
  await show('archive');
  const row = rowOf('DONE-1');
  const group = barIn(row);
  assert.deepEqual(segmentsIn(group).map(segment => segment.attributes['data-role']), ['planner', 'watcher']);
  assert.equal(totalsIn(row).textContent, doneTotals);
  assert.ok(label(group).includes(doneTotals));
  const head = walk(board()).find(node => node.classes().includes('archive-head'));
  const legend = walk(head).find(node => node.classes().includes('time-legend'));
  assert.ok(legend, 'a legend in the Archive head');
  for (const text of ['Agents working', 'Waiting on you', 'Idle']) assert.ok(legend.textContent.includes(text), text);
});

test('an Archive row\'s totals line keeps its merged date beside the bar', async () => {
  await show('archive');
  const row = rowOf('DONE-1');
  assert.ok(walk(row).some(node => node.tag === 'time' && /Merged /.test(node.attributes.title ?? '')), 'the merged date stays');
});

test('the detail window shows "Where the time went" after the brief, with the bar, the totals line and the legend', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const body = detail();
  const headings = walk(body).filter(node => node.tag === 'h3').map(node => node.textContent);
  assert.ok(headings.includes('Where the time went'), headings.join(', '));
  const section = walk(body).find(node => node.tag === 'section' && node.querySelector('h3')?.textContent === 'Where the time went');
  assert.ok(section);
  const group = barIn(section);
  assert.equal(segmentsIn(group).length, 3);
  assert.equal(totalsIn(section).textContent, runningTotals);
  assert.ok(label(group).includes(runningTotals));
  assert.ok(walk(section).some(node => node.classes().includes('time-legend') && node.textContent.includes('Waiting on you')));
  const order = walk(body).filter(node => node.tag === 'p' && node.textContent === 'Show where the time went.' || node === section);
  assert.equal(order[0].tag, 'p');
  assert.equal(order[1], section);
});

test('the window holds one collapsed log: the stage\'s in a stage, every event in the whole story', async () => {
  await click(rowOf('RUN-1'));
  const logs = () => walk(detail()).filter(node => node.tag === 'details' && node.classes().includes('stage-log'));
  assert.deepEqual(logs().map(node => node.querySelector('summary').textContent), ['Stage log · 1 event']);
  assert.ok(!logs()[0].hasAttribute('open'));
  await click(railRow('Whole story'));
  assert.deepEqual(logs().map(node => node.querySelector('summary').textContent), ['All events · 1 event']);
  assert.ok(!logs()[0].hasAttribute('open'));
});

test('a closed story\'s detail window shows the bar and totals to the merge', async () => {
  await show('archive');
  await click(rowOf('DONE-1'));
  await settle();
  const section = walk(detail()).find(node => node.tag === 'section' && node.querySelector('h3')?.textContent === 'Where the time went');
  assert.ok(section);
  assert.equal(totalsIn(section).textContent, doneTotals);
});

test('a story with no timeline has no "Where the time went" section', async () => {
  await show('track');
  await click(rowOf('BARE-1'));
  assert.ok(!walk(detail()).some(node => node.tag === 'h3' && node.textContent === 'Where the time went'));
});

test('a frame with a changed timeline redraws only the bar of an open detail window', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const body = detail();
  const heading = walk(body).find(node => node.tag === 'h2');
  const events = walk(body).find(node => node.tag === 'ol' && node.classes().includes('timeline'));
  const section = () => walk(body).find(node => node.tag === 'section' && node.querySelector('h3')?.textContent === 'Where the time went');
  const before = barIn(section());
  assert.equal(segmentsIn(before).length, 3);
  const longer = { ...runningTimeline, steps: [...runningTimeline.steps, step('gates', -1, part(-1, 'waiting'))] };
  frame(everyStory.map(story => story === running ? { ...story, timeline: longer } : story));
  const after = barIn(section());
  assert.equal(segmentsIn(after).length, 4);
  assert.notEqual(after, before);
  assert.equal(walk(body).find(node => node.tag === 'h2'), heading, 'the rest of the window is not redrawn');
  assert.equal(walk(body).find(node => node.tag === 'ol' && node.classes().includes('timeline')), events, 'the events are not redrawn');
  frame(everyStory);
});

test('a tick grows the bar and totals of an open detail window', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const section = () => walk(detail()).find(node => node.tag === 'section' && node.querySelector('h3')?.textContent === 'Where the time went');
  const group = barIn(section());
  clock += 10 * MIN;
  tick();
  assert.equal(barIn(section()), group);
  assert.equal(totalsIn(section()).textContent, '6h 39m total · 2h 40m waiting on you (40%)');
  clock -= 10 * MIN;
  tick();
});

test('keyboard focus in the detail bar survives a redraw of the detail bar', async () => {
  await click(rowOf('RUN-1'));
  const section = () => walk(detail()).find(node => node.tag === 'section' && node.querySelector('h3')?.textContent === 'Where the time went');
  const second = segmentsIn(barIn(section()))[1];
  focus(second);
  const longer = { ...runningTimeline, steps: [...runningTimeline.steps, step('gates', -1, part(-1, 'idle'))] };
  frame(everyStory.map(story => story === running ? { ...story, timeline: longer } : story));
  const segments = segmentsIn(barIn(section()));
  assert.equal(segments.length, 4);
  assert.equal(document.activeElement, segments[1]);
  frame(everyStory);
});

test('the page code is served and Track rows no longer style a Running label', () => {
  const css = readFileSync(new URL('./ui/app.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.track time\.elapsed/);
  assert.doesNotMatch(css, /content:\s*'Running /);
});

const ownText = node => node.children.filter(child => typeof child === 'string').join('');
const bareAttributes = node => Object.keys(node.attributes);
const redraw = list => frame(list.map(story => story === running ? { ...story, updatedAt: at(0) } : story));
const strictly = run => {
  const closest = Node.prototype.closest;
  const all = Node.prototype.querySelectorAll;
  const refuse = selector => { if (!String(selector).trim()) throw new SyntaxError('"' + selector + '" is not a valid selector'); };
  Node.prototype.closest = function (selector) { refuse(selector); return closest.call(this, selector); };
  Node.prototype.querySelectorAll = function (selector) { refuse(selector); return all.call(this, selector); };
  try { return run(); } finally { Node.prototype.closest = closest; Node.prototype.querySelectorAll = all; }
};
const sectionIn = body => walk(body).find(node => node.tag === 'section' && node.querySelector('h3')?.textContent === 'Where the time went');

test('a bar is the group of elements the page styles, in a block with its totals line', async () => {
  await show('track');
  const row = rowOf('RUN-1');
  const group = barIn(row);
  assert.equal(group.tag, 'div');
  assert.equal(group.className, 'time-bar');
  assert.equal(group.attributes['data-story'], 'RUN-1');
  assert.equal(group.attributes['data-live'], '');
  const block = group.parent;
  assert.equal(block.tag, 'div');
  assert.equal(block.className, 'time-block');
  assert.deepEqual(block.children, [group, totalsIn(row)]);
  assert.equal(totalsIn(row).tag, 'span');
  assert.equal(totalsIn(row).className, 'time-totals');
  const segments = segmentsIn(group);
  for (const segment of segments) {
    assert.equal(segment.tag, 'div');
    assert.equal(segment.className, 'tl-seg');
    assert.equal(segment.parent, group);
  }
  const parts = segments.map(segment => segment.children);
  assert.deepEqual(parts.map(list => list.map(part => part.attributes['data-kind'])), [['working'], ['working', 'waiting'], ['working']]);
  for (const part of parts.flat()) {
    assert.equal(part.tag, 'span');
    assert.equal(part.className, 'tl-part');
    assert.deepEqual(bareAttributes(part), ['data-kind']);
  }
});

test('a finished story\'s bar is not marked live, and a running one is', async () => {
  await show('archive');
  assert.ok(!('data-live' in barIn(rowOf('DONE-1')).attributes));
  await show('track');
  assert.ok('data-live' in barIn(rowOf('WAIT-1')).attributes);
});

test('each part is as wide as its length, as each segment is as wide as its step', async () => {
  await show('track');
  const segments = segmentsIn(barIn(rowOf('RUN-1')));
  assert.deepEqual(segments.map(flexOf), [40 * MIN, 180 * MIN, 169 * MIN]);
  assert.deepEqual(segments.map(segment => segment.children.map(part => part.style.cssText)), [
    ['flex-grow:' + 40 * MIN], ['flex-grow:' + 20 * MIN, 'flex-grow:' + 160 * MIN], ['flex-grow:' + 169 * MIN],
  ]);
});

test('the legend is a list of the three kinds, each with a swatch hidden from assistive technology', async () => {
  await show('track');
  const legend = walk(board()).find(node => node.classes().includes('time-legend'));
  assert.equal(legend.tag, 'ul');
  assert.equal(legend.attributes['aria-label'], 'Kinds of time');
  assert.deepEqual(legend.children.map(item => item.tag), ['li', 'li', 'li']);
  assert.deepEqual(legend.children.map(item => bareAttributes(item)), [[], [], []]);
  assert.deepEqual(legend.children.map(item => ownText(item)), ['Agents working', 'Waiting on you', 'Idle']);
  legend.children.forEach((item, index) => {
    const [swatch] = item.children;
    assert.equal(swatch.tag, 'span');
    assert.equal(swatch.className, 'tl-swatch');
    assert.equal(swatch.attributes['aria-hidden'], 'true');
    assert.equal(swatch.attributes['data-kind'], ['working', 'waiting', 'idle'][index]);
  });
});

test('the Track head names the story column, the lanes and the three kinds', async () => {
  await show('track');
  const head = walk(board()).find(node => node.classes().includes('track-head'));
  assert.equal(head.tag, 'div');
  assert.deepEqual(head.children.map(child => child.tag), ['span', 'ol', 'ul']);
  const [story, lanes, legend] = head.children;
  assert.equal(story.textContent, 'Story');
  assert.deepEqual(bareAttributes(story), []);
  assert.equal(lanes.className, 'steps legend');
  const names = meta.columns.filter(column => !column.phases.includes('closed')).map(column => column.name);
  assert.ok(names.length > 1);
  assert.deepEqual(lanes.children.map(item => item.tag), names.map(() => 'li'));
  assert.deepEqual(lanes.children.map(item => item.textContent), names);
  assert.deepEqual(lanes.children.map(item => bareAttributes(item)), names.map(() => []));
  assert.ok(legend.classes().includes('time-legend'));
});

test('a Track row\'s id sits in the header of its info block', async () => {
  await show('track');
  const id = rowOf('RUN-1').querySelector('.id');
  assert.equal(id.tag, 'span');
  assert.equal(id.parent.tag, 'header');
  assert.equal(id.parent.parent.className, 'track-info');
});

test('the Archive head counts the shipped stories in the singular and the plural, then shows the legend and Clear all', async () => {
  const second = { ...done, id: 'DONE-2', title: 'Second shipped story', events: [{ seq: 10, at: at(-200), type: 'merged', phase: 'retro', detail: 'Merged.' }] };
  await show('archive');
  const head = () => walk(board()).find(node => node.classes().includes('archive-head'));
  assert.equal(head().tag, 'div');
  assert.deepEqual(head().children.map(child => child.tag), ['span', 'ul', 'button']);
  assert.equal(head().children[0].textContent, '1 shipped story');
  assert.deepEqual(bareAttributes(head().children[0]), []);
  assert.ok(head().children[1].classes().includes('time-legend'));
  assert.equal(head().children[2].textContent, 'Clear all (1)');
  frame([...everyStory, second]);
  assert.equal(head().children[0].textContent, '2 shipped stories');
  assert.equal(head().children[2].textContent, 'Clear all (2)');
  frame(everyStory);
  assert.equal(head().children[0].textContent, '1 shipped story');
  await show('track');
});

test('only the keys the bar moves with are prevented', async () => {
  await show('track');
  const [first] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(first);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.equal(dispatch(first, 'keydown', { key }).defaultPrevented, true, key);
  for (const key of ['Enter', 'Tab', ' ', 'a', 'ArrowUp', 'ArrowDown', 'PageDown']) assert.ok(!dispatch(first, 'keydown', { key }).defaultPrevented, key);
  document.activeElement = null;
});

test('a redraw puts focus back on the same story\'s bar, when another bar comes first', async () => {
  await show('track');
  const [first] = segmentsIn(barIn(rowOf('WAIT-1')));
  focus(first);
  redraw(everyStory);
  const bars = walk(board()).filter(node => node.classes().includes('time-bar'));
  assert.ok(bars.length > 1);
  assert.notEqual(bars[0].attributes['data-story'], 'WAIT-1', 'another bar comes first');
  assert.equal(document.activeElement.closest('.time-bar').attributes['data-story'], 'WAIT-1');
  frame(everyStory);
  document.activeElement = null;
});

test('a redraw restores focus to the segment and makes it the bar\'s one Tab stop', async () => {
  await show('track');
  const [, , third] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(third);
  const calls = [];
  const real = Node.prototype.focus;
  Node.prototype.focus = function (options) { calls.push(options); return real.call(this, options); };
  try { redraw(everyStory); } finally { Node.prototype.focus = real; }
  const segments = segmentsIn(barIn(rowOf('RUN-1')));
  assert.equal(document.activeElement, segments[2]);
  assert.deepEqual(segments.map(segment => segment.attributes.tabindex), ['-1', '-1', '0']);
  assert.deepEqual(calls, [{ preventScroll: true }]);
  frame(everyStory);
  document.activeElement = null;
});

test('a redraw only looks for focus with real selectors, and leaves focus outside any bar alone', async () => {
  await show('track');
  const [, , third] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(third);
  strictly(() => redraw(everyStory));
  assert.equal(document.activeElement, segmentsIn(barIn(rowOf('RUN-1')))[2]);
  const outside = new Node('button');
  const asked = [];
  outside.closest = selector => { asked.push(selector); return null; };
  document.activeElement = outside;
  strictly(() => frame(everyStory));
  assert.ok(asked.includes('.tl-seg'), 'the focused element is asked for its segment');
  assert.equal(document.activeElement, outside);
  document.activeElement = null;
  strictly(() => frame(everyStory));
});

test('a redraw while focus is on a bar that is gone does not fail', async () => {
  await show('track');
  const [first] = segmentsIn(barIn(rowOf('RUN-1')));
  focus(first);
  await assert.doesNotReject(async () => frame(everyStory.map(story => story === running ? { ...story, timeline: null } : story)));
  assert.equal(groupIn(rowOf('RUN-1')), undefined);
  frame(everyStory);
  document.activeElement = null;
});

test('a redraw while focus is in a bar of a story that left the board does not fail', async () => {
  await show('track');
  const [first] = segmentsIn(barIn(rowOf('WAIT-1')));
  focus(first);
  await assert.doesNotReject(async () => frame(everyStory.filter(story => story !== waiting)));
  assert.equal(rowOf('WAIT-1'), undefined);
  frame(everyStory);
  document.activeElement = null;
});

test('the detail bar is redrawn for the open story, not the first story in the frame', async () => {
  await show('track');
  await click(rowOf('WAIT-1'));
  const body = detail();
  const before = barIn(sectionIn(body));
  assert.equal(before.attributes['data-story'], 'WAIT-1');
  const longerRunning = { ...runningTimeline, steps: [...runningTimeline.steps, step('gates', -1, part(-1, 'idle'))] };
  frame(everyStory.map(story => story === running ? { ...story, timeline: longerRunning } : story));
  assert.equal(barIn(sectionIn(body)), before, 'a change to another story leaves the open bar alone');
  const longerWaiting = { ...waitingTimeline, steps: [...waitingTimeline.steps, step('gates', -1, part(-1, 'idle'))] };
  frame(everyStory.map(story => story === waiting ? { ...story, timeline: longerWaiting } : story));
  const after = barIn(sectionIn(body));
  assert.notEqual(after, before);
  assert.equal(after.attributes['data-story'], 'WAIT-1');
  assert.equal(segmentsIn(after).length, 2);
  frame(everyStory);
});

test('an unchanged timeline does not redraw the detail bar, from the first frame after opening', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const before = barIn(sectionIn(detail()));
  frame(everyStory);
  frame(everyStory.map(story => story === running ? { ...story, updatedAt: at(0) } : story));
  assert.equal(barIn(sectionIn(detail())), before);
  frame(everyStory);
});

test('a closed detail window is not redrawn when the timeline changes', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const before = barIn(sectionIn(detail()));
  ids.get('detail').open = false;
  try {
    const longer = { ...runningTimeline, steps: [...runningTimeline.steps, step('gates', -1, part(-1, 'idle'))] };
    frame(everyStory.map(story => story === running ? { ...story, timeline: longer } : story));
    assert.equal(barIn(sectionIn(detail())), before);
  } finally {
    ids.get('detail').open = true;
  }
  frame(everyStory);
});

test('a frame without the open story, or without its timeline, leaves the detail window as it was', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const before = barIn(sectionIn(detail()));
  await assert.doesNotReject(async () => frame(everyStory.filter(story => story !== running)));
  assert.equal(barIn(sectionIn(detail())), before);
  await assert.doesNotReject(async () => frame(everyStory.map(story => story === running ? { ...story, timeline: null } : story)));
  assert.equal(barIn(sectionIn(detail())), before);
  frame(everyStory);
});

test('a timeline that arrives after the window opened without one does not fail', async () => {
  await show('track');
  await click(rowOf('BARE-1'));
  assert.equal(sectionIn(detail()), undefined);
  const arrived = { start: at(-10), end: null, steps: [step('planning', -10, part(-10, 'working'))] };
  await assert.doesNotReject(async () => frame(everyStory.map(story => story === bare ? { ...story, timeline: arrived } : story)));
  assert.equal(sectionIn(detail()), undefined);
  frame(everyStory);
});

test('the detail window lists the events of a story and none for a story with none', async () => {
  await show('track');
  const whole = async id => { await click(rowOf(id)); await click(railRow('Whole story')); };
  await whole('RUN-1');
  const list = () => walk(detail()).find(node => node.tag === 'ol' && node.classes().includes('timeline'));
  assert.equal(list().parent.tag, 'details');
  assert.equal(list().children.length, 1);
  assert.ok(list().children[0].textContent.includes('activity'));
  assert.ok(list().children[0].textContent.includes('Writing code.'));
  const [item] = list().children;
  assert.equal(item.tag, 'li');
  assert.deepEqual(item.children.map(child => typeof child === 'string' ? child : child.tag), ['time', ' ', 'b', ' ', 'Writing code.']);
  assert.equal(item.children[0].textContent, new Date(at(-1)).toLocaleString());
  assert.equal(item.children[2].textContent, 'activity');
  frame(everyStory.map(story => story === running ? { ...story, events: [{ seq: 5, at: at(-1), type: 'activity', phase: 'building' }] } : story));
  await whole('RUN-1');
  assert.deepEqual(list().children[0].children.map(child => typeof child === 'string' ? child : child.tag), ['time', ' ', 'b', ' ', '']);
  assert.equal(list().children[0].textContent.endsWith('activity '), true);
  const empty = { ...base, id: 'NOEV-1', title: 'No events story', brief: 'None.', phase: 'planning', createdAt: at(-5), timeline: null };
  frame([...everyStory, empty]);
  await whole('NOEV-1');
  assert.equal(list(), undefined);
  frame(everyStory);
});

test('a closed story\'s detail window lists the history it fetched, not its latest events', async () => {
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async url => {
    asked.push(String(url));
    return String(url).startsWith('/api/history') ? reply([{ seq: 1, at: at(-600), type: 'create', detail: 'Started.' }, { seq: 2, at: at(-300), type: 'merged', detail: 'Merged.' }, { seq: 3, at: at(-299), type: 'activity', detail: 'After.' }]) : realFetch(url);
  };
  try {
    await show('archive');
    await click(rowOf('DONE-1'));
    await settle();
    const list = walk(detail()).find(node => node.tag === 'ol' && node.classes().includes('timeline'));
    assert.deepEqual(asked, ['/api/history?story=DONE-1']);
    assert.deepEqual(list.children.map(item => item.textContent.trim().split(/\s+/).slice(-2).join(' ')), ['create Started.', 'merged Merged.', 'activity After.']);
  } finally {
    globalThis.fetch = realFetch;
  }
  await show('track');
});

test('a closed story whose history went through the comparison choice still opens, with that step labelled Before-and-after decision', async () => {
  const legacy = { ...base, id: 'OLD-1', title: 'Shipped before the choice moved', brief: 'Old.', phase: 'closed', createdAt: at(-600), updatedAt: at(-1), pr: 'https://github.com/acme/one/pull/8',
    timeline: { start: at(-600), end: at(-300), steps: [step('review', -600, part(-600, 'working')), step('comparison-choice', -500, part(-500, 'idle')), step('comparison', -400, part(-400, 'working')), step('ci', -300, part(-300, 'idle'))] }, events: [] };
  await frame([...everyStory, legacy]);
  await show('archive');
  try {
    const row = rowOf('OLD-1');
    assert.ok(row, 'the Track row of the closed story');
    const labels = segmentsIn(barIn(row)).map(label);
    assert.ok(labels.some(text => text.startsWith('Before-and-after decision ')), JSON.stringify(labels));
    assert.ok(labels.some(text => text.startsWith('Capture before and after ')), JSON.stringify(labels));
  } finally {
    await frame(everyStory);
    await show('track');
  }
});

const rail = () => walk(detail()).find(node => node.tag === 'nav' && node.classes().includes('stage-rail'));
const railRow = label => rail().children.find(node => node.querySelector('.stage-name').textContent === label);
const pane = () => walk(detail()).find(node => node.classes().includes('stage-pane'));
const stageList = () => walk(pane()).find(node => node.tag === 'ol' && node.classes().includes('stage-events'));
const scoutHistory = [
  { seq: 4, at: at(-340), type: 'question', phase: 'planning', detail: 'Which stories?' },
  { seq: 3, at: at(-349), type: 'handoff', phase: 'planning', detail: 'Scout notes.' },
  { seq: 2, at: at(-360), type: 'activity', phase: 'scout', detail: 'Reading.' },
  { seq: 1, at: at(-389), type: 'create', phase: 'scout', detail: 'Created.' },
];
const withHistory = async (history, run) => {
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async url => { asked.push(String(url)); return String(url).startsWith('/api/history') ? reply(history) : realFetch(url); };
  try { await run(asked); } finally { globalThis.fetch = realFetch; }
};

test('the story window has a rail with the whole story and the stages every story goes through, in order', async () => {
  await show('track');
  await click(rowOf('RUN-1'));
  const names = rail().children.map(node => node.querySelector('.stage-name').textContent);
  assert.deepEqual(names, ['Whole story', 'Scouting', 'Plan', 'Writing tests', 'Implementation', 'Gates', 'Review', 'Pull request', 'Retro']);
  assert.ok(rail().children.every(node => node.tag === 'button' && node.getAttribute('type') === 'button'));
});

test('the story window shows no scout stage for a story that never entered scout', async () => {
  await click(rowOf('WAIT-1'));
  const names = rail().children.map(node => node.querySelector('.stage-name').textContent);
  assert.deepEqual(names, ['Whole story', 'Plan', 'Writing tests', 'Implementation', 'Gates', 'Review', 'Pull request', 'Retro']);
});

test('the rail marks stages done, current or not started, with the time each took', async () => {
  await click(rowOf('RUN-1'));
  assert.ok(railRow('Scouting').classes().includes('done'));
  assert.ok(railRow('Plan').classes().includes('done'));
  assert.ok(railRow('Implementation').classes().includes('current'));
  assert.ok(railRow('Review').classes().includes('todo'));
  assert.equal(railRow('Scouting').querySelector('.stage-time').textContent, '40m');
  assert.equal(railRow('Plan').querySelector('.stage-time').textContent, '3h 0m');
  assert.equal(railRow('Review').querySelector('.stage-time'), null);
  assert.equal(railRow('Scouting').getAttribute('aria-label'), 'Scouting, done, 40m');
  assert.equal(railRow('Review').getAttribute('aria-label'), 'Review, not started');
  assert.equal(railRow('Whole story').getAttribute('aria-label'), 'Whole story');
});

test('an open story opens on its current stage, with that stage\'s state and time', async () => {
  await click(rowOf('WAIT-1'));
  await click(rowOf('RUN-1'));
  assert.equal(railRow('Implementation').getAttribute('aria-current'), 'true');
  assert.equal(rail().children.filter(node => node.hasAttribute('aria-current')).length, 1);
  const head = pane().querySelector('.stage-head');
  assert.equal(head.querySelector('strong').textContent, 'Implementation');
  assert.equal(head.querySelector('.stage-state').textContent, 'Iron Man working');
  assert.equal(head.querySelector('.stage-spent').textContent, '2h 49m: agents working 2h 49m');
  assert.equal(stageList().children.length, 1);
  assert.ok(stageList().textContent.includes('Writing code.'));
});

test('a new lane starts a new group in the rail', async () => {
  await click(rowOf('RUN-1'));
  const starts = rail().children.filter(node => node.classes().includes('lane-start')).map(node => node.querySelector('.stage-name').textContent);
  assert.deepEqual(starts, ['Scouting', 'Writing tests', 'Implementation', 'Review', 'Pull request', 'Retro']);
});

test('picking a stage loads the full history and shows only that stage\'s events', async () => {
  await withHistory(scoutHistory, async asked => {
    await click(rowOf('WAIT-1'));
    await click(rowOf('RUN-1'));
    await click(railRow('Scouting'));
    const histories = () => asked.filter(url => url.startsWith('/api/history'));
    assert.deepEqual(histories(), ['/api/history?story=WAIT-1', '/api/history?story=RUN-1']);
    assert.equal(railRow('Scouting').getAttribute('aria-current'), 'true');
    assert.equal(document.activeElement, railRow('Scouting'));
    assert.equal(pane().querySelector('.stage-state').textContent, 'Done');
    assert.deepEqual(stageList().children.map(item => item.children[2].textContent), ['handoff', 'activity', 'create']);
    await click(railRow('Plan'));
    assert.deepEqual(histories(), ['/api/history?story=WAIT-1', '/api/history?story=RUN-1']);
    assert.deepEqual(stageList().children.map(item => item.children[2].textContent), ['question']);
    await click(railRow('Review'));
    assert.equal(pane().querySelector('.stage-state').textContent, 'Not started');
    assert.equal(stageList(), undefined);
  });
});

test('a stage still opens when the history cannot be loaded', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => { if (String(url).startsWith('/api/history')) throw new Error('offline'); return realFetch(url); };
  try {
    await click(rowOf('WAIT-1'));
    await click(rowOf('RUN-1'));
    await click(railRow('Scouting'));
    assert.equal(railRow('Scouting').getAttribute('aria-current'), 'true');
    assert.equal(stageList(), undefined);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a stage the story entered twice says so', async () => {
  const twice = { ...running, id: 'TWICE-1', timeline: { start: at(-100), end: null, steps: [step('building', -100, part(-100, 'working')), step('review', -60, part(-60, 'working')), step('building', -30, part(-30, 'working'))] } };
  await frame([...everyStory, twice]);
  try {
    await click(rowOf('TWICE-1'));
    assert.equal(railRow('Implementation').querySelector('.stage-time').textContent, '1h 10m · ×2');
    assert.equal(railRow('Review').querySelector('.stage-time').textContent, '30m');
  } finally {
    await frame(everyStory);
  }
});

test('a closed story opens on the whole story, with its plan and files', async () => {
  const shipped = { ...done, id: 'DONE-9', plan: 'Ship it.', files: [{ path: 'a.mjs', change: 'added' }] };
  await frame([...everyStory, shipped]);
  try {
    await show('archive');
    await click(rowOf('DONE-9'));
    await settle();
    assert.equal(railRow('Whole story').getAttribute('aria-current'), 'true');
    assert.deepEqual(walk(pane()).filter(node => node.tag === 'h3').map(node => node.textContent), ['Files']);
    assert.equal(walk(pane()).find(node => node.classes().includes('story-plan')).querySelector('summary').textContent, 'Approved plan');
    assert.equal(pane().querySelector('.stage-head'), null);
    assert.ok(railRow('Pull request').classes().includes('done'));
    assert.ok(!rail().children.some(node => node.classes().includes('current')));
  } finally {
    await frame(everyStory);
    await show('track');
  }
});

test('files show under Implementation and the plan under the planning stages, not elsewhere', async () => {
  const story = { ...running, id: 'ART-1', plan: 'The plan.', files: [{ path: 'a.mjs', change: 'added' }] };
  await frame([...everyStory, story]);
  try {
    await click(rowOf('ART-1'));
    await settle();
    assert.deepEqual(walk(pane()).filter(node => node.tag === 'h3').map(node => node.textContent), ['Files changed', 'Files']);
    await click(railRow('Plan'));
    assert.deepEqual(walk(pane()).filter(node => node.tag === 'h3').map(node => node.textContent), ['Approved plan']);
    await click(railRow('Review'));
    assert.deepEqual(walk(pane()).filter(node => node.tag === 'h3').map(node => node.textContent), []);
  } finally {
    await frame(everyStory);
  }
});

test('a blocked story shows the blocker in its stage and opens the session details', async () => {
  const stuck = { ...running, id: 'STUCK-1', worker: undefined, blocked: 'No sign-in on this machine.' };
  await frame([...everyStory, stuck]);
  try {
    await click(rowOf('STUCK-1'));
    assert.equal(pane().querySelector('.stage-state').textContent, 'Blocked');
    assert.equal(pane().querySelector('.stage-alert').textContent, 'No sign-in on this machine.');
    const session = walk(detail()).find(node => node.tag === 'details' && node.classes().includes('session'));
    assert.ok(session.hasAttribute('open'));
    assert.equal(session.querySelector('summary').textContent, 'Session, repository and pull request');
    await click(railRow('Scouting'));
    assert.equal(pane().querySelector('.stage-alert'), null);
    await click(rowOf('RUN-1'));
    assert.ok(!walk(detail()).find(node => node.tag === 'details' && node.classes().includes('session')).hasAttribute('open'));
    assert.equal(pane().querySelector('.stage-alert'), null);
  } finally {
    await frame(everyStory);
  }
});

test('an in-app story without turn records has no measured worker time', async () => {
  await show('track');
  const metrics = { completedMs: 0, completed: 0, started: 0, failures: 0, rework: 0, reported: null, estimate: null };
  frame(everyStory.map(story => story === running ? { ...story, timeline: { ...story.timeline, metrics } } : story));
  await click(rowOf('RUN-1'));
  assert.match(sectionIn(detail()).textContent, /Worker time not measured/);
  assert.doesNotMatch(sectionIn(detail()).textContent, /0\/0 turns/);
  frame(everyStory);
});
