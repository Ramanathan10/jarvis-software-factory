import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lanes, phases, roles } from '../mission-console/roles.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');

const loose = new Proxy(function () {}, {
  get: (target, key) => key === Symbol.iterator ? [][Symbol.iterator].bind([]) : key === Symbol.toPrimitive ? () => '' : loose,
  apply: () => loose,
  set: () => true,
});

class Node {
  constructor(tag) {
    Object.assign(this, { tag: String(tag).toLowerCase(), attributes: {}, children: [], className: '', style: {}, listeners: {} });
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
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes.flat(); }
  get dataset() { return Object.fromEntries(Object.entries(this.attributes).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5), value])); }
  matches(selector) { const [, tag, name] = selector.match(/^([a-z0-9]*)(?:\.([\w-]+))?$/) ?? []; return (!tag || this.tag === tag) && (!name || this.classes().includes(name)); }
  querySelectorAll(selector) { return this.children.filter(child => child instanceof Object).flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  get textContent() { return this.children.map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : child.textContent).join(''); }
  set textContent(value) { this.children = [String(value)]; }
}

const ids = new Map();
const intervals = [];
const sources = [];
const viewButtons = ['lanes', 'agents', 'track', 'archive'].map(name => { const button = new Node('button'); button.setAttribute('data-view', name); return button; });
const meta = { roles, phases, columns: lanes(phases, 2) };
const stored = [];
const windowFocuses = [];
Object.assign(globalThis, {
  document: {
    body: new Node('body'),
    createElement: tag => new Node(tag),
    createElementNS: (space, tag) => new Node(tag),
    getElementById: id => ids.get(id) ?? ids.set(id, new Node('div')).get(id),
    querySelectorAll: selector => selector === '.views button' ? viewButtons : [],
    querySelector: () => null,
    addEventListener() {},
  },
  localStorage: { getItem: key => key === 'aisdlc-view' ? 'lanes' : null, setItem(key, value) { stored.push([key, value]); }, removeItem() {} },
  focus() { windowFocuses.push(true); },
  fetch: async () => ({ ok: true, json: async () => meta }),
  EventSource: class { constructor() { this.listeners = {}; sources.push(this); } addEventListener(type, listener) { this.listeners[type] = listener; } close() {} },
  setInterval: callback => { intervals.push(callback); return 0; },
  window: globalThis,
  CSS: { escape: String },
});
await import('./ui/app.js');

const now = () => new Date().toISOString();
const base = { title: 'A story', branch: 'story/x', worktree: 'C:/w/x', harness: 'Claude Code', questions: [], artifacts: [], files: [], createdAt: now(), updatedAt: now() };
const turn = { pid: 1, log: 'x.log', at: now() };
const fixtures = {
  busy: { ...base, id: 'BUSY-1', repo: 'acme/one', phase: 'testing', worker: { id: 'w1', role: 'tester', session: 's1', turn } },
  idle: { ...base, id: 'IDLE-1', repo: 'acme/two', phase: 'testing', worker: { id: 'w2', role: 'tester', session: 's2', lastTurn: { outcome: 'ended', at: now(), code: 0 } } },
  publisher: { ...base, id: 'PUBL-1', repo: 'acme/one', phase: 'publishing', worker: { id: 'w5', role: 'watcher', session: 's5', lastTurn: { outcome: 'ended', at: now(), code: 0 } } },
  waiting: { ...base, id: 'WAIT-1', repo: 'acme/one', phase: 'approval', events: [{ seq: 1, at: now(), type: 'plan', detail: 'Plan ready.' }] },
  blocked: { ...base, id: 'BLOCK-1', repo: 'acme/two', phase: 'building', blocked: true, worker: { id: 'w3', role: 'implementer', session: 's3', turn }, events: [{ seq: 2, at: now(), type: 'blocked', detail: 'Stuck.' }] },
};
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const observation = review => ({ head: 'c'.repeat(40), status: 'passed', failedCount: 0, failures: [], at: now(),
  review: { approvals: [], changesRequested: [], unresolved: 0, earlier: 0, items: [], keys: [], more: false, ...review } });
const reviewed = {
  review: { ...base, id: 'REVIEW-1', phase: 'ci', pr: 'https://github.com/acme/widgets/pull/7',
    prObservation: observation({ changesRequested: ['reviewer-b'], unresolved: 3, earlier: 2, lastActivityAt: ago(26 * 60 + 1) }) },
  quiet: { ...base, id: 'QUIET-1', phase: 'merge', pr: 'https://github.com/acme/widgets/pull/8', readyHead: 'c'.repeat(40),
    prObservation: observation({ approvals: ['reviewer-a'], lastActivityAt: ago(120) }) },
  answering: { ...base, id: 'PRR-9', phase: 'pr-review', pr: 'https://github.com/acme/widgets/pull/9' },
};
const shipped = { ...base, id: 'DONE-1', repo: 'acme/one', phase: 'closed' };
const retros = {
  merged: { ...base, id: 'MRG-1', phase: 'retro', pr: 'https://github.com/acme/widgets/pull/10', retro: { returnPhase: 'ci', startedAt: now(), mergedAt: now(), detail: 'The PR merged.' } },
  open: { ...base, id: 'RET-1', phase: 'retro', pr: 'https://github.com/acme/widgets/pull/11', retro: { returnPhase: 'ci', startedAt: now(), detail: 'Review lessons.' } },
};
sources.at(-1).listeners.stories({ data: JSON.stringify({ stories: [...Object.values(fixtures), shipped, ...Object.values(reviewed), ...Object.values(retros)] }) });

const walk = node => node && typeof node === 'object' ? [node, ...node.children.flatMap(walk)] : [];
const cards = new Map(walk(ids.get('board')).filter(node => node.tag === 'article' && node.classes().includes('card')).map(card => [card.children.find(child => child?.tag === 'header')?.textContent.match(/[A-Z]+-\d+/)?.[0], card]));
const card = state => {
  const found = cards.get(fixtures[state].id);
  assert.ok(found, 'the board rendered no card for the ' + state + ' story ' + fixtures[state].id);
  return found;
};
const headerOf = state => card(state).children.find(child => child?.tag === 'header');
const glyphOf = state => walk(headerOf(state)).find(node => node.classes?.().includes('avatar'));
const has = (state, name) => walk(card(state)).some(node => node.classes?.().includes(name));
const phaseLabel = phase => phases[phase][1];

test('the board renders a card for every story state the tests use', () => {
  for (const state of Object.keys(fixtures)) card(state);
});

test('a busy card shows its agent glyph in the header and the glyph moves', () => {
  const glyph = glyphOf('busy');
  assert.ok(glyph, 'the busy card has no glyph (.avatar) in its header');
  assert.ok(glyph.classes().includes('moving'), 'the busy card header glyph is built without "moving", so it stays still');
  assert.ok(walk(glyph).some(node => node.tag === 'svg'), 'the busy card header glyph is not the role badge');
});

test('a shipped story has no card on the board and the board has no Done or Archive lane', () => {
  assert.ok(!cards.has(shipped.id), 'the board still renders a card for the closed story ' + shipped.id);
  const lanes = walk(ids.get('board')).filter(node => node.tag === 'h2').map(node => node.children.find(child => typeof child === 'string'));
  assert.ok(lanes.length > 0, 'the board rendered no lanes');
  for (const name of ['Done', 'Archive']) assert.ok(!lanes.includes(name), 'the board still has a "' + name + '" lane');
});

test('the glyph stays still on idle, waiting and blocked cards', () => {
  for (const state of ['idle', 'waiting', 'blocked']) {
    const glyph = glyphOf(state);
    assert.ok(glyph, 'the ' + state + ' card has no glyph (.avatar) in its header');
    assert.ok(!glyph.classes().includes('moving'), 'the ' + state + ' card header glyph moves');
  }
});

test('the header has the story id on the left, the glyph on the right and no phase pill', () => {
  for (const state of Object.keys(fixtures)) {
    const header = headerOf(state);
    const first = header.children.find(child => child && typeof child === 'object');
    assert.ok(first?.classes().includes('id') && first.textContent === fixtures[state].id, 'the ' + state + ' card header does not open with the story id');
    const last = header.children.findLast(child => child && typeof child === 'object');
    assert.ok(walk(last).some(node => node.classes?.().includes('avatar')), 'the ' + state + ' card header does not end with the glyph');
    assert.ok(!walk(header).some(node => node.classes?.().includes('phase')), 'the ' + state + ' card header still has the phase pill');
    assert.ok(!header.textContent.includes(phaseLabel(fixtures[state].phase)), 'the ' + state + ' card header still shows the phase "' + phaseLabel(fixtures[state].phase) + '" as text');
  }
});

test('the glyph tooltip and accessible label name the agent and the phase', () => {
  const expected = roles.tester.alias + ' · ' + phaseLabel('testing');
  const nodes = walk(headerOf('busy'));
  assert.equal(nodes.find(node => node.getAttribute?.('title'))?.getAttribute('title'), expected, 'the busy card glyph tooltip should read "' + expected + '"');
  assert.equal(nodes.find(node => node.getAttribute?.('aria-label'))?.getAttribute('aria-label'), expected, 'the busy card glyph accessible label should read "' + expected + '"');
  for (const state of ['idle', 'waiting', 'blocked']) {
    const title = walk(headerOf(state)).find(node => node.getAttribute?.('title'))?.getAttribute('title') ?? '';
    assert.ok(title.endsWith(' · ' + phaseLabel(fixtures[state].phase)), 'the ' + state + ' card glyph tooltip "' + title + '" does not name the agent and the phase');
  }
});

test('cards show no repository line, even with stories in two repositories', () => {
  for (const state of Object.keys(fixtures)) {
    assert.ok(!has(state, 'repo'), 'the ' + state + ' card still has a .repo element');
    assert.ok(!card(state).textContent.includes(fixtures[state].repo), 'the ' + state + ' card still shows its repository ' + fixtures[state].repo);
  }
});

test('cards show one glyph, no agent name and no pulse dot', () => {
  for (const state of Object.keys(fixtures)) {
    const glyphs = walk(card(state)).filter(node => node.classes?.().includes('avatar'));
    assert.equal(glyphs.length, 1, 'the ' + state + ' card shows ' + glyphs.length + ' glyphs');
    assert.ok(!has(state, 'pulse'), 'the ' + state + ' card still has the pulse dot');
  }
  const body = card('busy').textContent;
  assert.ok(!body.includes(roles.tester.alias), 'the busy card still shows the agent name "' + roles.tester.alias + '" as text');
  assert.ok(!card('blocked').textContent.includes(roles.implementer.alias), 'the blocked card shows the agent name "' + roles.implementer.alias + '" as text');
});

test('the bottom row shows status words only when the story is not busy, and the time on the right', () => {
  const words = { idle: 'Idle · no tester session active', waiting: 'Waiting on you', blocked: 'Blocked' };
  for (const [state, text] of Object.entries(words)) assert.ok(card(state).textContent.includes(text), 'the ' + state + ' card does not say "' + text + '"');
  for (const text of Object.values(words)) assert.ok(!card('busy').textContent.includes(text), 'the busy card says "' + text + '"');
  assert.ok(!has('busy', 'who'), 'the busy card still renders a status-words element');
  for (const state of Object.keys(fixtures)) {
    const rows = card(state).children.filter(child => child && typeof child === 'object');
    const time = walk(card(state)).find(node => node.tag === 'time');
    assert.ok(time, 'the ' + state + ' card shows no time since the last update');
    const row = rows.find(child => walk(child).includes(time));
    assert.ok(row && rows.indexOf(row) > rows.findIndex(child => child.tag === 'h3'), 'the ' + state + ' card time is not below the title');
    assert.equal(walk(row).at(-1), time, 'the ' + state + ' card time is not at the right of its row');
  }
});

test('an unstaffed publishing card says no publisher session is active, not that it waits on a release pipeline', () => {
  const text = card('publisher').textContent;
  assert.ok(text.includes('Idle · no publisher session active'), 'the publishing card says: ' + text);
  assert.ok(!text.includes('release pipeline'), 'the publishing card still mentions a release pipeline');
});

test('app.css keeps no rule for the repository line, the phase pill or the pulse dot', () => {
  const css = read('./ui/app.css');
  for (const selector of ['.card .repo', '.card header .phase', '.pulse']) {
    assert.ok(!css.includes(selector), 'app.css still has a "' + selector + '" rule');
  }
  assert.doesNotMatch(css, /\.card[\w.]* \.owner \.avatar/, 'app.css still styles a glyph in the card owner row');
});

test('the toolbar repository filter and the story detail Repository row remain', () => {
  assert.match(read('./ui/index.html'), /id="repo-filter"/);
  const app = read('./ui/app.js');
  assert.match(app, /\$\('repo-filter'\)/);
  assert.match(app, /row\('Repository', story\.repo\)/);
});

test('reduced motion stops every animation, the card glyph included', () => {
  const block = read('./ui/app.css').match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(block, 'app.css has no prefers-reduced-motion block');
  assert.match(block, /\*, \*::before, \*::after \{[^}]*animation: none !important/);
});

const reviewCard = state => {
  const found = cards.get(reviewed[state].id);
  assert.ok(found, 'the board rendered no card for the ' + state + ' story ' + reviewed[state].id);
  return found;
};

test('a story with an open PR shows its review state, and the stall flag after 24 hours without review activity', () => {
  const text = reviewCard('review').textContent;
  for (const label of ['Changes requested · 1 reviewer', '3 unresolved threads', 'Earlier-head feedback · 2', 'No review activity for 1d 2h']) {
    assert.ok(text.includes(label), 'the card in ci does not say "' + label + '": ' + text);
  }
  const quiet = reviewCard('quiet').textContent;
  for (const label of ['Changes requested', 'unresolved', 'Earlier-head', 'No review activity']) {
    assert.ok(!quiet.includes(label), 'a clear review two hours old still says "' + label + '": ' + quiet);
  }
});

test('a story in PR review sits in the PR review lane and waits for the PR review worker', () => {
  const lane = walk(ids.get('board')).find(node => node.classes?.().includes('lane') && walk(node).includes(reviewCard('answering')));
  assert.ok(lane?.children.find(child => child?.tag === 'h2')?.textContent.startsWith('PR review'), 'the pr-review story is not in the PR review lane');
  assert.ok(reviewCard('answering').textContent.includes('Idle · waiting for the PR review worker'));
});

test('the stall flag appears on the next tick once 24 hours pass without review activity, and its age keeps counting', () => {
  const realNow = Date.now;
  try {
    const nearly = { ...base, id: 'STALL-1', phase: 'ci', pr: 'https://github.com/acme/widgets/pull/10',
      prObservation: observation({ lastActivityAt: ago(24 * 60 - 1) }) };
    sources.at(-1).listeners.stories({ data: JSON.stringify({ stories: [...Object.values(fixtures), ...Object.values(reviewed), nearly] }) });
    const card = () => walk(ids.get('board')).find(node => node.tag === 'article' && node.textContent.includes('STALL-1'));
    assert.ok(!card().textContent.includes('No review activity'), 'a PR quiet for 23h 59m is not flagged yet');
    Date.now = () => realNow() + 2 * 60000;
    assert.ok(intervals.length, 'app.js ticks on an interval');
    for (const tick of intervals) tick();
    assert.ok(card().textContent.includes('No review activity for 1d 0h'), 'the flag appears without a new frame: ' + card().textContent);
    const since = walk(card()).find(node => node.tag === 'time' && node.attributes['data-since']);
    assert.equal(since?.attributes['data-since'], nearly.prObservation.review.lastActivityAt, 'the age of the flag is a time node the tick keeps current');
  } finally {
    Date.now = realNow;
  }
});

const show = list => sources.at(-1).listeners.stories({ data: JSON.stringify({ stories: list }) });
const press = node => node.listeners.click.forEach(listener => listener({ preventDefault() {}, stopPropagation() {}, currentTarget: node }));
const useView = name => press(viewButtons.find(button => button.getAttribute('data-view') === name));
const boardCard = id => walk(ids.get('board')).find(node => node.tag === 'article' && node.classes().includes('card') && walk(node).some(child => child.classes?.().includes('id') && child.textContent === id));
const tile = role => walk(ids.get('crew')).find(node => node.tag === 'button' && node.attributes['data-role'] === role);
const tileState = role => ['busy', 'queued', 'idle', 'needs'].find(name => tile(role).classes().includes(name));
const boardIds = () => walk(ids.get('board')).filter(node => node.tag === 'article' && node.classes().includes('card')).map(node => walk(node).find(child => child.classes?.().includes('id')).textContent);
const wordsOf = id => walk(boardCard(id)).find(node => node.classes?.().includes('who'))?.textContent;
const glyph = id => walk(boardCard(id).children.find(child => child?.tag === 'header')).find(node => node.classes?.().includes('avatar'));
const jarvisTurn = { session: 'jarvis-1', handled: 1, turn: { pid: 2, log: 'jarvis.log', at: now() } };
const waitingFor = { since: ago(4), why: 'tester handed off red' };
const waitingWords = 'Waiting on Jarvis · 4m · tester handed off red';
const ownerWords = roles.coordinator.alias + ' · ' + roles.coordinator.job;
const hold = {
  checking: { ...base, id: 'JCHK-1', phase: 'building', jarvis: jarvisTurn },
  waking: { ...base, id: 'JWAK-1', phase: 'building', jarvis: { session: 'jarvis-1', handled: 1, waking: now() } },
  both: { ...base, id: 'JBTH-1', phase: 'building', jarvis: jarvisTurn, waitingOnJarvis: waitingFor },
  waiting: { ...base, id: 'JWAI-1', phase: 'review', waitingOnJarvis: waitingFor, activity: { at: now() } },
  control: { ...base, id: 'JCTL-1', phase: 'building', worker: { id: 'w9', role: 'implementer', session: 's9', turn } },
};
const jarvisBadge = id => {
  const found = glyph(id);
  assert.ok(found, id + ' has no glyph');
  assert.ok(walk(found).some(node => node.tag === 'svg'), id + ' glyph is not a badge: ' + found.textContent);
  assert.ok((found.getAttribute('title') ?? '').startsWith(roles.coordinator.alias + ' · '), id + ' glyph is not the Jarvis badge: ' + found.getAttribute('title'));
  return found;
};

test('a story with no worker and a Jarvis turn running or about to start carries the moving Jarvis badge and says Jarvis is checking', () => {
  show([hold.checking, hold.waking, hold.both]);
  for (const key of ['checking', 'waking', 'both']) {
    const id = hold[key].id;
    assert.ok(jarvisBadge(id).classes().includes('moving'), id + ' Jarvis badge is still');
    assert.equal(boardCard(id).attributes['data-role'], 'coordinator', id + ' is not attributed to Jarvis');
    assert.ok(boardCard(id).classes().includes('busy'), id + ' card is not busy');
    assert.equal(wordsOf(id), 'Jarvis is checking', id + ' card words');
    assert.ok(!boardCard(id).textContent.includes('··'), id + ' card still shows the placeholder');
  }
});

test('a story waiting on Jarvis carries the still Jarvis badge, even with activity in the last ten minutes', () => {
  show([hold.waiting]);
  const id = hold.waiting.id;
  assert.ok(!jarvisBadge(id).classes().includes('moving'), 'the waiting badge moves');
  assert.equal(boardCard(id).attributes['data-role'], 'coordinator');
  assert.ok(!boardCard(id).classes().includes('busy'), 'the waiting card is busy');
  assert.equal(wordsOf(id), waitingWords);
});

test('the crew tile of Jarvis lists a story it is checking as busy and the tile of the phase role drops it', () => {
  show([hold.checking, hold.waking]);
  assert.equal(tileState('coordinator'), 'busy');
  assert.ok(tile('coordinator').textContent.includes('JCHK-1') && tile('coordinator').textContent.includes('JWAK-1'), 'the Jarvis tile does not list both stories: ' + tile('coordinator').textContent);
  assert.ok(!tile('implementer').textContent.includes('JCHK-1') && !tile('implementer').textContent.includes('JWAK-1'), 'the implementer tile still lists them');
  assert.equal(tileState('implementer'), 'idle');
});

test('the crew tile of Jarvis lists a story waiting on it as queued and the tile of the phase role drops it', () => {
  show([hold.waiting]);
  assert.equal(tileState('coordinator'), 'queued');
  assert.ok(tile('coordinator').textContent.includes('JWAI-1'), 'the Jarvis tile does not list the waiting story');
  assert.ok(!tile('reviewer').textContent.includes('JWAI-1'), 'the reviewer tile still lists it');
  assert.equal(tileState('reviewer'), 'idle');
});

test('the Agents-working stat counts Jarvis while it is checking and not while a story only waits on it', () => {
  show([hold.checking, hold.control]);
  assert.equal(ids.get('stat-agents').textContent, '2');
  show([hold.waiting, hold.control]);
  assert.equal(ids.get('stat-agents').textContent, '1');
});

test('the Jarvis filter shows exactly the stories Jarvis holds', () => {
  show([hold.checking, hold.waking, hold.waiting, hold.control]);
  press(tile('coordinator'));
  try {
    assert.deepEqual(boardIds().sort(), ['JCHK-1', 'JWAI-1', 'JWAK-1']);
  } finally {
    press(tile('coordinator'));
  }
  assert.equal(boardIds().length, 4, 'the filter did not clear');
});

test('a lane is hot while Jarvis checks a story in it and not while a story there only waits on Jarvis', () => {
  const laneOf = id => walk(ids.get('board')).find(node => node.classes?.().includes('lane') && walk(node).includes(boardCard(id)));
  show([hold.checking]);
  assert.ok(laneOf('JCHK-1').classes().includes('hot'), 'the lane of the checked story is not hot');
  show([hold.waiting]);
  assert.ok(!laneOf('JWAI-1').classes().includes('hot'), 'the lane of the waiting story is hot');
});

test('the Agents swimlanes place a story under Jarvis, hot while checking, and keep the control under its worker', () => {
  useView('agents');
  try {
    show([hold.checking, hold.waiting, hold.control]);
    const swim = role => walk(ids.get('board')).find(node => node.classes?.().includes('swim') && node.attributes['data-role'] === role);
    const listed = role => walk(swim(role)).filter(node => node.classes?.().includes('id')).map(node => node.textContent).sort();
    assert.deepEqual(listed('coordinator'), ['JCHK-1', 'JWAI-1']);
    assert.deepEqual(listed('implementer'), ['JCTL-1']);
    assert.ok(swim('coordinator').classes().includes('hot'), 'the Jarvis swimlane is not hot');
    show([hold.waiting]);
    assert.ok(!swim('coordinator').classes().includes('hot'), 'a swimlane holding only a waiting story is hot');
  } finally {
    useView('lanes');
  }
});

test('the track view says Jarvis is checking, or what Jarvis waits for, without repeating the story id', () => {
  useView('track');
  try {
    show([hold.checking, hold.waiting]);
    const row = id => walk(ids.get('board')).find(node => node.tag === 'article' && node.classes().includes('track') && walk(node).some(child => child.classes?.().includes('id') && child.textContent === id));
    assert.ok(row('JCHK-1').textContent.includes('Jarvis is checking'), 'the track row does not say Jarvis is checking: ' + row('JCHK-1').textContent);
    assert.ok(!row('JCHK-1').textContent.includes('Jarvis is checking JCHK-1'), 'the track row repeats the story id');
    assert.equal(row('JCHK-1').attributes['data-role'], 'coordinator');
    assert.ok(row('JWAI-1').textContent.includes(waitingWords));
    assert.equal(row('JWAI-1').attributes['data-role'], 'coordinator');
  } finally {
    useView('lanes');
  }
});

const detailRows = async story => {
  const win = document.getElementById('detail');
  if (!win.querySelector('.win-title')) { const title = new Node('span'); title.className = 'win-title'; win.append(title); }
  show([story]);
  press(boardCard(story.id));
  await new Promise(resolve => setTimeout(resolve, 0));
  return Object.fromEntries(walk(ids.get('detail-body')).filter(node => node.classes?.().includes('row')).map(node => [node.children[0].textContent, node.children[1].textContent]));
};

test('the story window names Jarvis as the owner while it checks or waits, and its Jarvis row has no story id', async () => {
  const checking = await detailRows(hold.checking);
  assert.equal(checking.Owner, ownerWords);
  assert.equal(checking.Jarvis, 'Jarvis is checking');
  const waiting = await detailRows(hold.waiting);
  assert.equal(waiting.Owner, ownerWords);
  assert.equal(waiting.Jarvis, waitingWords);
});

const idleWorker = { id: 'w5', role: 'implementer', session: 's5', lastTurn: { outcome: 'ended', at: now(), code: 0 } };
const keeps = {
  idleWorker: { story: { ...base, id: 'KEEP-1', phase: 'building', worker: idleWorker, jarvis: jarvisTurn }, role: 'implementer', words: 'Jarvis is checking' },
  idleWorkerWaiting: { story: { ...base, id: 'KEEP-2', phase: 'building', worker: idleWorker, waitingOnJarvis: waitingFor }, role: 'implementer', words: waitingWords },
  question: { story: { ...base, id: 'KEEP-3', phase: 'building', questions: [{ id: 'q', prompt: 'Which way?', options: [] }], jarvis: jarvisTurn, waitingOnJarvis: waitingFor }, role: 'approver', words: 'Waiting on you' },
  blocked: { story: { ...base, id: 'KEEP-4', phase: 'building', blocked: true, jarvis: jarvisTurn, waitingOnJarvis: waitingFor }, role: 'implementer', words: 'Blocked' },
  approval: { story: { ...base, id: 'KEEP-5', phase: 'approval', jarvis: jarvisTurn, waitingOnJarvis: waitingFor }, role: 'approver', words: 'Waiting on you' },
};

test('an assigned worker, an open question, a blocker and approval keep their owner while Jarvis checks or is waited on', () => {
  show(Object.values(keeps).map(each => each.story));
  for (const [name, { story, role }] of Object.entries(keeps)) {
    assert.equal(boardCard(story.id).attributes['data-role'], role, name + ' changed owner');
    assert.ok(!(glyph(story.id).getAttribute('title') ?? '').startsWith(roles.coordinator.alias), name + ' shows the Jarvis badge');
    assert.ok(!glyph(story.id).classes().includes('moving'), name + ' glyph moves');
    assert.ok(!boardCard(story.id).classes().includes('busy'), name + ' card is busy');
  }
  assert.ok(!/KEEP-/.test(tile('coordinator').textContent), 'the Jarvis tile lists a story it does not hold: ' + tile('coordinator').textContent);
});

test('an idle assigned worker keeps the story and its placeholder glyph beside the shorter Jarvis words', () => {
  show(Object.values(keeps).map(each => each.story));
  for (const name of ['idleWorker', 'idleWorkerWaiting']) assert.equal(glyph(keeps[name].story.id).textContent, '··', name + ' glyph');
  for (const [name, { story, words }] of Object.entries(keeps)) assert.equal(wordsOf(story.id), words, name + ' words');
});

test('a running worker turn keeps the story and its moving badge while Jarvis is waited on', () => {
  show([{ ...hold.control, id: 'KEEP-7', waitingOnJarvis: waitingFor, jarvis: jarvisTurn }]);
  assert.equal(boardCard('KEEP-7').attributes['data-role'], 'implementer');
  assert.ok(glyph('KEEP-7').classes().includes('moving'));
  assert.equal(tileState('coordinator'), 'idle');
});

test('once the Jarvis turn ends and nothing waits on Jarvis, the story returns to its phase role', () => {
  show([hold.checking, hold.waiting]);
  assert.equal(boardCard('JCHK-1').attributes['data-role'], 'coordinator');
  const ended = { ...hold.checking, jarvis: { session: 'jarvis-1', handled: 1, lastTurn: { outcome: 'ended', at: now(), code: 0 } } };
  const answered = { ...hold.waiting, waitingOnJarvis: undefined };
  show([ended, answered]);
  assert.equal(boardCard('JCHK-1').attributes['data-role'], 'implementer');
  assert.equal(glyph('JCHK-1').textContent, '··');
  assert.equal(boardCard('JWAI-1').attributes['data-role'], 'reviewer');
  assert.equal(tileState('coordinator'), 'idle');
  assert.ok(tile('coordinator').textContent.includes('standing by'));
});

test('the track view marks a story with no hold as idle and a story waiting on Jarvis as not idle', () => {
  useView('track');
  try {
    show([hold.waiting, { ...base, id: 'JIDL-1', phase: 'building' }]);
    const row = id => walk(ids.get('board')).find(node => node.tag === 'article' && node.classes().includes('track') && walk(node).some(child => child.classes?.().includes('id') && child.textContent === id));
    assert.ok(row('JIDL-1').classes().includes('idle'), 'a story with no hold is not idle');
    assert.ok(!row('JWAI-1').classes().includes('idle'), 'a story waiting on Jarvis is idle');
  } finally {
    useView('lanes');
  }
});

const laneNameOf = new Map(walk(ids.get('board')).filter(node => node.classes?.().includes('lane'))
  .flatMap(lane => walk(lane).filter(node => node.tag === 'article').map(article => [article, lane.children.find(child => child?.tag === 'h2')?.children[0]])));

test('a merged story whose retro is running sits in the Retro lane labelled "Merged · finishing retro", and an open PR in retro does not', () => {
  const merged = cards.get(retros.merged.id);
  assert.ok(merged, 'the board rendered no card for the merged story in retro');
  assert.ok(merged.textContent.includes('Merged · finishing retro'), 'the merged card says: ' + merged.textContent);
  assert.equal(laneNameOf.get(merged), 'Retro');
  const open = cards.get(retros.open.id);
  assert.ok(open, 'the board rendered no card for the story in retro with its PR open');
  assert.ok(!open.textContent.includes('Merged'), 'the retro card with an open PR says: ' + open.textContent);
  assert.ok(!cards.has(shipped.id), 'a closed story has no card on the board');
});

const mergedWords = 'Merged · finishing retro';
const retroPair = [retros.merged, retros.open];
const trackRow = id => walk(ids.get('board')).find(node => node.tag === 'article' && node.classes().includes('track') && walk(node).some(child => child.classes?.().includes('id') && child.textContent === id));

test('the card glyph tooltip and accessible label say merged with the finishing retro, and an open PR in retro keeps the plain phase name', () => {
  show(retroPair);
  const glyph = id => walk(boardCard(id)).find(node => node.getAttribute?.('title'));
  assert.ok(glyph(retros.merged.id).getAttribute('title').endsWith(' · ' + mergedWords), glyph(retros.merged.id).getAttribute('title'));
  assert.ok(glyph(retros.merged.id).getAttribute('aria-label').endsWith(' · ' + mergedWords));
  assert.ok(!glyph(retros.open.id).getAttribute('title').includes('Merged'), glyph(retros.open.id).getAttribute('title'));
});

test('the track view row and its current step say merged with the finishing retro, and an open PR in retro does not', () => {
  useView('track');
  try {
    show(retroPair);
    const merged = trackRow(retros.merged.id);
    const owner = walk(merged).find(node => node.classes?.().includes('owner'));
    assert.ok(owner.textContent.startsWith(mergedWords), owner.textContent);
    const now = walk(merged).find(node => node.tag === 'li' && node.classes().includes('now'));
    assert.equal(now.textContent, mergedWords);
    const open = trackRow(retros.open.id);
    assert.ok(!open.textContent.includes('Merged'), open.textContent);
  } finally {
    useView('lanes');
  }
});

test('the story window heading and title say merged with the finishing retro, and an open PR in retro does not', async () => {
  await detailRows(retros.merged);
  const heading = walk(ids.get('detail-body')).find(node => node.tag === 'small');
  assert.equal(heading.textContent, retros.merged.id + ' · ' + mergedWords);
  assert.equal(document.getElementById('detail').querySelector('.win-title').textContent, retros.merged.id + ' · ' + mergedWords);
  await detailRows(retros.open);
  const openHeading = walk(ids.get('detail-body')).find(node => node.tag === 'small');
  assert.ok(!openHeading.textContent.includes('Merged'), openHeading.textContent);
  assert.ok(!document.getElementById('detail').querySelector('.win-title').textContent.includes('Merged'));
});

const strange = { ...base, id: 'ODD-1', repo: 'acme/one', phase: 'mystery' };

test('a story in a phase the board does not know shows the raw phase name on its card and in the story window', async () => {
  useView('agents');
  try {
    show([strange]);
    const title = walk(boardCard(strange.id)).find(node => node.getAttribute?.('title')).getAttribute('title');
    assert.ok(title.endsWith(' · mystery'), title);
    await detailRows(strange);
    const heading = walk(ids.get('detail-body')).find(node => node.tag === 'small');
    assert.equal(heading.textContent, strange.id + ' · mystery');
    assert.equal(document.getElementById('detail').querySelector('.win-title').textContent, strange.id + ' · mystery');
  } finally {
    useView('lanes');
  }
});

test('the track view shows the raw phase name for an unknown phase and the column name when the phase has no label', () => {
  useView('track');
  const testing = meta.phases.testing;
  try {
    show([strange]);
    const owner = walk(trackRow(strange.id)).find(node => node.classes?.().includes('owner'));
    assert.ok(owner.textContent.startsWith('mystery'), owner.textContent);
    const column = meta.columns.find(each => each.phases.includes('testing')).name;
    delete meta.phases.testing;
    show([{ ...strange, id: 'ODD-2', phase: 'testing' }]);
    const unlabelled = walk(trackRow('ODD-2')).find(node => node.classes?.().includes('owner'));
    assert.ok(unlabelled.textContent.startsWith(column), unlabelled.textContent);
    const now = walk(trackRow('ODD-2')).find(node => node.tag === 'li' && node.classes().includes('now'));
    assert.equal(now.textContent, column);
  } finally {
    meta.phases.testing = testing;
    useView('lanes');
  }
});

const held = {
  idle: { ...base, id: 'HELD-1', repo: 'acme/one', phase: 'retro', pr: 'https://github.com/acme/one/pull/7',
    retro: { returnPhase: 'ci', startedAt: ago(30), mergedAt: ago(5), detail: 'Merged.' },
    worker: { id: 'w9', role: 'coordinator', session: 's9', lastTurn: { outcome: 'ended', at: now(), code: 0 } } },
  asking: { ...base, id: 'HELD-2', repo: 'acme/one', phase: 'retro', pr: 'https://github.com/acme/one/pull/8',
    retro: { returnPhase: 'ci', startedAt: ago(30), mergedAt: ago(5), detail: 'Merged.' },
    questions: [{ id: 'retro-1', prompt: 'Keep the lesson?', options: ['Keep', 'Drop'], recommended: 0 }],
    worker: { id: 'w10', role: 'coordinator', session: 's10', lastTurn: { outcome: 'ended', at: now(), code: 0 } } },
  running: { ...base, id: 'HELD-3', repo: 'acme/one', phase: 'retro', pr: 'https://github.com/acme/one/pull/9',
    retro: { returnPhase: 'ci', startedAt: ago(30) },
    worker: { id: 'w11', role: 'coordinator', session: 's11', lastTurn: { outcome: 'ended', at: now(), code: 0 } } },
};

test('a story held in the retro after its merge is labelled as merged and finishing the retro, and an unmerged retro is not', () => {
  show([held.idle, held.running]);
  assert.ok(boardCard('HELD-1').textContent.includes('Merged · finishing retro'), 'the held story card does not say it is merged and finishing the retro: ' + boardCard('HELD-1').textContent);
  assert.ok(!boardCard('HELD-3').textContent.includes('Merged · finishing retro'), 'a retro with no merge is labelled as merged');
});

test('only a story in the retro phase reads as merged and finishing the retro, even if it kept retro.mergedAt', () => {
  show([{ ...held.idle, id: 'HELD-4', phase: 'ci' }]);
  assert.ok(boardCard('HELD-4'), 'the story outside the retro has no card');
  assert.ok(!boardCard('HELD-4').textContent.includes('Merged · finishing retro'), 'a story that left the retro is labelled as finishing it: ' + boardCard('HELD-4').textContent);
});

test('a held retro is in Waiting on you only while a question is open, and it is not in the Archive until it closes', () => {
  show([held.idle]);
  assert.ok(!boardCard('HELD-1').classes().includes('waiting'), 'a held retro with no open question is waiting on the owner');
  assert.equal(ids.get('stat-waiting').textContent, '0');
  assert.equal(ids.get('stat-shipped').textContent, '0', 'a held retro is counted as shipped');
  show([held.asking]);
  assert.ok(boardCard('HELD-2').classes().includes('waiting'), 'a held retro with an open question is not waiting on the owner');
  assert.equal(wordsOf('HELD-2'), 'Waiting on you');
  assert.equal(ids.get('stat-waiting').textContent, '1');
  assert.equal(ids.get('stat-shipped').textContent, '0', 'a held retro is counted as shipped');
  show([{ ...held.asking, phase: 'closed' }]);
  assert.equal(ids.get('stat-shipped').textContent, '1');
  assert.equal(ids.get('stat-waiting').textContent, '0');
});

const formatted = [
  'Which docs should change?', '',
  '1. First **bold** step', '2. Second step with `code`', '',
  '- bullet one', '- bullet two', '',
  '(a) lettered one', '(b) lettered two', '',
  '<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '[bad](javascript:alert(1))',
].join('\n');
const asking = { ...base, id: 'QFMT-9', repo: 'acme/one', phase: 'planning', questions: [{ id: 'docs', prompt: formatted, options: ['All', 'None'], recommended: 0 }] };

const openQuestionCard = () => {
  show([asking]);
  press(tile('approver'));
  const section = walk(ids.get('decisions')).find(node => node.tag === 'section' && node.classes().includes('question'));
  assert.ok(section, 'the inbox rendered no question card');
  const labelled = section.getAttribute('aria-labelledby');
  const prompt = walk(section).find(node => node.attributes?.id === labelled);
  return { section, labelled, prompt };
};

test('a question card renders its prompt as lists, paragraphs, line breaks, bold and code', () => {
  const { prompt } = openQuestionCard();
  try {
    assert.ok(prompt, 'no element in the card has the id that the question group is labelled by');
    const inside = tag => walk(prompt).filter(node => node.tag === tag);
    assert.deepEqual(inside('ol').flatMap(list => list.children.map(item => item.textContent)), ['First bold step', 'Second step with code']);
    assert.deepEqual(inside('ul').flatMap(list => list.children.map(item => item.textContent)), ['bullet one', 'bullet two']);
    assert.ok(inside('p').length >= 3, 'blank lines did not make separate paragraphs: ' + inside('p').length + ' p');
    assert.deepEqual(inside('strong').map(node => node.textContent), ['bold']);
    assert.deepEqual(inside('code').map(node => node.textContent), ['code']);
    const lettered = inside('p').find(node => node.textContent.includes('(a) lettered one'));
    assert.ok(lettered && walk(lettered).some(node => node.tag === 'br'), 'the (a) and (b) lines have no br between them');
    assert.ok(prompt.classes().includes('md') && prompt.classes().includes('q-prompt'), 'the prompt block lost q-prompt or lacks md: ' + prompt.className);
  } finally {
    press(tile('approver'));
  }
});

test('a question card shows injected HTML and a javascript: link in a prompt as text and keeps the group labelled by the prompt', () => {
  const { section, labelled, prompt } = openQuestionCard();
  try {
    assert.equal(labelled, 'q-QFMT-9-docs');
    assert.ok(prompt, 'no element in the card has the id that the question group is labelled by');
    assert.ok(!walk(section).some(node => ['img', 'script'].includes(node.tag)), 'an img or script node was built from the prompt');
    assert.ok(!walk(section).some(node => node.tag === 'a' && /^javascript:/i.test(node.attributes?.href ?? '')), 'a javascript: link was rendered');
    assert.ok(prompt.textContent.includes('<img src=x onerror=alert(1)>'), 'the img text is not shown literally');
    assert.ok(prompt.textContent.includes('<script>alert(1)</script>'), 'the script text is not shown literally');
    assert.ok(prompt.textContent.includes('[bad](javascript:alert(1))'), 'the javascript: link is not shown as text');
  } finally {
    press(tile('approver'));
  }
});

test('a question card keeps its option buttons as plain text', () => {
  const { section } = openQuestionCard();
  try {
    const choices = walk(section).find(node => node.classes?.().includes('choices'));
    assert.deepEqual(choices.children.map(button => button.children[0]), ['All', 'None']);
  } finally {
    press(tile('approver'));
  }
});

const shown = { ...base, id: 'CMPN-1', phase: 'comparison-choice' };
const cmp = {
  waiting: { ...base, id: 'CMPW-1', phase: 'comparison-choice', waitingOnJarvis: waitingFor },
  checking: { ...base, id: 'CMPC-1', phase: 'comparison-choice', jarvis: jarvisTurn },
  waking: { ...base, id: 'CMPK-1', phase: 'comparison-choice', jarvis: { session: 'jarvis-1', handled: 1, waking: now() } },
  failed: { ...base, id: 'CMPF-1', phase: 'comparison-choice', jarvis: jarvisTurn, waitingOnJarvis: waitingFor,
    questions: [{ id: 'action-jarvis-9', prompt: 'The Jarvis turn failed.', options: ['Retry'], recommended: 0 }] },
};
const cardTitle = 'Before-and-after for A story: capture it or skip?';
const cardHint = "Jarvis records the approved spec's choice itself. Answer here only if the spec left it open.";
const inboxRows = () => walk(ids.get('decisions')).filter(node => node.classes?.().includes('pending-row'));
const rowFor = id => inboxRows().find(row => row.textContent.startsWith(id + ' · '));
const compareCards = () => walk(ids.get('decisions')).filter(node => node.attributes?.['data-kind'] === 'compare');
const cardKinds = id => walk(ids.get('decisions')).filter(node => node.attributes?.['data-story'] === id && node.attributes['data-kind']).map(node => node.attributes['data-kind']);
const inFocus = run => {
  press(tile('approver'));
  try { return run(); } finally { press(tile('approver')); }
};
const notices = [];
globalThis.Notification = class { static permission = 'granted'; constructor(title, options) { Object.assign(this, { title, options }); notices.push(this); } };
const noticesFor = id => notices.filter(notice => notice.options.tag === id);

test('a comparison-choice story Jarvis waits on or checks has no card, no inbox row and no Waiting on you count', () => {
  for (const key of ['waiting', 'checking', 'waking']) {
    const story = cmp[key];
    show([story]);
    assert.ok(!rowFor(story.id), key + ': the inbox lists ' + story.id);
    assert.equal(inboxRows().length, 0, key + ': the inbox has rows');
    assert.equal(ids.get('stat-waiting').textContent, '0', key + ': the Waiting on you stat counts it');
    assert.equal(document.title, 'AI SDLC Command Center', key + ': the tab title counts it: ' + document.title);
    assert.ok(!boardCard(story.id).classes().includes('waiting'), key + ': the board card is waiting on you');
    inFocus(() => assert.equal(compareCards().length, 0, key + ': the inbox shows the comparison card'));
  }
});

test('a held comparison-choice story with no worker and no blocker shows Jarvis as its owner on the board', () => {
  show([cmp.waiting, cmp.checking, cmp.waking]);
  const expected = { 'CMPW-1': waitingWords, 'CMPC-1': 'Jarvis is checking', 'CMPK-1': 'Jarvis is checking' };
  for (const [id, words] of Object.entries(expected)) {
    assert.equal(boardCard(id).attributes['data-role'], 'coordinator', id + ' is not attributed to Jarvis');
    assert.equal(wordsOf(id), words, id + ' card words');
  }
  assert.ok(tile('coordinator').textContent.includes('CMPW-1'), 'the Jarvis tile does not list the waiting story');
  assert.ok(!tile('approver').textContent.includes('CMP'), 'the approver tile still lists a held story: ' + tile('approver').textContent);
});

test('a comparison-choice story with no hold waits on you, counts, and gets an inbox row and the neutral card', () => {
  show([shown]);
  assert.ok(rowFor(shown.id), 'the inbox has no row for ' + shown.id);
  assert.ok(rowFor(shown.id).textContent.includes(cardTitle), 'the inbox row says: ' + rowFor(shown.id).textContent);
  assert.equal(ids.get('stat-waiting').textContent, '1');
  assert.equal(document.title, '(1) AI SDLC Command Center');
  assert.equal(boardCard(shown.id).attributes['data-role'], 'approver');
  assert.equal(wordsOf(shown.id), 'Waiting on you');
  inFocus(() => {
    const [found, ...rest] = compareCards();
    assert.ok(found && !rest.length, 'expected one comparison card, found ' + compareCards().length);
    assert.equal(walk(found).find(node => node.classes?.().includes('title')).textContent, cardTitle);
    assert.equal(walk(found).find(node => node.classes?.().includes('hint')).textContent, cardHint);
    assert.ok(walk(found).some(node => node.classes?.().includes('shots')), 'the baseline screenshot picker is gone');
    const buttons = walk(found.querySelector('.send')).filter(node => node.tag === 'button');
    assert.deepEqual(buttons.map(node => node.textContent), ['Capture it', 'Skip']);
    for (const button of buttons) assert.ok(!button.classes().includes('primary'), button.textContent + ' is the primary button');
  });
});

test('Capture it sends comparison-choice run true and Skip sends run false', async () => {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({}) }; };
  try {
    show([shown]);
    for (const [label, run] of [['Capture it', true], ['Skip', false]]) {
      inFocus(() => press(walk(compareCards()[0].querySelector('.send')).find(node => node.tag === 'button' && node.textContent === label)));
      await new Promise(resolve => setTimeout(resolve, 0));
      const event = sent.at(-1);
      assert.equal(event?.type, 'comparison-choice', label + ' sent ' + JSON.stringify(event));
      assert.equal(event.story, shown.id);
      assert.equal(event.run, run);
      show([shown]);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the notification for a comparison-choice story fires when no hold applies, and never while Jarvis holds it', () => {
  notices.length = 0;
  show([]);
  show([cmp.waiting, cmp.checking]);
  assert.equal(notices.length, 0, 'a held story raised a notification: ' + JSON.stringify(notices));
  show([cmp.waiting, cmp.checking, shown]);
  assert.equal(noticesFor(shown.id).length, 1, 'the story with no hold raised no notification');
  assert.equal(noticesFor(cmp.waiting.id).length + noticesFor(cmp.checking.id).length, 0);
});

test('the notification fires when a hold ends', () => {
  notices.length = 0;
  show([]);
  show([cmp.waiting]);
  assert.equal(notices.length, 0);
  show([{ ...cmp.waiting, waitingOnJarvis: undefined }]);
  assert.equal(noticesFor(cmp.waiting.id).length, 1, 'the end of the hold raised no notification');
  assert.equal(ids.get('stat-waiting').textContent, '1');
});

test('the inbox gains the card and its row when a hold clears, and loses them when a hold begins, with nothing else changed', () => {
  const cleared = { ...cmp.waiting, waitingOnJarvis: undefined };
  show([cmp.waiting]);
  assert.equal(inboxRows().length, 0);
  show([cleared]);
  assert.ok(rowFor(cmp.waiting.id), 'the row did not appear when the hold cleared');
  inFocus(() => assert.equal(compareCards().length, 1, 'the card did not appear when the hold cleared'));
  try {
    openWaiting();
    show([cleared]);
    assert.equal(compareCards().length, 1);
    show([cmp.waiting]);
    assertOnBoard('the hold beginning returns to the board');
    assert.equal(compareCards().length, 0, 'the hold beginning returns to the board, with no compare card');
    openWaiting();
    show([cleared]);
    assert.equal(compareCards().length, 1, 'the card did not return when the hold cleared in the open inbox');
  } finally {
    closeWaiting();
  }
  show([cmp.waiting]);
  assert.ok(!rowFor(cmp.waiting.id), 'the row stayed after a hold began');
  assert.equal(ids.get('stat-waiting').textContent, '0');
});

test('a comparison-choice story with an open question waits on you even while Jarvis holds it, and shows only the question', () => {
  show([cmp.failed]);
  assert.equal(ids.get('stat-waiting').textContent, '1');
  assert.equal(wordsOf(cmp.failed.id), 'Waiting on you');
  assert.equal(boardCard(cmp.failed.id).attributes['data-role'], 'approver');
  inFocus(() => assert.deepEqual(cardKinds(cmp.failed.id), ['grooming']));
});

test('in the open inbox, a comparison-choice story with an open question loses the compare card when a hold begins and regains it when the hold ends', () => {
  const cleared = { ...cmp.failed, waitingOnJarvis: undefined, jarvis: undefined };
  inFocus(() => {
    show([cleared]);
    assert.deepEqual(cardKinds(cleared.id), ['grooming', 'compare']);
    show([cmp.failed]);
    assert.deepEqual(cardKinds(cleared.id), ['grooming'], 'the compare card stayed after a hold began');
    show([cleared]);
    assert.deepEqual(cardKinds(cleared.id), ['grooming', 'compare'], 'the compare card stayed missing after the hold ended');
  });
});

const conflictWords = 'Merge conflict with main';
const readyWords = 'PR ready to merge';
const conflicts = {
  merge: { ...base, id: 'CNFM-1', phase: 'merge', pr: 'https://github.com/acme/widgets/pull/21', readyHead: 'c'.repeat(40),
    prObservation: { ...observation({ approvals: ['reviewer-a'], lastActivityAt: ago(120) }), merge: 'conflicting' } },
  ci: { ...base, id: 'CNFC-1', phase: 'ci', pr: 'https://github.com/acme/widgets/pull/22',
    prObservation: { ...observation({ lastActivityAt: ago(120) }), merge: 'conflicting' } },
  bare: { ...base, id: 'CNFB-1', phase: 'merge', pr: 'https://github.com/acme/widgets/pull/23', readyHead: 'c'.repeat(40),
    prObservation: { head: 'c'.repeat(40), status: 'passed', failedCount: 0, failures: [], at: now(), merge: 'conflicting' } },
  behind: { ...base, id: 'BHND-1', phase: 'merge', pr: 'https://github.com/acme/widgets/pull/24', readyHead: 'c'.repeat(40),
    prObservation: { ...observation({ approvals: ['reviewer-a'], lastActivityAt: ago(120) }), merge: 'behind' } },
  clean: { ...base, id: 'CLEN-1', phase: 'merge', pr: 'https://github.com/acme/widgets/pull/25', readyHead: 'c'.repeat(40),
    prObservation: { ...observation({ approvals: ['reviewer-a'], lastActivityAt: ago(120) }), merge: 'clean' } },
};
const tagsOf = id => walk(boardCard(id)).filter(node => node.classes?.().includes('blocking') || node.classes?.().includes('earlier'));

test('a story in merge or ci whose PR conflicts with main shows a red blocking tag, with or without review evidence', () => {
  show(Object.values(conflicts));
  for (const key of ['merge', 'ci', 'bare']) {
    const tag = tagsOf(conflicts[key].id).find(node => node.textContent === conflictWords);
    assert.ok(tag, 'the ' + key + ' card has no blocking "' + conflictWords + '" tag: ' + boardCard(conflicts[key].id).textContent);
    assert.ok(tag.classes().includes('blocking'));
  }
  for (const key of ['behind', 'clean']) {
    assert.ok(!boardCard(conflicts[key].id).textContent.includes(conflictWords), 'a ' + key + ' PR reads as conflicting');
  }
});

test('a merge story with a conflict never says it is ready to merge on the card, glyph, track row or story window', async () => {
  const story = conflicts.merge;
  show([story]);
  assert.ok(!boardCard(story.id).textContent.includes(readyWords), boardCard(story.id).textContent);
  assert.ok(!boardCard(story.id).textContent.includes('waiting on reviewer approval and merge'), 'the idle reason still waits on approval and merge: ' + boardCard(story.id).textContent);
  const label = walk(boardCard(story.id)).find(node => node.getAttribute?.('title'));
  for (const text of [label.getAttribute('title'), label.getAttribute('aria-label')]) {
    assert.ok(text.includes(conflictWords) && !text.includes(readyWords), 'the glyph says: ' + text);
  }
  useView('track');
  try {
    show([story]);
    const row = trackRow(story.id);
    assert.ok(!row.textContent.includes(readyWords), 'the track row says: ' + row.textContent);
    assert.ok(row.textContent.includes(conflictWords), 'the track row does not name the conflict: ' + row.textContent);
  } finally {
    useView('lanes');
  }
  await detailRows(story);
  const heading = walk(ids.get('detail-body')).find(node => node.tag === 'small');
  assert.equal(heading.textContent, story.id + ' · ' + conflictWords);
  assert.ok(!document.getElementById('detail').querySelector('.win-title').textContent.includes(readyWords));
});

test('a merge story whose PR does not conflict still says it is ready to merge, and a PR behind main shows a neutral tag', () => {
  show([conflicts.clean, conflicts.behind]);
  const titleOf = id => walk(boardCard(id)).find(node => node.getAttribute?.('title')).getAttribute('title');
  assert.ok(titleOf(conflicts.clean.id).includes(readyWords), titleOf(conflicts.clean.id));
  assert.ok(!boardCard(conflicts.clean.id).textContent.includes('Behind main'));
  const behind = boardCard(conflicts.behind.id);
  assert.ok(behind.textContent.includes('Behind main'), behind.textContent);
  assert.ok(titleOf(conflicts.behind.id).includes(readyWords), 'behind alone does not change the readiness label');
  assert.ok(!tagsOf(conflicts.behind.id).some(node => node.textContent === 'Behind main' && node.classes().includes('blocking')), 'Behind main is not a blocking tag');
});

const failLog = 'C:\\workers\\fail-session.log';
const failLine = 'Error: API overloaded (529)';
const failedAt = ago(2);
const failureEvent = (seq, outcome) => ({ seq, at: failedAt, type: 'turn-ended', phase: 'building',
  detail: (outcome === 'failed' ? 'Worker turn failed (exit code 1).' : 'Worker turn is no longer running, and how it ended is not known.') + '\nworking\n' + failLine + '\nSee ' + failLog + '.' });
const wokenEvent = { seq: 5, at: ago(1), type: 'jarvis-woken', phase: 'building', detail: 'Jarvis woken for news up to event 4.' };
const startedEvent = { seq: 3, at: ago(3), type: 'turn-started', phase: 'building', detail: 'Worker turn started.' };
const failedWorker = (outcome, extra = {}) => ({ id: 'wf', role: 'implementer', session: 'sf', lastTurn: { outcome, at: failedAt, code: outcome === 'failed' ? 1 : null }, ...extra });
const failing = {
  failed: { ...base, id: 'FAIL-A', phase: 'building', worker: failedWorker('failed'), events: [wokenEvent, failureEvent(4, 'failed'), startedEvent] },
  checking: { ...base, id: 'FAIL-B', phase: 'building', worker: failedWorker('failed'), jarvis: jarvisTurn, events: [wokenEvent, failureEvent(4, 'failed'), startedEvent] },
  lost: { ...base, id: 'FAIL-C', phase: 'building', worker: failedWorker('lost'), events: [wokenEvent, failureEvent(4, 'lost'), startedEvent] },
  scrolled: { ...base, id: 'FAIL-D', phase: 'building', worker: failedWorker('failed'), events: [wokenEvent] },
  signalled: { ...base, id: 'FAIL-F', phase: 'building', worker: { ...failedWorker('failed'), lastTurn: { outcome: 'failed', at: failedAt, signal: 'SIGTERM' } }, events: [wokenEvent] },
  lostChecking: { ...base, id: 'FAIL-E', phase: 'building', worker: failedWorker('lost'), jarvis: jarvisTurn, events: [wokenEvent, failureEvent(4, 'lost'), startedEvent] },
};
const failWords = { failed: 'Failed · exit 1', checking: 'Failed · exit 1 · Jarvis is checking', lost: 'Stopped, cause unknown', scrolled: 'Failed · exit 1', signalled: 'Failed · signal SIGTERM', lostChecking: 'Stopped, cause unknown · Jarvis is checking' };
const lineOf = node => walk(node).find(child => child.classes?.().includes('last') && child.classes().includes('failure'));

test('a story whose worker turn failed or was lost is marked failed on its card, not idle', () => {
  show(Object.values(failing));
  for (const [key, story] of Object.entries(failing)) {
    const found = boardCard(story.id);
    assert.ok(found.classes().includes('failed'), story.id + ' card class is "' + found.className + '", not failed');
    assert.ok(!found.classes().includes('idle'), story.id + ' card is still dimmed as idle');
    assert.equal(wordsOf(story.id), failWords[key], story.id + ' card words');
    assert.ok(!found.textContent.includes('Idle'), story.id + ' card still says Idle: ' + found.textContent);
  }
  assert.ok(!boardCard(failing.lost.id).textContent.includes('exit'), 'a lost turn card names an exit code: ' + boardCard(failing.lost.id).textContent);
});

test('the failed card shows the last log line, even after Jarvis was woken, and never the log path', () => {
  show(Object.values(failing));
  for (const key of ['failed', 'checking', 'lost', 'lostChecking']) {
    const found = boardCard(failing[key].id);
    const line = lineOf(found);
    assert.ok(line, failing[key].id + ' card has no red failure paragraph (.last.failure): ' + found.textContent);
    assert.equal(line.textContent, failLine, failing[key].id + ' failure paragraph says: ' + line.textContent);
    assert.ok(!found.textContent.includes(failLog), failing[key].id + ' card shows the log path');
  }
});

test('a failed card whose turn-ended event left the snapshot still says Failed and the exit code from the last turn', () => {
  show([failing.scrolled]);
  const found = boardCard(failing.scrolled.id);
  assert.ok(found.classes().includes('failed'), 'the card class is "' + found.className + '"');
  assert.equal(wordsOf(failing.scrolled.id), 'Failed · exit 1');
  const line = lineOf(found);
  assert.ok(line, 'the card has no failure paragraph: ' + found.textContent);
  assert.ok(line.textContent.includes('exit code 1'), 'the failure paragraph says: ' + line.textContent);
  assert.ok(!found.textContent.includes(failLog));
});

test('the track view marks a failed or lost story, keeps the error in its last line after Jarvis was woken, and words it like the card', () => {
  useView('track');
  try {
    show(Object.values(failing));
    for (const [key, story] of Object.entries(failing)) {
      const row = trackRow(story.id);
      assert.ok(row.classes().includes('failed'), story.id + ' track row class is "' + row.className + '"');
      assert.ok(!row.classes().includes('idle'), story.id + ' track row is still dimmed as idle');
      const owner = walk(row).find(node => node.classes?.().includes('owner'));
      assert.ok(owner.textContent.includes(failWords[key]), story.id + ' track owner line says: ' + owner.textContent);
      assert.ok(!owner.textContent.includes('idle,'), story.id + ' track owner line still says idle: ' + owner.textContent);
      const last = walk(row).find(node => node.tag === 'p' && node.classes().includes('last'));
      if (!['scrolled', 'signalled'].includes(key)) assert.ok(last.textContent.includes(failLine), story.id + ' track last line says: ' + last.textContent);
      else assert.ok(last.textContent.includes(key === 'signalled' ? 'Worker turn failed (signal SIGTERM).' : 'exit code 1'), story.id + ' track last line says: ' + last.textContent);
      assert.ok(!last.textContent.includes('Jarvis woken'), story.id + ' track last line shows the wake, not the failure');
    }
  } finally {
    useView('lanes');
  }
});

test('the story window Worker turn row gives the exit code and the last log line, and the window shows the log path', async () => {
  const failed = await detailRows(failing.failed);
  assert.ok(failed['Worker turn'].startsWith('Failed'), 'Worker turn says: ' + failed['Worker turn']);
  assert.ok(failed['Worker turn'].includes('exit 1'), 'Worker turn row has no exit code: ' + failed['Worker turn']);
  assert.ok(failed['Worker turn'].includes(failLine), 'Worker turn row has no last log line: ' + failed['Worker turn']);
  assert.ok(Object.values(failed).some(value => value.includes(failLog)), 'no detail row shows the log path: ' + JSON.stringify(failed));
  const lost = await detailRows(failing.lost);
  assert.ok(lost['Worker turn'].startsWith('Stopped, cause unknown'), 'Worker turn says: ' + lost['Worker turn']);
  assert.ok(!lost['Worker turn'].includes('exit'), 'a lost turn row names an exit code: ' + lost['Worker turn']);
  assert.ok(lost['Worker turn'].includes(failLine), 'Worker turn row has no last log line: ' + lost['Worker turn']);
  assert.ok(Object.values(lost).some(value => value.includes(failLog)), 'no detail row shows the log path');
  const scrolled = await detailRows(failing.scrolled);
  assert.ok(scrolled['Worker turn'].includes('exit 1'), 'Worker turn row says: ' + scrolled['Worker turn']);
});

test('the failed marker clears when a new turn starts, when a later turn ends cleanly, and when the worker is released', () => {
  const running = { ...failing.failed, id: 'FAIL-F', worker: failedWorker('failed', { turn }) };
  const ended = { ...failing.failed, id: 'FAIL-G', worker: failedWorker('ended') };
  const released = { ...failing.failed, id: 'FAIL-H', worker: undefined };
  useView('track');
  try {
    show([running, ended, released]);
    for (const story of [running, ended, released]) assert.ok(!trackRow(story.id).classes().includes('failed'), story.id + ' track row is still failed');
  } finally {
    useView('lanes');
  }
  show([running, ended, released]);
  for (const story of [running, ended, released]) {
    const found = boardCard(story.id);
    assert.ok(!found.classes().includes('failed'), story.id + ' card is still failed');
    assert.ok(!lineOf(found), story.id + ' card still shows the failure paragraph');
    assert.ok(!found.textContent.includes('Failed'), story.id + ' card still says Failed: ' + found.textContent);
  }
  assert.ok(boardCard(running.id).classes().includes('busy'), 'the running card is not busy');
});

test('a blocked or waiting-on-you story with a failed last turn keeps saying Blocked or Waiting on you', () => {
  const blocked = { ...failing.failed, id: 'FAIL-I', blocked: true };
  const waiting = { ...failing.failed, id: 'FAIL-J', phase: 'approval' };
  show([blocked, waiting]);
  assert.equal(wordsOf(blocked.id), 'Blocked');
  assert.equal(wordsOf(waiting.id), 'Waiting on you');
  for (const story of [blocked, waiting]) assert.ok(!boardCard(story.id).classes().includes('failed'), story.id + ' card is marked failed over the owner action');
  useView('track');
  try {
    show([blocked, waiting]);
    for (const [story, words] of [[blocked, 'blocked'], [waiting, 'waiting on you']]) {
      const row = trackRow(story.id);
      const owner = walk(row).find(node => node.classes?.().includes('owner')).textContent.toLowerCase();
      assert.ok(owner.includes(words), story.id + ' track owner line says: ' + owner);
      assert.ok(!owner.includes('failed') && !row.classes().includes('failed'), story.id + ' track row reads failed: ' + owner);
    }
  } finally {
    useView('lanes');
  }
});

test('app.css gives a failed card and track row the red border without dimming, and the failure paragraph the red colour', () => {
  const css = read('./ui/app.css');
  const rule = selector => {
    const start = css.indexOf('\n' + selector + ' {');
    if (start < 0) return undefined;
    const open = css.indexOf('{', start);
    return css.slice(open + 1, css.indexOf('}', open));
  };
  for (const selector of ['.card.failed', '.track.failed']) {
    const body = rule(selector);
    assert.ok(body, 'app.css has no "' + selector + '" rule');
    assert.match(body, /border-color:\s*rgba\(239, 93, 93, \.6\)/, selector + ' lacks the blocked red border');
    assert.ok(!/opacity/.test(body), selector + ' is dimmed');
  }
  const failure = rule('.last.failure');
  assert.ok(failure, 'app.css has no ".last.failure" rule');
  assert.match(failure, /color:\s*var\(--red\)/);
});

test('the story window Failure row keeps each log tail line as its own element', async () => {
  await detailRows(failing.failed);
  const row = walk(ids.get('detail-body')).find(node => node.classes?.().includes('row') && node.children[0].textContent === 'Failure');
  assert.ok(row, 'the window has no Failure row');
  const lines = row.children[1].children.map(node => node.textContent);
  assert.deepEqual(lines, ['working', failLine]);
});

const strandedQuestion = { id: 'pr-1-1', prompt: 'Rename the helper?', options: ['Rename', 'Keep'], recommended: 0 };
const withdrawnQuestion = { ...strandedQuestion, withdrawn: { at: now(), reason: 'The PR merged.' } };

test('the Waiting on you tray has no card for a closed story that still holds an unanswered question', () => {
  show([{ ...base, id: 'STRAND-1', phase: 'closed', questions: [strandedQuestion] }]);
  assert.ok(!rowFor('STRAND-1'), 'the tray lists the closed story: ' + inboxRows().map(row => row.textContent));
  assert.equal(inboxRows().length, 0);
  assert.equal(ids.get('stat-waiting').textContent, '0');
  inFocus(() => assert.deepEqual(cardKinds('STRAND-1'), []));
});

test('a withdrawn question has no card, no row and no Waiting on you count, while an open one beside it still does', () => {
  const held = { ...base, id: 'HELD-1', phase: 'retro', questions: [withdrawnQuestion] };
  show([held]);
  assert.ok(!rowFor('HELD-1'), 'the tray lists a withdrawn question');
  assert.equal(ids.get('stat-waiting').textContent, '0');
  assert.equal(document.title, 'AI SDLC Command Center');
  assert.ok(!boardCard('HELD-1').classes().includes('waiting'));
  inFocus(() => assert.deepEqual(cardKinds('HELD-1'), []));

  show([{ ...held, questions: [withdrawnQuestion, { id: 'retro-1', prompt: 'Keep the lesson?', options: ['Yes', 'No'], recommended: 0 }] }]);
  assert.ok(rowFor('HELD-1'));
  assert.ok(rowFor('HELD-1').textContent.includes('1 question'), rowFor('HELD-1').textContent);
  assert.equal(ids.get('stat-waiting').textContent, '1');
});

test('an answered question has no card, no row and no Waiting on you count', () => {
  show([{ ...base, id: 'DONE-1', phase: 'retro', questions: [{ ...strandedQuestion, answer: 'Keep' }] }]);
  assert.ok(!rowFor('DONE-1'), 'the tray lists an answered question');
  assert.equal(ids.get('stat-waiting').textContent, '0');
  inFocus(() => assert.deepEqual(cardKinds('DONE-1'), []));
});

const inboxRedraws = (before, after) => {
  const frame = stories => sources.at(-1).listeners.stories({ data: JSON.stringify({ stories }) });
  frame(before);
  const drawn = ids.get('decisions').children[0];
  frame(after);
  return ids.get('decisions').children[0] !== drawn;
};
const approval = { ...base, id: 'PLAN-1', phase: 'approval', plan: 'The plan.' };
const jarvisChecking = { jarvis: { waking: now() } };
const jarvisWaiting = { waitingOnJarvis: { since: now(), why: 'A report is due.' } };

test('the inbox is redrawn when an open question is replaced by another', () => {
  const asking = id => ({ ...base, id: 'ASK-1', phase: 'planning', questions: [{ id, prompt: 'Which ' + id + '?', options: ['One', 'Two'], recommended: 0 }] });
  assert.equal(inboxRedraws([asking('first')], [asking('second')]), true);
});

test('the inbox is not redrawn when Jarvis starts checking a story outside the comparison choice', () => {
  assert.equal(inboxRedraws([approval], [{ ...approval, ...jarvisChecking }]), false);
});

test('the inbox is not redrawn while Jarvis still holds a comparison choice, and is when the hold ends', () => {
  const choice = { ...base, id: 'PICK-1', phase: 'comparison-choice' };
  assert.equal(inboxRedraws([approval, { ...choice, ...jarvisWaiting }], [approval, { ...choice, ...jarvisChecking }]), false);
  assert.equal(inboxRedraws([approval, { ...choice, ...jarvisChecking }], [approval, choice]), true);
});

const inboxOpen = () => ids.get('decisions').classes().includes('focus');
const pressWaitingStat = () => press(ids.get('stat-waiting-button'));
const openWaiting = () => { if (!inboxOpen()) pressWaitingStat(); };
const closeWaiting = () => { if (inboxOpen()) press(tile('approver')); };
const inboxButton = label => walk(ids.get('decisions')).find(node => node.tag === 'button' && node.textContent === label);
const emptyInboxWords = 'Nothing is waiting on you. Jarvis will post grooming questions here.';
const assertInInbox = message => {
  assert.ok(inboxOpen(), message + ': the inbox is not open');
  assert.equal(ids.get('board').hidden, true, message + ': the board is showing');
};
const assertOnBoard = message => {
  assert.ok(!inboxOpen(), message + ': the inbox is still open');
  assert.equal(ids.get('board').hidden, false, message + ': the board is hidden');
  assert.equal(ids.get('filter').hidden, true, message + ': a crew filter is still set');
};
const withInbox = (start, run) => {
  show(start);
  try {
    openWaiting();
    assertInInbox('after pressing the waiting stat');
    run();
  } finally {
    closeWaiting();
  }
};
const question = { id: 'q1', prompt: 'Which one?', options: ['One', 'Two'], recommended: 0 };
const asks = id => ({ ...base, id, repo: 'acme/one', phase: 'planning', questions: [question] });
const answeredStory = id => ({ ...asks(id), questions: [{ ...question, answer: 'One' }] });

test('answering the last waiting question returns the open inbox to the board', () => {
  withInbox([asks('NAVA-1'), asks('NAVB-1')], () => {
    show([answeredStory('NAVA-1'), asks('NAVB-1')]);
    assertInInbox('with one question still open');
    assert.deepEqual(cardKinds('NAVA-1'), []);
    assert.deepEqual(cardKinds('NAVB-1'), ['grooming']);
    show([answeredStory('NAVA-1'), answeredStory('NAVB-1')]);
    assertOnBoard('after the last answer');
    assert.equal(ids.get('decisions').hidden, true, 'the empty tray is still showing');
    assert.ok(!ids.get('decisions').textContent.includes(emptyInboxWords), 'the tray still has its focused layout');
    assert.ok(boardCard('NAVA-1') && boardCard('NAVB-1'), 'the board does not show both stories');
  });
});

test('a question that lands as the last one is answered keeps the inbox open', () => {
  withInbox([asks('NAVC-1')], () => {
    show([answeredStory('NAVC-1'), asks('NAVD-1')]);
    assertInInbox('with a new question waiting');
    assert.deepEqual(cardKinds('NAVD-1'), ['grooming']);
  });
});

test('a question that lands after the return is a tray row and does not reopen the inbox', () => {
  withInbox([asks('NAVE-1')], () => {
    show([answeredStory('NAVE-1')]);
    assertOnBoard('after the answer');
    show([answeredStory('NAVE-1'), asks('NAVF-1')]);
    assertOnBoard('after the new question');
    assert.ok(rowFor('NAVF-1'), 'the new question has no tray row');
  });
});

test('an inbox opened empty stays open until a question has landed and been answered', () => {
  withInbox([answeredStory('NAVG-1')], () => {
    assert.ok(ids.get('decisions').textContent.includes(emptyInboxWords));
    show([answeredStory('NAVG-1')]);
    for (const tick of intervals) tick();
    show([answeredStory('NAVG-1'), answeredStory('NAVH-1')]);
    assertInInbox('with nothing ever waiting');
    assert.ok(ids.get('decisions').textContent.includes(emptyInboxWords));
    show([asks('NAVI-1')]);
    assertInInbox('after a question landed');
    assert.deepEqual(cardKinds('NAVI-1'), ['grooming']);
    show([answeredStory('NAVI-1')]);
    assertOnBoard('after answering it');
  });
});

const planWaiting = { ...base, id: 'NAVP-1', phase: 'approval', plan: 'The plan.' };
const choiceWaiting = { ...base, id: 'NAVQ-1', phase: 'comparison-choice' };
const emptyings = [
  ['its question is answered', asks('NAVJ-1'), answeredStory('NAVJ-1')],
  ['its question is withdrawn', asks('NAVK-1'), { ...asks('NAVK-1'), questions: [{ ...question, withdrawn: { at: now(), reason: 'No longer needed.' } }] }],
  ['its plan is approved', planWaiting, { ...planWaiting, phase: 'testing' }],
  ['its before-and-after choice is made', choiceWaiting, { ...choiceWaiting, phase: 'comparison' }],
  ['its before-and-after choice passes to a Jarvis hold', choiceWaiting, { ...choiceWaiting, ...jarvisWaiting }],
];
for (const [what, before, after] of emptyings) {
  test('the open inbox returns to the board when the one waiting story leaves it because ' + what, () => {
    withInbox([before], () => {
      show([after]);
      assertOnBoard(what);
    });
  });
}

test('the return keeps the chosen layout and repository filter and saves no layout', () => {
  const other = { ...base, id: 'NAVM-1', repo: 'acme/two', phase: 'building' };
  const pickRepo = value => ids.get('repo-filter').listeners.change.forEach(listener => listener({ target: { value } }));
  try {
    show([asks('NAVL-1'), other]);
    useView('agents');
    pickRepo('acme/one');
    withInbox([asks('NAVL-1'), other], () => {
      stored.length = 0;
      show([answeredStory('NAVL-1'), other]);
      assertOnBoard('after the answer');
      assert.ok(ids.get('board').classes().includes('view-agents'), 'the board layout is ' + ids.get('board').className);
      assert.deepEqual(stored.filter(([key]) => key === 'aisdlc-view'), []);
      assert.equal(ids.get('repo-filter').value, 'acme/one');
      assert.deepEqual(boardIds().filter(id => id === 'NAVM-1'), [], 'the repository filter no longer applies');
    });
  } finally {
    pickRepo('');
    useView('lanes');
  }
});

test('the return leaves the toast as it was', () => {
  withInbox([asks('NAVN-1')], () => {
    const node = document.getElementById('toast');
    node.textContent = 'Answer sent to Jarvis';
    node.className = 'toast show';
    show([answeredStory('NAVN-1')]);
    assertOnBoard('after the answer');
    assert.equal(node.textContent, 'Answer sent to Jarvis');
    assert.equal(node.className, 'toast show');
  });
});

test('another crew filter stays when the last waiting question is answered', () => {
  const tested = { ...base, id: 'NAVT-1', phase: 'testing' };
  show([asks('NAVO-1'), tested]);
  try {
    press(tile('tester'));
    show([answeredStory('NAVO-1'), tested]);
    assert.equal(ids.get('filter').hidden, false, 'the tester filter was cleared');
    assert.equal(tile('tester').getAttribute('aria-pressed'), 'true');
  } finally {
    press(tile('tester'));
  }
});

test('with items still waiting, Back to board and the waiting stat still leave the inbox', () => {
  withInbox([asks('NAVR-1')], () => {
    press(inboxButton('Back to board'));
    assertOnBoard('after Back to board');
    pressWaitingStat();
    assertInInbox('after the stat');
    pressWaitingStat();
    assertOnBoard('after pressing the stat again');
  });
});

const noticeAfter = id => {
  show([]);
  notices.length = 0;
  show([asks(id)]);
  const [notice] = noticesFor(id);
  assert.ok(notice, 'no notification for ' + id);
  return notice;
};

test('clicking a waiting notification with the inbox open leaves it open', () => {
  try {
    const notice = noticeAfter('NAVS-1');
    openWaiting();
    notice.onclick();
    assertInInbox('after the click');
  } finally {
    closeWaiting();
  }
});

test('clicking a waiting notification with the inbox closed opens it', () => {
  try {
    const notice = noticeAfter('NAVU-1');
    assertOnBoard('before the click');
    windowFocuses.length = 0;
    notice.onclick();
    assert.equal(windowFocuses.length, 1, 'the click focuses the window once');
    assertInInbox('after the click');
  } finally {
    closeWaiting();
  }
});

const rebaseCard = (id, phase, extra) => ({ ...base, id, phase, pr: 'https://github.com/acme/widgets/pull/26', readyHead: 'c'.repeat(40),
  prObservation: { ...observation({ approvals: ['reviewer-a'], lastActivityAt: ago(120) }), merge: 'clean', ...extra } });

test('a card whose PR Rebase and merge would conflict on names the safe method in a neutral tag', () => {
  const squash = rebaseCard('RBSQ-1', 'merge', { rebase: 'conflicting', safe: 'squash' });
  const commit = rebaseCard('RBMC-1', 'ci', { rebase: 'conflicting', safe: 'merge' });
  const fine = rebaseCard('RBOK-1', 'merge', { rebase: 'clean' });
  show([squash, commit, fine]);
  for (const [story, words] of [[squash, 'use Squash and merge'], [commit, 'use a merge commit']]) {
    const tag = tagsOf(story.id).find(node => node.textContent === 'Rebase and merge would conflict: ' + words);
    assert.ok(tag, boardCard(story.id).textContent);
    assert.ok(tag.classes().includes('earlier') && !tag.classes().includes('blocking'));
  }
  assert.ok(!boardCard(fine.id).textContent.includes('Rebase and merge'), boardCard(fine.id).textContent);
});

test('a card whose PR conflicts with main shows no rebase tag beside the conflict', () => {
  const both = rebaseCard('RBBO-1', 'merge', { merge: 'conflicting', rebase: 'conflicting', safe: 'squash' });
  show([both]);
  assert.ok(tagsOf(both.id).some(node => node.textContent === conflictWords), boardCard(both.id).textContent);
  assert.ok(!boardCard(both.id).textContent.includes('Rebase and merge'), boardCard(both.id).textContent);
});

const waitingQuestion = { id: 'q1', prompt: 'Which one?', options: ['One', 'Two'], recommended: 0 };
const opensList = [
  ['a story with an open question', { ...base, id: 'CARDA-1', phase: 'building', questions: [waitingQuestion] }, ['grooming']],
  ['a story waiting for plan approval', { ...base, id: 'CARDP-1', phase: 'approval', plan: 'The plan.' }, ['plan']],
  ['a plan approval Jarvis is also waited on for', { ...base, id: 'CARDH-1', phase: 'approval', plan: 'The plan.', waitingOnJarvis: waitingFor }, ['plan']],
  ['a before-and-after choice with no Jarvis hold', { ...base, id: 'CARDC-1', phase: 'comparison-choice' }, ['compare']],
  ['a story with an open question and a plan to approve', { ...base, id: 'CARDT-1', phase: 'approval', plan: 'The plan.', questions: [waitingQuestion] }, ['grooming', 'plan']],
  ['a blocked story with an open question', { ...base, id: 'CARDB-1', phase: 'building', blocked: true, questions: [waitingQuestion] }, ['grooming']],
];
const opensWindow = [
  ['a blocked plan approval with no open question', { ...base, id: 'CARDX-1', phase: 'approval', plan: 'The plan.', blocked: true }, ['plan']],
  ['a blocked before-and-after choice with no open question', { ...base, id: 'CARDY-1', phase: 'comparison-choice', blocked: true }, ['compare']],
  ['a busy story', { ...fixtures.busy, id: 'CARDW-1' }],
  ['an idle story', { ...fixtures.idle, id: 'CARDI-1' }],
  ['a before-and-after choice Jarvis holds', { ...base, id: 'CARDJ-1', phase: 'comparison-choice', waitingOnJarvis: waitingFor }],
];
const pressEnter = node => node.listeners.keydown.forEach(listener => listener({ key: 'Enter', target: node, currentTarget: node, preventDefault() {}, stopPropagation() {} }));
const openers = [
  ['clicking its Lanes card', 'lanes', boardCard, press],
  ['pressing Enter on its Lanes card', 'lanes', boardCard, pressEnter],
  ['clicking its Track row', 'track', trackRow, press],
  ['pressing Enter on its Track row', 'track', trackRow, pressEnter],
];
const untouched = 'no story window';
const windowDecisions = () => walk(ids.get('detail-body')).find(node => node.classes?.().includes('stage-decisions'))?.children ?? [];
const activate = async (story, view, find, how, check) => {
  closeWaiting();
  useView(view);
  try {
    show([story]);
    const win = document.getElementById('detail');
    if (!win.querySelector('.win-title')) { const title = new Node('span'); title.className = 'win-title'; win.append(title); }
    win.querySelector('.win-title').textContent = untouched;
    how(find(story.id));
    await new Promise(resolve => setTimeout(resolve, 0));
    check(win.querySelector('.win-title').textContent);
  } finally {
    closeWaiting();
    useView('lanes');
  }
};

for (const [opened, view, find, how] of openers) {
  for (const [what, story, kinds] of opensList) {
    test(what + ': ' + opened + ' opens the story window with its decision in it and leaves the waiting list closed', async () => {
      await activate(story, view, find, how, title => {
        assert.ok(title.startsWith(story.id + ' · '), 'the story window did not open: ' + title);
        assertOnBoard('after ' + opened);
        assert.deepEqual(windowDecisions().map(card => card.getAttribute('data-kind')), kinds);
      });
    });
  }
  for (const [what, story, kinds = []] of opensWindow) {
    test(what + ': ' + opened + ' opens the story window and leaves the waiting list closed', async () => {
      await activate(story, view, find, how, title => {
        assert.ok(title.startsWith(story.id + ' · '), 'the story window did not open: ' + title);
        assertOnBoard('after ' + opened);
        assert.deepEqual(windowDecisions().map(card => card.getAttribute('data-kind')), kinds);
      });
    });
  }
}

test('an open waiting list returns to the board when nothing is left waiting', () => {
  closeWaiting();
  try {
    show([asks('CARDN-1')]);
    pressWaitingStat();
    assertInInbox('after opening the waiting list');
    show([answeredStory('CARDN-1')]);
    assertOnBoard('after the last answer');
  } finally {
    closeWaiting();
  }
});

const compareIndex = meta.columns.filter(column => !column.phases.includes('closed')).findIndex(column => column.phases.includes('comparison'));
const VERIFY = 'Verify';
const PLANNED = 'Verify ✓';
const SKIPPED = 'Verify ✗';
const PLANNED_TITLE = 'Verify · before & after planned';
const SKIPPED_TITLE = 'Verify · before & after skipped';
const stepsOf = id => walk(trackRow(id)).filter(node => node.tag === 'li');
const stepOf = id => stepsOf(id)[compareIndex];
const choiceStory = (id, phase, comparisonRequested) => ({ ...base, id, repo: 'acme/one', phase, ...(comparisonRequested === undefined ? {} : { comparisonRequested }) });

test('the Track steps row marks the Verify step ✓ or ✗ from approval on, with before & after planned or skipped in the step title', () => {
  useView('track');
  try {
    const phasesFrom = ['approval', 'testing', 'red', 'building', 'gates', 'mutation', 'review', 'publishing', 'ci', 'merge'];
    for (const [value, word, label, title] of [[true, 'planned', PLANNED, PLANNED_TITLE], [false, 'skipped', SKIPPED, SKIPPED_TITLE]]) {
      const list = phasesFrom.map(phase => choiceStory('STP-' + word + '-' + phase, phase, value));
      show(list);
      for (const story of list) {
        const step = stepOf(story.id);
        assert.equal(step.textContent, label, story.id);
        assert.equal(step.attributes.title, title, story.id);
      }
    }
  } finally {
    useView('lanes');
  }
});

test('the Track steps row adds nothing to the Verify step when the story has no recorded choice, and again once the choice is cleared', () => {
  useView('track');
  try {
    const list = [choiceStory('STP-legacy', 'building'), choiceStory('STP-asked', 'planning')];
    show(list);
    for (const story of list) {
      const step = stepOf(story.id);
      assert.equal(step.textContent, VERIFY, story.id);
      assert.equal(step.attributes.title, VERIFY, story.id);
    }
    show([choiceStory('STP-legacy', 'building', true)]);
    assert.equal(stepOf('STP-legacy').textContent, PLANNED);
    assert.equal(stepOf('STP-legacy').attributes.title, PLANNED_TITLE);
    show([choiceStory('STP-legacy', 'planning')]);
    assert.equal(stepOf('STP-legacy').textContent, VERIFY);
    assert.equal(stepOf('STP-legacy').attributes.title, VERIFY);
  } finally {
    useView('lanes');
  }
});

test('the current step keeps its phase label, and a legacy story at the comparison choice shows the owner decision step as today', () => {
  useView('track');
  try {
    show([choiceStory('STP-now', 'comparison', true), choiceStory('STP-choice', 'comparison-choice'), choiceStory('STP-capture', 'comparison', false)]);
    const now = id => walk(trackRow(id)).find(node => node.tag === 'li' && node.classes().includes('now'));
    assert.equal(now('STP-now').textContent, meta.phases.comparison[1]);
    assert.equal(now('STP-capture').textContent, meta.phases.comparison[1]);
    assert.equal(now('STP-choice').textContent, meta.phases['comparison-choice'][1]);
    for (const id of ['STP-now', 'STP-capture', 'STP-choice']) assert.doesNotMatch(now(id).textContent + now(id).attributes.title, /planned|skipped|✓|✗/, id);
  } finally {
    useView('lanes');
  }
});

test('the Track steps row classes the steps before the current one past, the current one now, and the later ones neither', () => {
  useView('track');
  try {
    show([choiceStory('STP-past', 'building', true)]);
    const board = meta.columns.filter(column => !column.phases.includes('closed'));
    const at = board.findIndex(column => column.phases.includes('building'));
    assert.ok(at > 0 && at < board.length - 1, 'building needs steps on both sides: ' + at);
    assert.deepEqual(stepsOf('STP-past').map(step => step.classes().filter(name => name === 'past' || name === 'now').join(' ')), board.map((column, index) => index < at ? 'past' : index === at ? 'now' : ''));
  } finally {
    useView('lanes');
  }
});

test('the Track steps row marks only the Verify step and leaves every other step as it was', () => {
  useView('track');
  try {
    show([choiceStory('STP-others', 'testing', true)]);
    const steps = stepsOf('STP-others');
    const names = meta.columns.filter(column => !column.phases.includes('closed')).map(column => column.name);
    const plain = (step, index) => index === compareIndex || step.classes().includes('now') ? null : step;
    assert.deepEqual(steps.map(plain).map(step => step?.attributes.title), names.map((name, index) => plain(steps[index], index) ? name : undefined));
    assert.deepEqual(steps.map(plain).map(step => step?.textContent), names.map((name, index) => plain(steps[index], index) ? name : undefined));
    assert.equal(steps[compareIndex].textContent, PLANNED);
    assert.equal(steps[compareIndex].attributes.title, PLANNED_TITLE);
  } finally {
    useView('lanes');
  }
});

test('a crew tile says when the story it holds has no turn running, and the header counts only running agents', () => {
  const running = { ...base, id: 'RUN-1', phase: 'building', worker: { ...idleWorker, turn: { pid: 1, at: now() }, lastTurn: undefined } };
  const resting = { ...base, id: 'REST-1', phase: 'review', worker: { ...idleWorker, id: 'w6', role: 'reviewer' } };
  show([running, resting]);
  assert.equal(tileState('implementer'), 'busy');
  assert.equal(walk(tile('implementer')).find(node => node.tag === 'em').textContent, 'RUN-1');
  assert.equal(tileState('reviewer'), 'queued');
  assert.equal(walk(tile('reviewer')).find(node => node.tag === 'em').textContent, 'REST-1 · not running');
  assert.equal(document.getElementById('stat-agents').textContent, '1');
  assert.equal(walk(tile('planner')).find(node => node.tag === 'em').textContent, 'standing by');
});

const REST = 'Use recommended for the rest';
const scopeQuestion = { id: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 };
const handCheck = { id: 'action-hand-check', prompt: 'Action for you: run the hand check.', options: ['Done - checked', 'Skip it', 'Hold - not now'], recommended: 0 };
const mergeAction = { id: 'action-merge', prompt: 'Action for you: merge the pull request.', options: ['Done - merged', 'Hold - not now'], recommended: 0 };
const jarvisNotice = { id: 'action-jarvis-7', prompt: 'Action for you: Jarvis could not run.', options: ['Done - Jarvis can run again', 'Hold - not now'], recommended: 0 };
const preAction = { id: 'pre-action-x', prompt: 'Before the action?', options: ['Yes', 'No'], recommended: 1 };
const actionable = { id: 'actionable', prompt: 'Is it actionable?', options: ['Yes', 'No'], recommended: 0 };
const groomingStory = (id, questions) => ({ ...base, id, repo: 'acme/one', phase: 'planning', revision: 5, questions });
const groomingCard = id => walk(ids.get('decisions')).find(node => node.attributes?.['data-story'] === id && node.attributes['data-kind'] === 'grooming');
const cardButton = (id, label) => walk(groomingCard(id).querySelector('.send')).find(node => node.tag === 'button' && node.textContent.startsWith(label));
const sendRow = id => walk(groomingCard(id).querySelector('.send')).filter(node => node.tag === 'button').map(node => node.textContent.replace(/\s*\d+\/\d+$/, '').trim());
const choiceButtons = (id, questionId) => walk(groomingCard(id)).find(node => node.attributes?.['aria-labelledby'] === 'q-' + id + '-' + questionId).querySelector('.choices').children;
const pressedOf = (id, questionId) => choiceButtons(id, questionId).map(node => node.attributes['aria-pressed']);
const sendCount = id => cardButton(id, 'Send answers').textContent.match(/\d+\/\d+/)?.[0];
const pickOption = (id, questionId, index) => press(choiceButtons(id, questionId)[index]);
const sentAnswers = async (id, run) => {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ revision: 6 }) }; };
  try {
    show([{ ...groomingStory(id, run.questions), ...run.story }]);
    openWaiting();
    run.act();
    press(cardButton(id, 'Send answers'));
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    return sent.filter(event => event.type === 'answer').map(({ question: name, answer }) => ({ question: name, answer }));
  } finally {
    globalThis.fetch = realFetch;
    closeWaiting();
  }
};

test('comparison answers keep the option index and disallow screenshot picking and pasting', async () => {
  const id = 'COMPARE-SHOTS';
  const comparison = { id: 'capture', prompt: 'Accept?', options: ['Accept', 'Request changes'], recommended: 0 };
  const sent = await sentAnswers(id, {
    questions: [scopeQuestion, comparison],
    story: { phase: 'comparison', comparisonDecision: { question: comparison.id } },
    act() {
      pickOption(id, 'capture', 0);
      const block = key => walk(groomingCard(id)).find(node => node.attributes?.['aria-labelledby'] === 'q-' + id + '-' + key);
      assert.ok(block('scope').querySelector('.shots'));
      assert.ok(!block('capture').querySelector('.shots'));
      const area = walk(block('capture')).find(node => node.tag === 'textarea');
      for (const paste of area.listeners.paste) paste({
        clipboardData: { items: [{ type: 'image/png', getAsFile: () => assert.fail('unexpected image upload') }] },
      });
    },
  });
  assert.deepEqual(sent, [{ question: 'capture', answer: 0 }]);
});

test('recommended answers leave the comparison for the owner to decide', () => {
  const id = 'COMPARE-1';
  const comparison = { id: 'capture', prompt: 'Accept?', options: ['Accept', 'Request changes'], recommended: 0 };
  show([{ ...groomingStory(id, [scopeQuestion, comparison]), phase: 'comparison', comparisonDecision: { question: comparison.id } }]);
  openWaiting();
  try {
    press(cardButton(id, REST));
    assert.deepEqual(pressedOf(id, 'capture'), ['false', 'false']);
    assert.equal(sendCount(id), '1/2');
  } finally {
    closeWaiting();
  }
});

test('ACTQ-1 criteria 1 and 2: Use recommended for the rest fills the ordinary question and leaves the action question unanswered', async () => {
  const id = 'ACTQ-A1';
  const sent = await sentAnswers(id, { questions: [scopeQuestion, handCheck], act: () => {
    press(cardButton(id, REST));
    assert.deepEqual(pressedOf(id, 'scope'), ['true', 'false'], 'scope is not on its recommended option');
    assert.deepEqual(pressedOf(id, 'action-hand-check'), ['false', 'false', 'false'], 'the button pressed an option on the action question');
    assert.equal(sendCount(id), '1/2');
  } });
  assert.deepEqual(sent, [{ question: 'scope', answer: 0 }]);
});

test('ACTQ-1 criterion 3: an action answer the owner picked by hand is still sent after the button', async () => {
  const id = 'ACTQ-A3';
  const sent = await sentAnswers(id, { questions: [scopeQuestion, handCheck], act: () => {
    pickOption(id, 'action-hand-check', 0);
    press(cardButton(id, REST));
    assert.equal(sendCount(id), '2/2');
  } });
  assert.deepEqual(sent, [{ question: 'scope', answer: 0 }, { question: 'action-hand-check', answer: 0 }]);
});

test('ACTQ-1 criterion 4: only an id that starts with action- is skipped, hyphen included', async () => {
  const id = 'ACTQ-A4';
  const sent = await sentAnswers(id, { questions: [handCheck, preAction, actionable], act: () => {
    press(cardButton(id, REST));
    assert.deepEqual(pressedOf(id, 'pre-action-x'), ['false', 'true']);
    assert.deepEqual(pressedOf(id, 'actionable'), ['true', 'false']);
    assert.deepEqual(pressedOf(id, 'action-hand-check'), ['false', 'false', 'false']);
    assert.equal(sendCount(id), '2/3');
  } });
  assert.deepEqual(sent, [{ question: 'pre-action-x', answer: 1 }, { question: 'actionable', answer: 0 }]);
});

const actionIdPlainPrompt = { id: 'action-rows', prompt: 'Which rows to drop?', options: ['All', 'Selected'], recommended: 0 };
const plainIdActionPrompt = { id: 'rows-notice', prompt: 'Action for you: pick the rows.', options: ['All', 'Selected'], recommended: 1 };

test('ACTQ-1 criterion 4: the rule reads the id, not the prompt', async () => {
  const id = 'ACTQ-A4P';
  const sent = await sentAnswers(id, { questions: [actionIdPlainPrompt, plainIdActionPrompt], act: () => {
    press(cardButton(id, REST));
    assert.deepEqual(pressedOf(id, 'action-rows'), ['false', 'false'], 'the button pressed an action- id whose prompt is ordinary');
    assert.deepEqual(pressedOf(id, 'rows-notice'), ['false', 'true'], 'the button skipped an ordinary id whose prompt starts Action for you:');
    assert.equal(sendCount(id), '1/2');
  } });
  assert.deepEqual(sent, [{ question: 'rows-notice', answer: 1 }]);
});

test('ACTQ-1 criterion 5: a card whose open questions are all action- shows Send answers and no Use recommended button', () => {
  withInbox([groomingStory('ACTQ-A5J', [jarvisNotice]), groomingStory('ACTQ-A5M', [handCheck, mergeAction])], () => {
    assert.deepEqual(sendRow('ACTQ-A5J'), ['Send answers']);
    assert.deepEqual(sendRow('ACTQ-A5M'), ['Send answers']);
  });
});

test('ACTQ-1 criterion 6: a card with an ordinary question shows the button, with or without action- questions beside it', () => {
  withInbox([groomingStory('ACTQ-A6A', [scopeQuestion]), groomingStory('ACTQ-A6B', [scopeQuestion, handCheck, jarvisNotice])], () => {
    assert.deepEqual(sendRow('ACTQ-A6A'), ['Send answers', REST]);
    assert.deepEqual(sendRow('ACTQ-A6B'), ['Send answers', REST]);
  });
});

test('ACTQ-1 criterion 7: the button stays after the owner picks an answer by hand and still leaves the action question alone', async () => {
  const id = 'ACTQ-A7';
  const sent = await sentAnswers(id, { questions: [scopeQuestion, handCheck], act: () => {
    pickOption(id, 'scope', 1);
    assert.deepEqual(sendRow(id), ['Send answers', REST], 'the button went away after a hand pick');
    press(cardButton(id, REST));
    assert.deepEqual(pressedOf(id, 'scope'), ['false', 'true'], 'the button changed the owner\'s pick');
    assert.deepEqual(pressedOf(id, 'action-hand-check'), ['false', 'false', 'false']);
    assert.equal(sendCount(id), '1/2');
  } });
  assert.deepEqual(sent, [{ question: 'scope', answer: 1 }]);
});

const AZ_PR = 'https://dev.azure.com/org/Proj/_git/repo/pullrequest/12';
const AZ_HEAD = 'a'.repeat(40);
const AZ_SHORT = 'aaaaaaa';
const AZ_OTHER_HEAD = 'b'.repeat(40);
const RUN_LINK = 'https://dev.azure.com/org/Proj/_build/results?buildId=77';
const clear = { approvals: [], changesRequested: [], unresolved: 0, earlier: 0, items: [], keys: [], more: false };
const adoStory = (id, { status, review, observed = true, required, runs } = {}) => ({
  ...base, id, phase: 'ci', pr: AZ_PR,
  ...(required ? { requiredPipelines: required } : {}),
  ...(runs ? { pipelineRuns: runs.map(run => ({ id: '1', url: RUN_LINK, at: now(), ...run })) } : {}),
  ...(observed ? { prObservation: { head: AZ_HEAD, status: status ?? 'passed', failedCount: 0, failures: [], at: now(), review: { ...clear, ...review } } } : {}),
});
const idleText = story => {
  show([story]);
  const found = boardCard(story.id);
  assert.ok(found, 'the board rendered no card for ' + story.id);
  return found.textContent;
};
const passedOn = (name, head = AZ_HEAD) => ({ name, head, result: 'passed' });

test('ADOPIPE-1 criterion 10: the ci card idle line names what ci waits for, by each rule in order', () => {
  const cases = [
    ['rule 1: no observation', adoStory('IDLE-R1', { observed: false }), 'no Hawkeye observation of the PR yet'],
    ['rule 1: no observation, required list', adoStory('IDLE-R1B', { observed: false, required: ['Release'] }), 'no Hawkeye observation of the PR yet'],
    ['rule 2: merged', adoStory('IDLE-R2A', { status: 'merged' }), 'PR merged, waiting for Jarvis to record it'],
    ['rule 2: closed', adoStory('IDLE-R2B', { status: 'closed' }), 'PR closed without merge'],
    ['rule 2 comes before rule 5: merged', adoStory('IDLE-R2C', { status: 'merged', required: ['Release'] }), 'PR merged, waiting for Jarvis to record it'],
    ['rule 2 comes before rule 5: closed', adoStory('IDLE-R2D', { status: 'closed', required: ['Release'] }), 'PR closed without merge'],
    ['rule 3 comes before rule 5', adoStory('IDLE-R3B', { status: 'failed', required: ['Release'] }), 'CI failed on ' + AZ_SHORT],
    ['rule 3: failed', adoStory('IDLE-R3', { status: 'failed' }), 'CI failed on ' + AZ_SHORT],
    ['rule 4: running', adoStory('IDLE-R4', { status: 'running' }), 'checks running on ' + AZ_SHORT],
    ['rule 4 comes before rule 5', adoStory('IDLE-R4B', { status: 'running', required: ['Release'], runs: [passedOn('Release')] }), 'checks running on ' + AZ_SHORT],
    ['rule 5: no run', adoStory('IDLE-R5A', { status: 'no-checks', required: ['Release'] }), 'no run of Release on ' + AZ_SHORT],
    ['rule 5: a run on an earlier head only', adoStory('IDLE-R5A2', { status: 'no-checks', required: ['Release'], runs: [passedOn('Release', AZ_OTHER_HEAD)] }), 'no run of Release on ' + AZ_SHORT],
    ['rule 5: failed', adoStory('IDLE-R5B', { status: 'no-checks', required: ['Release'], runs: [{ name: 'Release', head: AZ_HEAD, result: 'failed' }] }), 'Release failed on ' + AZ_SHORT],
    ['rule 5: running', adoStory('IDLE-R5C', { status: 'passed', required: ['Release'], runs: [{ name: 'Release', head: AZ_HEAD, result: 'running' }] }), 'Release running on ' + AZ_SHORT],
    ['rule 5: the first name without a passed run', adoStory('IDLE-R5D', { status: 'no-checks', required: ['Release', 'Smoke'], runs: [passedOn('Release')] }), 'no run of Smoke on ' + AZ_SHORT],
    ['rule 5 comes before rule 7', adoStory('IDLE-R5E', { status: 'passed', required: ['Release'], review: { changesRequested: ['reviewer-b'] } }), 'no run of Release on ' + AZ_SHORT],
    ['rule 6: no checks, no list', adoStory('IDLE-R6', { status: 'no-checks' }), 'no checks reported on ' + AZ_SHORT],
    ['rule 6 comes before rule 7', adoStory('IDLE-R6B', { status: 'no-checks', review: { changesRequested: ['reviewer-b'], unresolved: 2 } }), 'no checks reported on ' + AZ_SHORT],
    ['rule 7: changes requested', adoStory('IDLE-R7', { review: { changesRequested: ['reviewer-b'], unresolved: 2 } }), 'changes requested by reviewer-b'],
    ['rule 8: one thread', adoStory('IDLE-R8A', { review: { unresolved: 1 } }), '1 unresolved review thread'],
    ['rule 8: three threads', adoStory('IDLE-R8B', { review: { unresolved: 3 } }), '3 unresolved review threads'],
    ['rule 9: no list', adoStory('IDLE-R9A'), 'checks passed on ' + AZ_SHORT + ', waiting for pr-ready'],
    ['rule 9: a required list', adoStory('IDLE-R9B', { status: 'no-checks', required: ['Release'], runs: [passedOn('Release')] }), 'Release passed on ' + AZ_SHORT + ', waiting for pr-ready'],
  ];
  for (const [label, story, words] of cases) {
    const text = idleText(story);
    assert.ok(text.includes('Idle · ' + words + 'PR'), label + ': the card says: ' + text);
    assert.ok(!text.includes('waiting on pipeline checks'), label + ': the card still says the fixed reason');
  }
});

test('ADOPIPE-1 criterion 10: a ci card whose PR conflicts keeps its own idle line', () => {
  const story = adoStory('IDLE-CONF', { status: 'no-checks', required: ['Release'] });
  story.prObservation.merge = 'conflicting';
  const text = idleText(story);
  assert.ok(text.includes('waiting for Jarvis to send it back to build'), text);
  assert.ok(!text.includes('no run of Release'), text);
});

test('ADOPIPE-1 criterion 10: only a ci card changes its idle line', () => {
  show([{ ...adoStory('IDLE-MRG'), phase: 'merge', readyHead: AZ_HEAD }]);
  assert.ok(boardCard('IDLE-MRG').textContent.includes('Idle · waiting on reviewer approval and merge'));
});

const requiredRow = async story => {
  await detailRows(story);
  const dl = walk(ids.get('detail-body')).filter(node => node.classes?.().includes('row'));
  return { cell: dl.find(node => node.children[0].textContent === 'Required pipelines')?.children[1] };
};

test('ADOPIPE-1 criterion 11: the detail panel lists each required pipeline with its run on the observed head', async () => {
  const story = adoStory('DET-1', {
    status: 'no-checks', required: ['Release', 'Smoke'],
    runs: [
      { name: 'Release', head: AZ_OTHER_HEAD, result: 'failed', id: '60', url: 'https://dev.azure.com/org/Proj/_build/results?buildId=60' },
      { name: 'Release', head: AZ_HEAD, result: 'passed', id: '77' },
      { name: 'Smoke', head: AZ_OTHER_HEAD, result: 'passed', id: '61' },
    ],
  });
  const { cell } = await requiredRow(story);
  assert.ok(cell, 'the detail panel has no Required pipelines row');
  assert.ok(cell.textContent.includes('Release: passed · run 77 on ' + AZ_SHORT + ' · '), cell.textContent);
  const smoke = walk(cell).filter(node => node.tag === 'div' && node.textContent.startsWith('Smoke:'));
  assert.deepEqual(smoke.map(node => node.textContent), ['Smoke: no run on ' + AZ_SHORT], cell.textContent);
  assert.ok(!cell.textContent.includes('run 60') && !cell.textContent.includes('run 61'), 'a run on an earlier head is listed: ' + cell.textContent);
  const links = walk(cell).filter(node => node.tag === 'a');
  assert.deepEqual(links.map(node => node.attributes.href), [RUN_LINK], 'the row links the run on the observed head only');
});

test('ADOPIPE-1 criterion 11: a failed or running run is listed with its result, and the newest run on the head is shown', async () => {
  const story = adoStory('DET-2', { status: 'passed', required: ['Release'], runs: [
    { name: 'Release', head: AZ_HEAD, result: 'running', id: '80' },
  ] });
  const { cell } = await requiredRow(story);
  assert.ok(cell.textContent.includes('Release: running · run 80 on ' + AZ_SHORT + ' · '), cell.textContent);
  const { cell: newest } = await requiredRow(adoStory('DET-2C', { status: 'passed', required: ['Release'], runs: [
    { name: 'Release', head: AZ_HEAD, result: 'passed', id: '90' },
    { name: 'Release', head: AZ_HEAD, result: 'failed', id: '91' },
  ] }));
  assert.ok(newest.textContent.includes('Release: failed · run 91 on ' + AZ_SHORT + ' · '), newest.textContent);
  assert.ok(!newest.textContent.includes('run 90'), newest.textContent);
  const { cell: failed } = await requiredRow(adoStory('DET-2B', { status: 'passed', required: ['Release'], runs: [{ name: 'Release', head: AZ_HEAD, result: 'failed', id: '81' }] }));
  assert.ok(failed.textContent.includes('Release: failed · run 81 on ' + AZ_SHORT + ' · '), failed.textContent);
});

test('ADOPIPE-1 criterion 11: before an observation the row says there is no observed head yet', async () => {
  const { cell } = await requiredRow(adoStory('DET-3', { observed: false, required: ['Release'] }));
  assert.ok(cell, 'the detail panel has no Required pipelines row');
  assert.ok(cell.textContent.includes('Release: no observed head yet'), cell.textContent);
});

test('ADOPIPE-1 criterion 11: a story with no required list has no Required pipelines row, and keeps its Pipeline run row', async () => {
  const story = { ...adoStory('DET-4'), pipeline: RUN_LINK };
  const rows = await detailRows(story);
  assert.ok(!('Required pipelines' in rows), 'the row shows without a required list');
  assert.equal(rows['Pipeline run'], RUN_LINK);
  const listed = await detailRows({ ...adoStory('DET-5', { required: ['Release'] }), pipeline: RUN_LINK });
  assert.equal(listed['Pipeline run'], RUN_LINK);
  assert.ok('Required pipelines' in listed);
});

test('ADOPIPE-1 criterion 10: two reviewers requesting changes are both named, separated by a comma and a space', () => {
  const text = idleText(adoStory('IDLE-TWO', { review: { changesRequested: ['reviewer-a', 'reviewer-b'] } }));
  assert.ok(text.includes('Idle · changes requested by reviewer-a, reviewer-b'), text);
});

test('ADOPIPE-1 criterion 10: two required pipelines that passed are both named, separated by a comma and a space', () => {
  const text = idleText(adoStory('IDLE-BOTH', { status: 'no-checks', required: ['Release', 'Smoke'], runs: [passedOn('Release'), passedOn('Smoke')] }));
  assert.ok(text.includes('Idle · Release, Smoke passed on ' + AZ_SHORT + ', waiting for pr-ready'), text);
});

test('ADOPIPE-1 criterion 10: a passed or no-checks observation with no review object still renders its idle line', () => {
  for (const [id, status, required, runs, words] of [
    ['IDLE-NR1', 'passed', undefined, undefined, 'checks passed on ' + AZ_SHORT + ', waiting for pr-ready'],
    ['IDLE-NR2', 'no-checks', ['Release'], [passedOn('Release')], 'Release passed on ' + AZ_SHORT + ', waiting for pr-ready'],
  ]) {
    const story = adoStory(id, { status, required, runs });
    delete story.prObservation.review;
    assert.ok(idleText(story).includes('Idle · ' + words), id);
  }
});

test('ADOPIPE-1 criterion 11: the required pipelines row opens each run link in a new tab', async () => {
  const { cell } = await requiredRow(adoStory('DET-TAB', { status: 'no-checks', required: ['Release'], runs: [{ ...passedOn('Release'), id: '77' }] }));
  const links = walk(cell).filter(node => node.tag === 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].attributes.href, RUN_LINK);
  assert.equal(links[0].attributes.target, '_blank');
});

test('ADOPIPE-1 criterion 11: each required run link reads "link" and opens with rel noopener', async () => {
  const { cell } = await requiredRow(adoStory('DET-REL', { status: 'no-checks', required: ['Release'], runs: [{ ...passedOn('Release'), id: '77' }] }));
  const links = walk(cell).filter(node => node.tag === 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].textContent, 'link');
  assert.equal(links[0].attributes.rel, 'noopener');
});

const DEMO_REASON = 'The board filter hides the other stories’ events here too. Clear it to see them.';
const feedEvent = (seq, detail) => ({ seq, at: now(), type: 'activity', phase: 'building', detail });
const feeds = (story, seq) => ({ ...story, events: [feedEvent(seq, story.id + ' event')] });
const feedIds = () => [...new Set(walk(ids.get('feed')).filter(node => node.classes?.().includes('feed-id')).map(node => node.textContent))].sort();
const feedBadge = () => ({ hidden: ids.get('feed-filtered').hidden, title: ids.get('feed-filtered').title });
const pickRepository = value => ids.get('repo-filter').listeners.change.forEach(listener => listener({ target: { value } }));
const typeKeyword = value => ids.get('feed-keyword').listeners.input.forEach(listener => listener({ target: { value } }));
const demoQuestion = { id: 'demo-q', prompt: 'Which one?', options: ['One', 'Two'], recommended: 0 };
const runningTurn = { pid: 1, log: 'x.log', at: now() };
const endedTurn = { outcome: 'ended', at: now(), code: 0 };
const crewLine = role => walk(tile(role)).find(node => node.tag === 'em').textContent;
const needsTiles = () => ['approver', 'planner', 'tester', 'implementer', 'reviewer', 'watcher', 'coordinator'].filter(role => tile(role)?.classes().includes('needs'));
const demoAsking = (id, extra = {}) => ({ ...base, id, repo: 'acme/one', phase: 'planning', questions: [demoQuestion], ...extra });
const demoBuilding = (id, extra = {}) => ({ ...base, id, repo: 'acme/one', phase: 'building', worker: { id: 'w-' + id, role: 'implementer', session: 's-' + id, turn: runningTurn }, ...extra });

test('DEMOUI-1 criterion 1: opening a waiting card leaves the live feed showing every story and shows no filtered badge', () => {
  closeWaiting();
  try {
    show([feeds(demoAsking('LUMEN-12'), 9101), feeds(demoBuilding('LUMEN-13'), 9102)]);
    assert.deepEqual(feedIds(), ['LUMEN-12', 'LUMEN-13'], 'the feed before the click');
    press(boardCard('LUMEN-12'));
    assertOnBoard('after clicking the card');
    assert.deepEqual(feedIds(), ['LUMEN-12', 'LUMEN-13'], 'the feed after the click');
    assert.deepEqual(feedBadge(), { hidden: true, title: '' }, 'the filtered badge after the click');
  } finally {
    closeWaiting();
  }
});

const inboxRoutes = [
  ['the waiting stat', () => pressWaitingStat()],
  ['the Fury tile', () => press(tile('approver'))],
  ['the tray Open inbox button', () => press(inboxButton('Open inbox'))],
  ['a tray row', () => press(rowFor('LUMEN-22'))],
];
for (const [route, open] of inboxRoutes) {
  test('DEMOUI-1 criterion 2: opening the inbox from ' + route + ' leaves the live feed showing every story', () => {
    closeWaiting();
    try {
      show([feeds(demoAsking('LUMEN-22'), 9111), feeds(demoBuilding('LUMEN-23'), 9112)]);
      open();
      assertInInbox('after ' + route);
      assert.deepEqual(feedIds(), ['LUMEN-22', 'LUMEN-23'], 'the feed after ' + route);
      assert.deepEqual(feedBadge(), { hidden: true, title: '' }, 'the filtered badge after ' + route);
    } finally {
      closeWaiting();
    }
  });
}

test('DEMOUI-1 criterion 2: clicking a desktop notification opens the inbox and leaves the live feed showing every story', () => {
  closeWaiting();
  try {
    show([]);
    notices.length = 0;
    show([feeds(demoAsking('LUMEN-32'), 9121), feeds(demoBuilding('LUMEN-33'), 9122)]);
    const [notice] = noticesFor('LUMEN-32');
    assert.ok(notice, 'no notification for LUMEN-32');
    notice.onclick();
    assertInInbox('after the notification click');
    assert.deepEqual(feedIds(), ['LUMEN-32', 'LUMEN-33'], 'the feed after the notification click');
    assert.deepEqual(feedBadge(), { hidden: true, title: '' }, 'the filtered badge after the notification click');
  } finally {
    closeWaiting();
  }
});

test('DEMOUI-1 criterion 3: with the inbox open, picking a repository narrows the feed to that repository and shows the badge', () => {
  const a = feeds(demoAsking('REPA-1', { repo: 'acme/one' }), 9131);
  const b = feeds(demoBuilding('REPB-1', { repo: 'acme/one' }), 9132);
  const c = feeds(demoAsking('REPC-1', { repo: 'acme/two' }), 9133);
  closeWaiting();
  try {
    show([a, b, c]);
    openWaiting();
    assertInInbox('after opening the inbox');
    assert.deepEqual(feedIds(), ['REPA-1', 'REPB-1', 'REPC-1'], 'the feed before picking a repository');
    pickRepository('acme/one');
    assert.deepEqual(feedIds(), ['REPA-1', 'REPB-1'], 'the feed after picking acme/one');
    assert.deepEqual(feedBadge(), { hidden: false, title: DEMO_REASON });
  } finally {
    pickRepository('');
    closeWaiting();
  }
});

test('DEMOUI-1 criterion 3: with the inbox open, a feed keyword or a picked story ID still shows the filtered badge', () => {
  closeWaiting();
  try {
    show([feeds(demoAsking('KEYA-1'), 9141), feeds(demoBuilding('KEYB-1'), 9142)]);
    openWaiting();
    typeKeyword('KEYB-1');
    assert.deepEqual(feedIds(), ['KEYB-1'], 'the feed after the keyword');
    assert.equal(ids.get('feed-filtered').hidden, false, 'the badge after the keyword');
    typeKeyword('');
    assert.equal(ids.get('feed-filtered').hidden, true, 'the badge after clearing the keyword');
    const pick = walk(ids.get('feed')).find(node => node.classes?.().includes('feed-id') && node.textContent === 'KEYA-1');
    pick.listeners.click.forEach(listener => listener({ stopPropagation() {} }));
    assert.deepEqual(feedIds(), ['KEYA-1'], 'the feed after picking the story');
    assert.equal(ids.get('feed-filtered').hidden, false, 'the badge after picking the story');
    ids.get('feed-story-clear').listeners.click.forEach(listener => listener({}));
    assert.equal(ids.get('feed-filtered').hidden, true, 'the badge after clearing the story');
  } finally {
    typeKeyword('');
    closeWaiting();
  }
});

test('DEMOUI-1 criterion 4: a click on a crew tile other than Fury still narrows the feed and shows the badge with the reason', () => {
  show([feeds(demoAsking('TILEA-1'), 9151), feeds(demoBuilding('TILEB-1'), 9152)]);
  press(tile('implementer'));
  try {
    assert.deepEqual(feedIds(), ['TILEB-1']);
    assert.deepEqual(feedBadge(), { hidden: false, title: DEMO_REASON });
  } finally {
    press(tile('implementer'));
  }
  assert.deepEqual(feedIds(), ['TILEA-1', 'TILEB-1']);
});

test('DEMOUI-1 criteria 6 and 12: in a question round Fury lists the story and glows, the planner tile says waiting on you, the header agrees', () => {
  for (const [what, worker] of [['turn ended', { id: 'w-q', role: 'planner', session: 's-q', lastTurn: endedTurn }], ['turn running', { id: 'w-q', role: 'planner', session: 's-q', turn: runningTurn }]]) {
    show([{ ...base, id: 'QRND-1', repo: 'acme/one', phase: 'planning', worker, questions: [demoQuestion] }]);
    assert.equal(tileState('approver'), 'needs', what);
    assert.equal(crewLine('approver'), 'QRND-1', what + ': Fury');
    assert.equal(tileState('planner'), 'queued', what);
    assert.equal(crewLine('planner'), 'QRND-1 · waiting on you', what + ': planner');
    assert.equal(ids.get('stat-agents').textContent, '0', what);
    assert.equal(ids.get('stat-waiting').textContent, '1', what);
    assert.deepEqual(needsTiles(), ['approver'], what + ': only Fury is amber');
  }
});

test('DEMOUI-1 criterion 8: a blocked story with a running turn says blocked on its role tile', () => {
  show([demoBuilding('BLKD-1', { blocked: true })]);
  assert.equal(tileState('implementer'), 'queued');
  assert.equal(crewLine('implementer'), 'BLKD-1 · blocked');
  assert.equal(ids.get('stat-agents').textContent, '0');
  assert.deepEqual(needsTiles(), []);
});

test('DEMOUI-1 criterion 9: a tile holding a running story and then a waiting one is busy and the waiting story carries the suffix', () => {
  show([demoBuilding('MIXR-1'), demoBuilding('MIXW-1', { worker: { id: 'w-mixw', role: 'implementer', session: 's', lastTurn: endedTurn }, questions: [demoQuestion] })]);
  assert.equal(tileState('implementer'), 'busy');
  assert.equal(crewLine('implementer'), 'MIXR-1, MIXW-1 · waiting on you');
  assert.equal(ids.get('stat-agents').textContent, '1');
  assert.deepEqual(needsTiles(), ['approver']);
});

test('DEMOUI-1 decision 6: blocked beats waiting on you beats not running, per story', () => {
  const worker = { id: 'w-six', role: 'implementer', session: 's', lastTurn: endedTurn };
  show([
    { ...base, id: 'SIXA-1', phase: 'building', worker, blocked: true, questions: [demoQuestion] },
    { ...base, id: 'SIXB-1', phase: 'building', worker, questions: [demoQuestion] },
    { ...base, id: 'SIXC-1', phase: 'building', worker },
  ]);
  assert.equal(crewLine('implementer'), 'SIXA-1 · blocked, SIXB-1 · waiting on you, SIXC-1 · not running');
});

test('DEMOUI-1 decision 6: a story Jarvis is checking keeps its bare ID and one waiting on Jarvis keeps not running', () => {
  show([hold.checking, hold.waiting]);
  assert.equal(crewLine('coordinator'), 'JCHK-1, JWAI-1 · not running');
});

test('DEMOUI-1 criterion 10: Fury lists every story the waiting stat counts, each once', () => {
  const planned = { ...base, id: 'FURY-P', repo: 'acme/one', phase: 'planning', worker: { id: 'w-fury', role: 'planner', session: 's', lastTurn: endedTurn }, questions: [demoQuestion] };
  const closed = { ...base, id: 'FURY-C', repo: 'acme/one', phase: 'closed', questions: [{ ...jarvisNotice }] };
  const plan = { ...base, id: 'FURY-A', repo: 'acme/one', phase: 'approval', plan: 'The plan.' };
  show([planned, closed, plan]);
  assert.equal(ids.get('stat-waiting').textContent, '3');
  assert.equal(tileState('approver'), 'needs');
  assert.deepEqual(crewLine('approver').split(', ').sort(), ['FURY-A', 'FURY-C', 'FURY-P']);
  assert.deepEqual(needsTiles(), ['approver']);
});

test('DEMOUI-1 criterion 10: a blocked before-and-after choice Jarvis holds stays on Fury although the waiting stat does not count it', () => {
  show([{ ...base, id: 'HELD-1', phase: 'comparison-choice', blocked: true, waitingOnJarvis: waitingFor }]);
  assert.equal(ids.get('stat-waiting').textContent, '0');
  assert.equal(crewLine('approver'), 'HELD-1');
});

test('a decision in the story window has no Details link, and its plan is not cut short', async () => {
  await detailRows({ ...base, id: 'WINP-1', phase: 'approval', plan: 'The plan.' });
  const [card] = windowDecisions();
  assert.ok(!walk(card).some(node => node.tag === 'button' && node.textContent === 'Details'));
  assert.deepEqual(walk(card).filter(node => node.tag === 'button').map(node => node.textContent), ['Approve plan', 'Read, comment or request changes']);
  const plans = walk(ids.get('detail-body')).filter(node => node.classes?.().includes('md'));
  assert.equal(plans.length, 1, 'the plan shows once');
  assert.ok(!plans[0].classes().includes('scroll'));
});

test('picking an option in the story window marks it there', async () => {
  const story = { ...base, id: 'WINQ-1', phase: 'planning', questions: [waitingQuestion] };
  await detailRows(story);
  const option = () => walk(windowDecisions()[0]).filter(node => node.tag === 'button' && node.attributes['aria-pressed'] !== undefined);
  assert.deepEqual(option().map(node => node.getAttribute('aria-pressed')), ['false', 'false']);
  press(option()[1]);
  assert.deepEqual(option().map(node => node.getAttribute('aria-pressed')), ['false', 'true']);
  press(option()[1]);
});

test('an open story window follows the story to its next stage and drops the answered decision', async () => {
  const story = { ...base, id: 'WINF-1', phase: 'approval', plan: 'The plan.' };
  await detailRows(story);
  assert.equal(windowDecisions().length, 1);
  const current = () => walk(ids.get('detail-body')).find(node => node.classes?.().includes('stage') && node.attributes['aria-current'] !== undefined).querySelector('.stage-name').textContent;
  assert.equal(current(), 'Plan');
  show([{ ...story, phase: 'testing' }]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(current(), meta.phases.testing[1]);
  assert.deepEqual(windowDecisions(), []);
  assert.equal(document.getElementById('detail').querySelector('.win-title').textContent, 'WINF-1 · ' + meta.phases.testing[1]);
});

test('the workflow is visible on the story and approval cards', () => {
  show([{ ...base, id: 'FLOW-1', phase: 'approval', plan: 'Change', mode: 'strict' }]);
  assert.match(ids.get('board').textContent, /FLOW-1 · Strict/);
  inFocus(() => assert.match(ids.get('decisions').textContent, /plan approval · Strict/));
});

const runOf = (name, run = 1) => 'https://github.com/acme/widgets/actions/runs/' + run + '/' + name;
const failedCheck = (name, run = 1, extra = {}) => ({ name, url: runOf(name, run), state: 'failed', ...extra });
const followed = (id, checks, extra = {}) => ({ ...base, id, repo: 'acme/one', phase: 'retro', mergedChecks: { head: 'c'.repeat(40), mergedAt: now(), read: true, checks }, ...extra });
const scopeAsked = { questions: [{ id: 'scope', prompt: 'Which rows?', options: ['All', 'Selected'], recommended: 0 }] };
const planReady = 'The plan is ready for your approval.';
const decisionText = (id, needs) => [id + ' is waiting on you', 'A story\n' + needs];
const failureText = (id, ...names) => decisionText(id, 'Failed after the merge: ' + names.join(', '));
const raised = (...frames) => {
  notices.length = 0;
  for (const frame of frames) show(frame);
  return notices.map(notice => [notice.title, notice.options.body]);
};
const assertFailureTag = (notice, id) => {
  assert.equal(typeof notice.options.tag, 'string', 'the failed-check notification has no tag');
  assert.notEqual(notice.options.tag, id, 'the failed-check notification has the decision tag, so one replaces the other');
};

test('RETRO-46: a check failing on a story with an open question notifies the failure under its own tag and does not re-fire the decision', () => {
  const id = 'FAILQ-1';
  show([]);
  assert.deepEqual(raised([followed(id, [], scopeAsked)]), [decisionText(id, 'Which rows?')]);
  assert.equal(notices[0].options.tag, id);
  assert.deepEqual(raised([followed(id, [failedCheck('windows')], scopeAsked)]), [failureText(id, 'windows')]);
  assertFailureTag(notices[0], id);
});

test('RETRO-46: a check failing on a story waiting for plan approval notifies the failure under its own tag and does not re-fire the approval', () => {
  const id = 'FAILP-1';
  const approval = { phase: 'approval' };
  show([]);
  assert.deepEqual(raised([followed(id, [], approval)]), [decisionText(id, planReady)]);
  assert.deepEqual(raised([followed(id, [failedCheck('windows')], approval)]), [failureText(id, 'windows')]);
  assertFailureTag(notices[0], id);
});

test('RETRO-46: a question and a failed check that appear together raise both notifications', () => {
  const id = 'FAILB-1';
  show([]);
  assert.deepEqual(raised([followed(id, [failedCheck('windows')], scopeAsked)]).sort(), [failureText(id, 'windows'), decisionText(id, 'Which rows?')].sort());
  const [first, second] = notices.map(notice => notice.options.tag);
  assert.notEqual(first, second);
});

test('RETRO-46: a phase change does not repeat the notification for an unchanged unseen failure', () => {
  const id = 'FAILH-1';
  const checks = [failedCheck('windows')];
  show([]);
  assert.deepEqual(raised(...['retro', 'lessons', 'closed'].map(phase => [followed(id, checks, { phase })])), [failureText(id, 'windows')]);
});

test('RETRO-46: a new run of the same failed check notifies again', () => {
  const id = 'FAILR-1';
  show([]);
  raised([followed(id, [failedCheck('windows', 1)], scopeAsked)]);
  assert.deepEqual(raised([followed(id, [failedCheck('windows', 2)], scopeAsked)]), [failureText(id, 'windows')]);
  assertFailureTag(notices[0], id);
});

test('RETRO-46: a later failure on a story with an unseen one lists both names', () => {
  const id = 'FAILT-1';
  show([]);
  raised([followed(id, [failedCheck('windows')], scopeAsked)]);
  assert.deepEqual(raised([followed(id, [failedCheck('windows'), failedCheck('ubuntu')], scopeAsked)]), [failureText(id, 'windows', 'ubuntu')]);
  assertFailureTag(notices[0], id);
});

test('RETRO-46: a story with only failed checks gets one notification, under a tag of its own', () => {
  const ids = ['FAILO-1', 'FAILO-2'];
  show([]);
  assert.deepEqual(raised(ids.map(id => followed(id, [failedCheck('windows')], { phase: 'closed' }))), ids.map(id => failureText(id, 'windows')));
  notices.forEach((notice, index) => assertFailureTag(notice, ids[index]));
  assert.notEqual(notices[0].options.tag, notices[1].options.tag, 'one story replaces the failed-check notification of another');
});

test('RETRO-46: marking a failure Seen raises no notification, for the checks or for the decision', () => {
  const windows = failedCheck('windows');
  const ubuntu = failedCheck('ubuntu');
  const seen = check => ({ ...check, seen: true });
  for (const [id, extra] of [['FAILS-1', {}], ['FAILS-2', scopeAsked]]) {
    show([]);
    raised([followed(id, [windows, ubuntu], extra)]);
    assert.deepEqual(raised([followed(id, [seen(windows), ubuntu], extra)]), [], id + ': one of two seen');
    assert.deepEqual(raised([followed(id, [seen(windows), seen(ubuntu)], extra)]), [], id + ': both seen');
  }
});

test('RETRO-46: a decision that appears on a story with an unseen failure notifies only the decision, with its own text', () => {
  for (const [id, extra, needs] of [
    ['FAILA-1', scopeAsked, 'Which rows?'],
    ['FAILA-2', { phase: 'approval' }, planReady],
    ['FAILA-3', { phase: 'comparison-choice' }, 'A decision is waiting on you.'],
  ]) {
    const checks = [failedCheck('windows')];
    show([]);
    raised([followed(id, checks, { phase: 'retro' })]);
    assert.deepEqual(raised([followed(id, checks, extra)]), [decisionText(id, needs)], id);
    assert.equal(notices[0].options.tag, id);
  }
});

test('RETRO-46: a Jarvis notice that appears on a closed story notifies once', () => {
  const id = 'FAILC-1';
  const closed = { ...base, id, phase: 'closed' };
  show([]);
  show([closed]);
  assert.deepEqual(raised([{ ...closed, questions: [{ id: 'action-jarvis-5', prompt: 'Jarvis failed.', options: ['Seen'], recommended: 0 }] }]), [decisionText(id, 'Jarvis failed.')]);
});

const askedWith = (id, ...questions) => followed(id, [], { questions: questions.map(([questionId, prompt]) => ({ id: questionId, prompt, options: ['Yes', 'No'], recommended: 0 })) });

test('RETRO-46: a different question on a story that stays waiting notifies again', () => {
  const id = 'FAILN-1';
  show([]);
  raised([askedWith(id, ['first', 'Keep the rows?'])]);
  assert.deepEqual(raised([askedWith(id, ['second', 'Drop the rows?'])]), [decisionText(id, 'Drop the rows?')]);
});

test('RETRO-46: question ids that differ only in where they split notify again', () => {
  const id = 'FAILN-2';
  show([]);
  raised([askedWith(id, ['a', 'Keep the rows?'], ['bc', 'Keep the columns?'])]);
  assert.deepEqual(raised([askedWith(id, ['ab', 'Drop the rows?'], ['c', 'Drop the columns?'])]), [decisionText(id, 'Drop the rows?')]);
});

test('RETRO-46: two checks that fail at once on one story raise one notification listing both names', () => {
  const id = 'FAILD-1';
  show([]);
  assert.deepEqual(raised([followed(id, [failedCheck('windows'), failedCheck('ubuntu')], { phase: 'closed' })]), [failureText(id, 'windows', 'ubuntu')]);
  assertFailureTag(notices[0], id);
});
