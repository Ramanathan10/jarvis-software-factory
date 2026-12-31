import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the inbox focus browser test did not run.';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

let root;
let browser;
let socket;
let center;
const closing = [];
let dbPath;
let openStore;
let start;
let scenes = 0;
let nextId = 0;
const waiting = new Map();
const pageErrors = [];

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  waiting.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});

const evaluate = async expression => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

async function until(expression, what) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await evaluate(expression).catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + what);
}

function record(story, event) {
  const store = openStore(dbPath);
  try {
    const revision = event.type === 'create' ? undefined : store.handover(story).story.revision;
    store.record({ story, key: randomUUID(), revision, ...event });
  } finally {
    store.close();
  }
}

const create = id => record(id, { type: 'create', title: 'Story ' + id, detail: 'Story ' + id, branch: 'story/' + id.toLowerCase(), worktree: join(root, id), harness: 'Seed Harness', repo: 'example/web-app' });
const ask = (id, question = 'scope') => record(id, { type: 'question', question, prompt: 'Question ' + question + ' for ' + id + '?', options: ['Yes', 'No'], recommended: 0 });
const answer = (id, question = 'scope') => record(id, { type: 'answer', question, answer: 'Yes' });
const toPlanning = id => record(id, { type: 'handoff', detail: 'Scouted.' });

function workingPlan(id) {
  toPlanning(id);
  const worker = randomUUID();
  record(id, { type: 'assign-worker', key: worker, session: 'seed-' + id });
  record(id, { type: 'draft-plan', assignment: worker, detail: 'Draft plan of ' + id });
}

function toApproval(id) {
  toPlanning(id);
  record(id, { type: 'plan', comparison: true, detail: 'The plan of ' + id });
}

const box = (id, question = 'scope') => `document.querySelector('[aria-labelledby="q-${id}-${question}"] textarea')`;
const card = (id, kind = 'grooming') => `document.querySelector('.decision[data-story="${id}"][data-kind="${kind}"]')`;
const shown = () => evaluate(`[...document.querySelectorAll('#decisions .decision')].map(node => node.dataset.story + ':' + node.dataset.kind)`);

const focusState = () => evaluate(`(() => {
  const active = document.activeElement;
  return {
    tag: active?.tagName ?? null,
    question: active?.closest?.('.question')?.getAttribute('aria-labelledby') ?? null,
    value: active?.value ?? null,
    start: active?.selectionStart ?? null,
    end: active?.selectionEnd ?? null,
    direction: active?.selectionDirection ?? null,
  };
})()`);

async function arrives(expression, what) {
  await until(expression, what);
  await sleep(150);
}

function retire() {
  if (center) closing.push(center.close());
  center = null;
}

async function board(seed, { width = 1400, height = 900 } = {}) {
  await send('Page.navigate', { url: 'about:blank' });
  retire();
  dbPath = join(root, 'scene-' + ++scenes, 'console.sqlite');
  mkdirSync(join(root, 'scene-' + scenes));
  seed();
  center = await start({ port: await freePort(), dbPath, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Page.navigate', { url: center.url });
  await until(`document.querySelector('#decisions.focus .decision')`, 'the initial decision queue');
  await evaluate(`document.querySelector('#decisions h2 button.link').click()`);
  await until(`document.querySelector('#decisions h2 button.link')?.textContent === 'Open inbox'`, 'the Open inbox button');
}

async function scene(seed, size) {
  await board(seed, size);
  await evaluate(`document.querySelector('#decisions h2 button.link').click()`);
  await until(`document.querySelector('#decisions.focus .decision')`, 'the inbox cards');
  await sleep(600);
}

async function type(id, text, selection, question = 'scope') {
  await evaluate(`${box(id, question)}.focus()`);
  await send('Input.insertText', { text });
  if (selection) await evaluate(`${box(id, question)}.setSelectionRange(${selection.map(part => JSON.stringify(part)).join(', ')})`);
}

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'inbox-focus-browser-'));
  process.env.AI_SDLC_HOME = join(root, 'home');
  ({ openScoutStore: openStore } = await import('../e2e/scout-story.mjs'));
  ({ start } = await import('./serve.mjs'));

  browser = await launchBrowser(browserPath, root, { size: '1400,900' });
  const debugPort = browser.debugPort;
  let pages;
  for (let i = 0; i < 50 && !pages?.some(each => each.type === 'page'); i++) {
    pages = await fetch('http://127.0.0.1:' + debugPort + '/json/list').then(response => response.json(), () => null);
    if (!pages?.some(each => each.type === 'page')) await sleep(100);
  }
  socket = new WebSocket(pages.find(each => each.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') {
      const { exceptionDetails } = message.params;
      pageErrors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    const pending = message.id && waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
    else pending.resolve(message.result);
  });
  await send('Page.enable');
  await send('Runtime.enable');
});

afterEach(() => {
  assert.deepEqual(pageErrors.splice(0), [], 'the page threw');
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  retire();
  await Promise.all(closing);
  await removeRoot(root, leftovers);
});

test('a card landing on another story leaves focus, text and caret in the answer box being typed in', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); });
  await type('WEB-1', 'Only the inbox, not the', [9, 9]);
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  const state = await focusState();
  assert.deepEqual([state.question, state.value, state.start, state.end], ['q-WEB-1-scope', 'Only the inbox, not the', 9, 9]);
  await send('Input.insertText', { text: 'XYZ' });
  assert.equal(await evaluate(`${box('WEB-1')}.value`), 'Only the XYZinbox, not the');
});

test('a backward selection survives a rebuild with the same start, end and direction', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); });
  await type('WEB-1', 'Only the inbox, not the', [5, 12, 'backward']);
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  const state = await focusState();
  assert.deepEqual([state.question, state.start, state.end, state.direction], ['q-WEB-1-scope', 5, 12, 'backward']);
});

test('a second question on the story being typed in keeps focus in the first answer box', { skip }, async () => {
  await scene(() => { create('WEB-1'); ask('WEB-1'); });
  await type('WEB-1', 'first answer', [5, 5]);
  ask('WEB-1', 'naming');
  await arrives(box('WEB-1', 'naming'), 'the second question');
  const state = await focusState();
  assert.deepEqual([state.question, state.value, state.start, state.end], ['q-WEB-1-scope', 'first answer', 5, 5]);
});

const five = ['WEB-2', 'WEB-3', 'WEB-4', 'WEB-5', 'WEB-6'];
const seedFive = () => { create('WEB-1'); for (const id of five) { create(id); ask(id); } };
const rectOf = expression => evaluate(`(() => { const { x, y } = ${expression}.getBoundingClientRect(); return { x, y }; })()`);

async function scrollTo(id, fromTop) {
  await evaluate(`(() => {
    const tray = document.querySelector('#decisions');
    tray.scrollTop += ${box(id)}.getBoundingClientRect().top - tray.getBoundingClientRect().top - ${fromTop};
  })()`);
}

const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) <= 2, what + ' moved from ' + expected + ' to ' + actual);

for (const size of [{ width: 1000, height: 600 }, { width: 1400, height: 600 }]) {
  test('a card for a lower story id goes after the shown cards and the typed-in box stays put at ' + size.width + ' wide', { skip }, async () => {
    await scene(seedFive, size);
    await type('WEB-4', 'half an answer');
    await scrollTo('WEB-4', 150);
    const was = await rectOf(box('WEB-4'));
    assert.ok(await evaluate(`document.querySelector('#decisions').scrollTop > 0`), 'the inbox did not scroll, the test proves nothing');
    ask('WEB-1');
    await arrives(card('WEB-1'), 'the WEB-1 card');
    await sleep(500);
    const now = await rectOf(box('WEB-4'));
    near(now.x, was.x, 'the box across');
    near(now.y, was.y, 'the box down');
    assert.equal((await focusState()).question, 'q-WEB-4-scope');
    assert.deepEqual(await shown(), [...five, 'WEB-1'].map(id => id + ':grooming'));
  });
}

test('the typed-in box stays at the same height on screen when a card before it disappears', { skip }, async () => {
  const ids = ['WEB-2', 'WEB-3', 'WEB-4', 'WEB-5', 'WEB-6', 'WEB-7', 'WEB-8', 'WEB-9'];
  await scene(() => { for (const id of ids) { create(id); ask(id); } }, { width: 1000, height: 600 });
  await type('WEB-6', 'half an answer');
  await scrollTo('WEB-6', 150);
  const was = await rectOf(box('WEB-6'));
  const inTray = await evaluate(`${card('WEB-6')}.offsetTop`);
  assert.ok(await evaluate(`document.querySelector('#decisions').scrollTop`) > await evaluate(`${card('WEB-2')}.offsetHeight`) + 20, 'the inbox is not scrolled past a whole card');
  answer('WEB-2');
  await arrives(`!${card('WEB-2')}`, 'the WEB-2 card to leave');
  await sleep(500);
  assert.ok(await evaluate(`${card('WEB-6')}.offsetTop`) < inTray - 100, 'the card did not move up a row, the test proves nothing');
  near((await rectOf(box('WEB-6'))).y, was.y, 'the box down');
  assert.equal((await focusState()).question, 'q-WEB-6-scope');
});

test('shown cards keep their order through later rebuilds when no answer box has focus', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); create('WEB-3'); ask('WEB-3'); });
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  ask('WEB-1');
  await arrives(card('WEB-1'), 'the WEB-1 card');
  assert.deepEqual(await shown(), ['WEB-3:grooming', 'WEB-2:grooming', 'WEB-1:grooming']);
});

function unanswer(id) {
  const db = new DatabaseSync(dbPath);
  try {
    const story = JSON.parse(db.prepare('SELECT state FROM stories WHERE id = ?').get(id).state);
    for (const question of story.questions) delete question.answer;
    db.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(story), id);
  } finally {
    db.close();
  }
}

test('a vanished card leaves focus on no answer box and its draft returns with the question', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); ask('WEB-2'); });
  await type('WEB-1', 'kept draft');
  answer('WEB-1');
  await arrives(`!${card('WEB-1')}`, 'the WEB-1 card to leave');
  assert.notEqual((await focusState()).tag, 'TEXTAREA');
  unanswer('WEB-1');
  ask('WEB-2', 'naming');
  await until(box('WEB-1'), 'the question to be shown again');
  assert.equal(await evaluate(`${box('WEB-1')}.value`), 'kept draft');
});

test('an opened working plan stays open across a rebuild and a closed one stays closed', { skip }, async () => {
  await scene(() => {
    for (const id of ['WEB-1', 'WEB-2']) { create(id); workingPlan(id); ask(id); }
    create('WEB-3');
  });
  await evaluate(`${card('WEB-1')}.querySelector('details summary').click()`);
  ask('WEB-3');
  await arrives(card('WEB-3'), 'the WEB-3 card');
  assert.deepEqual(await evaluate(`[${card('WEB-1')}.querySelector('details').open, ${card('WEB-2')}.querySelector('details').open]`), [true, false]);
});

async function watchAnimations() {
  await evaluate(`(() => {
    window.__animations = null;
    const tray = document.querySelector('#decisions');
    new MutationObserver((changes, observer) => {
      window.__animations = Object.fromEntries([...tray.querySelectorAll('.decision')].map(node => [node.dataset.story + ':' + node.dataset.kind, node.getAnimations().length]));
      observer.disconnect();
    }).observe(tray, { childList: true });
  })()`);
}

test('only the card that just arrived fades in, also when its story already shows a plan card', { skip }, async () => {
  await scene(() => { create('WEB-1'); toApproval('WEB-1'); create('WEB-2'); ask('WEB-2'); });
  await watchAnimations();
  ask('WEB-1');
  assert.deepEqual(await until('window.__animations', 'the rebuild'), { 'WEB-2:grooming': 0, 'WEB-1:plan': 0, 'WEB-1:grooming': 1 });
  assert.deepEqual(await shown(), ['WEB-1:plan', 'WEB-2:grooming', 'WEB-1:grooming']);
});

test('the header keeps its size when the connection is lost', { skip }, async () => {
  await scene(() => { create('WEB-1'); ask('WEB-1'); }, { width: 1000, height: 600 });
  const size = () => evaluate(`[document.querySelector('.live').offsetWidth, document.querySelector('.bar').offsetHeight]`);
  await until(`document.querySelector('#live-label').textContent === 'LIVE'`, 'the live label');
  const live = await size();
  await evaluate(`(() => { const now = Date.now; let ahead = 0; Date.now = () => now() + (ahead += 10000); })()`);
  await until(`document.querySelector('#live-label').textContent === 'LOST'`, 'the lost label');
  assert.deepEqual(await size(), live);
});

test('an answer box the owner resized and scrolled keeps its height and scroll', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); });
  await type('WEB-1', Array.from({ length: 30 }, (_, line) => 'line ' + line).join('\n'));
  const was = await evaluate(`(() => {
    const area = ${box('WEB-1')};
    area.style.height = '90px';
    area.setSelectionRange(0, 0);
    area.scrollTop = 120;
    return { height: area.offsetHeight, scroll: area.scrollTop };
  })()`);
  assert.equal(was.scroll, 120);
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  assert.deepEqual(await evaluate(`({ height: ${box('WEB-1')}.offsetHeight, scroll: ${box('WEB-1')}.scrollTop })`), was);
});

test('pasting a screenshot into an answer box leaves focus and the caret where they were', { skip }, async () => {
  await scene(() => { create('WEB-1'); ask('WEB-1'); });
  await type('WEB-1', 'see this', [3, 3]);
  await evaluate(`(() => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), each => each.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
    ${box('WEB-1')}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await arrives(`document.querySelector('.shots figure')`, 'the pasted screenshot');
  const state = await focusState();
  assert.deepEqual([state.question, state.value, state.start, state.end], ['q-WEB-1-scope', 'see this', 3, 3]);
});

for (const [name, button] of [['a choice button', '.choices button'], ['a card header button', 'header button']]) {
  test('a rebuild with ' + name + ' focused does not throw or move focus into an answer box', { skip }, async () => {
    await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); });
    await evaluate(`${card('WEB-1')}.querySelector('${button}').focus()`);
    assert.equal((await focusState()).tag, 'BUTTON');
    ask('WEB-2');
    await arrives(card('WEB-2'), 'the WEB-2 card');
    assert.notEqual((await focusState()).tag, 'TEXTAREA');
  });
}

test('the inbox keeps its heading, count and Back to board button through a rebuild', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); });
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  assert.deepEqual(await evaluate(`(() => {
    const heading = document.querySelector('#decisions > h2');
    return [heading?.firstChild.textContent ?? null, heading?.querySelector('button')?.textContent ?? null];
  })()`), ['Waiting on you · 2', 'Back to board']);
});

test('a box partly scrolled off sideways in a narrow window does not move on a rebuild', { skip }, async () => {
  await scene(() => { create('WEB-1'); create('WEB-2'); ask('WEB-1'); }, { width: 360, height: 700 });
  await evaluate(`${box('WEB-1')}.focus()`);
  await evaluate(`document.querySelector('#decisions').scrollLeft = 9999`);
  const was = await rectOf(box('WEB-1'));
  assert.ok(was.x < 0, 'the box is not partly off screen, the test proves nothing');
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  near((await rectOf(box('WEB-1'))).x, was.x, 'the box across');
  assert.equal((await focusState()).question, 'q-WEB-1-scope');
});

for (const action of ['approve', 'request changes']) {
  test('a stale reader cannot ' + action + ' on a replacement, and keeps inline and overall notes', { skip }, async () => {
    const id = 'WEB-1';
    await scene(() => { create(id); toApproval(id); });
    await evaluate(`[...${card(id, 'plan')}.querySelectorAll('.send button')].at(-1).click()`);
    await until(`document.querySelector('#plan-reader[open] .commentable p')`, 'the plan dialog');
    await evaluate(`document.querySelector('#plan-body > textarea').value = 'overall note';
      document.querySelector('#plan-body .commentable p').click()`);
    await send('Input.insertText', { text: 'inline note' });
    record(id, { type: 'plan-feedback', note: 'Update it.' });
    record(id, { type: 'plan', comparison: false, detail: 'The replacement plan.' });
    await arrives(`${card(id, 'plan')}?.textContent.includes('The replacement plan.')`, 'the new plan card');
    await evaluate(`document.querySelectorAll('#plan-actions button')[${action === 'approve' ? 1 : 0}].click()`);
    await until(`document.querySelector('#plan-reader[open] .commentable')?.textContent.includes('The replacement plan.')`, 'the refreshed plan dialog');
    const notes = await evaluate(`document.querySelector('#plan-body > textarea').value`);
    assert.match(notes, /overall note/);
    assert.match(notes, /The plan of WEB-1.*inline note/);
    assert.equal(await evaluate(`fetch('/api/stories').then(response => response.json()).then(list => list[0].phase)`), 'approval');
  });
}

test('a rebuild does not move focus that is outside the inbox', { skip }, async () => {
  await scene(() => { create('WEB-1'); toApproval('WEB-1'); create('WEB-2'); });
  await evaluate(`[...${card('WEB-1', 'plan')}.querySelectorAll('.send button')].at(-1).click()`);
  await until(`document.querySelector('#plan-reader[open] #plan-body textarea')`, 'the plan dialog');
  await evaluate(`document.querySelector('#plan-body > textarea').focus()`);
  await send('Input.insertText', { text: 'overall note' });
  ask('WEB-2');
  await arrives(card('WEB-2'), 'the WEB-2 card');
  assert.equal(await evaluate(`document.activeElement === document.querySelector('#plan-body > textarea')`), true);
  assert.equal((await focusState()).value, 'overall note');
});

function toComparisonChoice(id) {
  const db = new DatabaseSync(dbPath);
  try {
    const story = JSON.parse(db.prepare('SELECT state FROM stories WHERE id = ?').get(id).state);
    story.phase = 'comparison-choice';
    db.prepare('UPDATE stories SET state = ? WHERE id = ?').run(JSON.stringify(story), id);
  } finally {
    db.close();
  }
}

const among = target => () => {
  const filler = from => { for (let i = from; i < from + 6; i++) { create('WEB-' + i); ask('WEB-' + i); } };
  filler(11);
  create('WEB-50');
  target('WEB-50');
  filler(81);
};

async function clickBoardCard(id) {
  await until(`[...document.querySelectorAll('#board article.card')].some(node => node.querySelector('.id')?.textContent === '${id}')`, 'the board card of ' + id);
  assert.equal(await evaluate(`document.querySelector('#decisions').classList.contains('focus')`), false, 'the waiting list is open before the click');
  await evaluate(`[...document.querySelectorAll('#board article.card')].find(node => node.querySelector('.id')?.textContent === '${id}').querySelector('h3').click()`);
  await until(`document.querySelector('#detail').open && document.querySelector('#detail-body .stage-decisions') !== null`, 'the story window of ' + id);
  return evaluate(`(() => {
    const cards = [...document.querySelectorAll('#detail-body .stage-decisions .decision')];
    const body = document.querySelector('#detail-body').getBoundingClientRect();
    const first = cards[0]?.getBoundingClientRect();
    return {
      window: document.querySelector('#detail').open,
      list: document.querySelector('#decisions').classList.contains('focus'),
      title: document.querySelector('#detail .win-title').textContent.split(' · ')[0],
      kinds: cards.map(each => each.dataset.kind),
      stories: [...new Set(cards.map(each => each.dataset.story))],
      links: cards.flatMap(each => [...each.querySelectorAll('button.link')].map(button => button.textContent)),
      inView: Boolean(first) && first.top >= body.top && first.top < body.bottom,
    };
  })()`);
}

for (const [what, kinds, seed] of [
  ['a plan approval card', ['plan'], toApproval],
  ['a before-and-after card', ['compare'], toComparisonChoice],
  ['a story waiting for answers and plan approval', ['grooming', 'plan'], id => { toApproval(id); ask(id); }],
]) {
  test('clicking the board card of ' + what + ' opens the story window with its ' + kinds.join(' and ') + ' decision in view and leaves the waiting list closed', { skip }, async () => {
    await board(among(seed), { width: 1000, height: 600 });
    assert.deepEqual(await clickBoardCard('WEB-50'), { window: true, list: false, title: 'WEB-50', kinds, stories: ['WEB-50'], links: [], inView: true });
  });
}

async function showTrackRows(count) {
  await until(`(() => {
    if (document.querySelectorAll('article.track').length >= ${count}) return true;
    document.querySelector('.views button[data-view="track"]')?.click();
    return false;
  })()`, 'the Track rows');
}

const stepsOf = id => `(() => {
  const row = [...document.querySelectorAll('article.track')].find(each => each.querySelector('.id')?.textContent === '${id}');
  const list = row.querySelector('ol.steps');
  const box = list.getBoundingClientRect();
  return {
    height: Math.round(list.getBoundingClientRect().height * 100) / 100,
    steps: [...list.children].map(item => {
      const rect = item.getBoundingClientRect();
      const label = item.firstElementChild;
      return { text: item.textContent, title: item.title, shown: label.clientWidth, needed: label.scrollWidth, height: Math.round(rect.height * 100) / 100, inside: rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5 && rect.top >= box.top - 0.5 && rect.bottom <= box.bottom + 0.5 };
    }),
  };
})()`;

test('the Track steps row shows the planned and skipped choice, keeps its height, keeps every step inside its row and does not cut off the mark at wide and narrow widths', { skip }, async () => {
  const seed = () => {
    for (const [id, choice] of [['STEP-1', true], ['STEP-2', false], ['STEP-3', undefined]]) {
      create(id);
      toPlanning(id);
      if (choice === undefined) ask(id);
      else {
        record(id, { type: 'plan', comparison: choice, detail: 'The plan of ' + id });
        record(id, { type: 'approve' });
      }
    }
  };
  for (const width of [1400, 700]) {
    await board(seed, { width, height: 800 });
    await showTrackRows(3);
    const rows = {};
    for (const id of ['STEP-1', 'STEP-2', 'STEP-3']) rows[id] = await evaluate(stepsOf(id));
    const indexOf = rows['STEP-1'].steps.findIndex(step => /^Verify( [✓✗])?$/.test(step.text));
    assert.ok(indexOf >= 0, 'no Verify step at ' + width + ': ' + JSON.stringify(rows['STEP-1'].steps.map(step => step.text)));
    assert.equal(rows['STEP-1'].steps[indexOf].text, 'Verify ✓');
    assert.equal(rows['STEP-1'].steps[indexOf].title, 'Verify · before & after planned');
    assert.equal(rows['STEP-2'].steps[indexOf].text, 'Verify ✗');
    assert.equal(rows['STEP-2'].steps[indexOf].title, 'Verify · before & after skipped');
    assert.deepEqual([rows['STEP-3'].steps[indexOf].text, rows['STEP-3'].steps[indexOf].title], ['Verify', 'Verify']);
    assert.ok(!/planned|skipped|✓|✗/.test(rows['STEP-3'].steps.map(step => step.text + step.title).join('|')), 'a story with no choice shows one');
    assert.ok(!/planned|skipped|✓|✗/.test(rows['STEP-1'].steps.filter((step, index) => index !== indexOf).map(step => step.text + step.title).join('|')), 'another step carries the choice');
    for (const id of ['STEP-1', 'STEP-2']) {
      const { shown, needed } = rows[id].steps[indexOf];
      assert.ok(shown > 0 && needed <= shown, id + ' mark is cut off at ' + width + ': ' + needed + 'px in ' + shown + 'px');
    }
    for (const [id, row] of Object.entries(rows)) {
      assert.equal(row.height, rows['STEP-3'].height, id + ' steps row height at ' + width);
      assert.deepEqual(row.steps.map(step => step.height), row.steps.map(() => rows['STEP-3'].steps[0].height), id + ' step heights at ' + width);
      assert.deepEqual(row.steps.filter(step => !step.inside).map(step => step.text), [], id + ' has steps outside its row at ' + width);
    }
  }
});

test('a saved layout wins over the initial decision queue', { skip }, async () => {
  await scene(() => { create('WEB-1'); ask('WEB-1'); });
  await evaluate(`document.querySelector('.views [data-view="track"]').click()`);
  await until(`!document.querySelector('#board').hidden && document.querySelector('article.track')`, 'Track from the inbox');
  await send('Page.reload');
  await until(`document.querySelector('.view-track article.track') && document.querySelector('.pending-row')`, 'restored layout');
  assert.equal(await evaluate(`document.querySelector('#board').hidden`), false);
});
