import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the question-card browser test did not run.';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const prompt = [
  'Which docs should change with the fix?',
  '',
  '1. First **bold** step',
  '2. Second step with `code`',
  '',
  '- bullet one',
  '- bullet two',
  '',
  '(a) lettered one',
  '(b) lettered two',
  '',
  '<img src=x onerror="window.__pwned=1"> and <script>window.__pwned=1</script>',
  '[bad](javascript:window.__pwned=1)',
].join('\n');

const readPrompt = `(() => {
  const group = document.querySelector('GROUP');
  const id = group?.getAttribute('aria-labelledby');
  const block = id ? document.getElementById(id) : null;
  if (!block) return { found: false, id };
  const tags = selector => block.querySelectorAll(selector).length;
  const lettered = [...block.querySelectorAll('p')].find(p => p.textContent.includes('(a) lettered one'));
  return {
    found: true,
    id,
    ordered: [...block.querySelectorAll('ol > li')].map(li => li.textContent),
    bullets: [...block.querySelectorAll('ul > li')].map(li => li.textContent),
    paragraphs: tags('p'),
    strong: [...block.querySelectorAll('strong')].map(node => node.textContent),
    code: [...block.querySelectorAll('code')].map(node => node.textContent),
    letteredBreaks: lettered ? lettered.querySelectorAll('br').length : -1,
    injected: document.querySelectorAll('GROUP img, GROUP script').length,
    jsLinks: [...block.querySelectorAll('a')].filter(a => /^javascript:/i.test(a.getAttribute('href') ?? '')).length,
    pwned: window.__pwned ?? null,
    text: block.textContent,
    legend: group.tagName === 'FIELDSET' ? group.querySelectorAll('legend').length : null,
    textareaLabel: group.querySelector('textarea')?.getAttribute('aria-label') ?? null,
  };
})()`;

let root;
let browser;
let socket;
let center;
let legacy;
let legacyStore;
let nextId = 0;
const waiting = new Map();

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

async function open(url) {
  await send('Page.navigate', { url });
}

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'qfmt-browser-'));
  const home = join(root, 'home');
  process.env.AI_SDLC_HOME = home;
  const dbPath = join(root, 'console.sqlite');
  const { openStore } = await import('../mission-console/store.mjs');
  const store = openStore(dbPath);
  store.record({ story: 'WEB-7', key: randomUUID(), type: 'create', title: 'Paginate the orders table', detail: 'Paginate the orders table', branch: 'story/web-7', worktree: join(root, 'work'), harness: 'Seed Harness', repo: 'example/web-app' });
  const { revision } = store.handover('WEB-7').story;
  store.record({ story: 'WEB-7', key: randomUUID(), revision, type: 'question', question: 'docs', prompt, options: ['Change all three', 'Change none'], recommended: 0 });
  store.close();

  const { start } = await import('./serve.mjs');
  center = await start({ port: await freePort(), dbPath, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });

  const { serve } = await import('../mission-console/jarvis.mjs');
  legacyStore = openStore(dbPath);
  legacy = serve(legacyStore, await freePort());
  await new Promise(resolve => legacy.once('listening', resolve));

  browser = await launchBrowser(browserPath, root, { size: '1680,1050' });
  const debugPort = browser.debugPort;
  let pages;
  for (let i = 0; i < 50 && !pages?.some(each => each.type === 'page'); i++) {
    pages = await fetch('http://127.0.0.1:' + debugPort + '/json/list').then(response => response.json(), () => null);
    if (!pages?.some(each => each.type === 'page')) await sleep(100);
  }
  const page = pages.find(each => each.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const pending = message.id && waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
    else pending.resolve(message.result);
  });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 3200, deviceScaleFactor: 1, mobile: false });
});

after(async () => {
  try { socket?.close(); } catch {}
  const leftovers = await browser?.close();
  await center?.close();
  await new Promise(resolve => legacy ? legacy.close(() => resolve()) : resolve());
  legacy?.closeAllConnections?.();
  try { legacyStore?.close(); } catch {}
  await removeRoot(root, leftovers);
});

const centerQuestion = async () => {
  await open(center.url);
  await until(`document.querySelector('#decisions h2 button.link')`, 'the Open inbox button');
  await evaluate(`document.querySelector('#decisions:not(.focus) h2 button.link')?.click()`);
  await until(`document.querySelector('.decision.grooming .question')`, 'the question card');
  return evaluate(readPrompt.replaceAll('GROUP', '.decision.grooming .question'));
};

const shows = (result, where) => {
  assert.ok(result.found, where + ': no element holds the prompt, aria-labelledby is ' + result.id);
  assert.deepEqual(result.ordered, ['First bold step', 'Second step with code'], where + ': numbered lines are not an ol');
  assert.deepEqual(result.bullets, ['bullet one', 'bullet two'], where + ': dash lines are not a ul');
  assert.ok(result.paragraphs >= 3, where + ': blank lines do not make separate paragraphs (' + result.paragraphs + ' p)');
  assert.deepEqual(result.strong, ['bold'], where + ': ** is not bold');
  assert.deepEqual(result.code, ['code'], where + ': backticks are not code');
  assert.ok(result.letteredBreaks >= 1, where + ': (a) and (b) lines run together, no br between them');
};

const safe = (result, where) => {
  assert.equal(result.injected, 0, where + ': an img or script node was created from the prompt');
  assert.equal(result.pwned, null, where + ': injected script ran');
  assert.equal(result.jsLinks, 0, where + ': a javascript: link was rendered');
  assert.ok(result.text.includes('<img src=x onerror="window.__pwned=1">'), where + ': the img text is not shown literally');
  assert.ok(result.text.includes('<script>window.__pwned=1</script>'), where + ': the script text is not shown literally');
  assert.ok(result.text.includes('[bad](javascript:window.__pwned=1)'), where + ': the javascript: link is not shown as text');
};

test('the Command Center inbox card formats the prompt as lists, paragraphs and line breaks', { skip }, async () => {
  const result = await centerQuestion();
  shows(result, 'inbox card');
});

test('the Command Center inbox card shows injected HTML and a javascript: link as text, and the group is labelled by the prompt', { skip }, async () => {
  const result = await centerQuestion();
  assert.ok(result.found, 'no element holds the prompt, aria-labelledby is ' + result.id);
  assert.match(result.id, /^q-WEB-7-docs$/);
  const holder = await evaluate(`document.getElementById(document.querySelector('.decision.grooming .question').getAttribute('aria-labelledby')).tagName`);
  assert.equal(holder, 'DIV', 'the prompt block is a ' + holder + ', a p cannot hold lists');
  safe(result, 'inbox card');
});

test('the legacy Mission Console question form formats the prompt, has no legend and is labelled by the prompt block', { skip }, async () => {
  await open('http://127.0.0.1:' + legacy.address().port + '/');
  await until(`document.querySelector('#questions fieldset')`, 'the legacy question form');
  const result = await evaluate(readPrompt.replaceAll('GROUP', '#questions fieldset'));
  assert.equal(result.id, 'prompt-WEB-7-docs', 'the legacy prompt id must carry the story id and the question id');
  shows(result, 'legacy form');
  safe(result, 'legacy form');
  assert.equal(result.legend, 0, 'the fieldset still has a legend');
  assert.ok(result.textareaLabel?.includes('Which docs should change with the fix?'), 'the textarea lost its aria-label: ' + result.textareaLabel);
});

test('the legacy prompt block carries the md class and the Command Center prompt block carries md and q-prompt', { skip }, async () => {
  await open('http://127.0.0.1:' + legacy.address().port + '/');
  await until(`document.querySelector('#questions fieldset')`, 'the legacy question form');
  const legacyClasses = await evaluate(`document.getElementById(document.querySelector('#questions fieldset').getAttribute('aria-labelledby')).classList.value.split(' ')`);
  assert.ok(legacyClasses.includes('md'), 'legacy prompt block classes: ' + legacyClasses);
  assert.ok(legacyClasses.includes('prompt'), 'legacy prompt block classes: ' + legacyClasses);
  await centerQuestion();
  const centerClasses = await evaluate(`document.getElementById(document.querySelector('.decision.grooming .question').getAttribute('aria-labelledby')).classList.value.split(' ')`);
  assert.ok(centerClasses.includes('md'), 'Command Center prompt block classes: ' + centerClasses);
  assert.ok(centerClasses.includes('q-prompt'), 'Command Center prompt block classes: ' + centerClasses);
});

test('the legacy Mission Console renders task list checkboxes disabled with only the done one checked, and two questions get their own prompt ids', { skip }, async () => {
  const { openStore } = await import('../mission-console/store.mjs');
  const { serve } = await import('../mission-console/jarvis.mjs');
  const dbPath = join(root, 'two-questions.sqlite');
  const store = openStore(dbPath);
  const server = serve(store, await freePort());
  try {
    await new Promise(resolve => server.once('listening', resolve));
    store.record({ story: 'WEB-8', key: randomUUID(), type: 'create', title: 'Two questions', detail: 'Two questions', branch: 'story/web-8', worktree: join(root, 'work8'), harness: 'Seed Harness', repo: 'example/web-app' });
    const first = store.handover('WEB-8').story.revision;
    store.record({ story: 'WEB-8', key: randomUUID(), revision: first, type: 'question', question: 'tasks', prompt: ['Which tasks are done?', '', '- [x] done', '- [ ] todo'].join(String.fromCharCode(10)), options: ['Yes', 'No'], recommended: 0 });
    const second = store.handover('WEB-8').story.revision;
    store.record({ story: 'WEB-8', key: randomUUID(), revision: second, type: 'question', question: 'other', prompt: 'A completely different second prompt', options: ['Yes', 'No'], recommended: 0 });
    await open('http://127.0.0.1:' + server.address().port + '/');
    await until(`document.querySelectorAll('#questions fieldset').length === 2`, 'both legacy question forms');
    const result = await evaluate(`(() => {
      const groups = [...document.querySelectorAll('#questions fieldset')];
      const boxes = [...document.querySelectorAll('#questions input[type=checkbox]')];
      return {
        ids: groups.map(group => group.getAttribute('aria-labelledby')),
        texts: groups.map(group => document.getElementById(group.getAttribute('aria-labelledby'))?.textContent ?? null),
        boxes: boxes.map(box => ({ disabled: box.hasAttribute('disabled'), checked: box.hasAttribute('checked'), disabledAttr: box.getAttribute('disabled'), checkedAttr: box.getAttribute('checked') })),
        attributeValues: [...document.querySelectorAll('#questions *')].flatMap(node => [...node.attributes].map(attribute => attribute.name + '=' + attribute.value)).filter(pair => /=(true|false)$/.test(pair)),
        attributeNames: [...document.querySelectorAll('#questions *')].flatMap(node => [...node.attributes].map(attribute => attribute.name)).filter(name => name === 'true' || name === 'false'),
      };
    })()`);
    assert.equal(result.ids.length, 2);
    assert.notEqual(result.ids[0], result.ids[1], 'both fieldsets point at the same prompt id: ' + result.ids);
    const byText = (needle) => result.texts.findIndex(each => each?.includes(needle));
    assert.ok(byText('Which tasks are done?') >= 0, 'the first prompt is not found through aria-labelledby: ' + JSON.stringify(result.texts));
    assert.ok(byText('A completely different second prompt') >= 0, 'the second prompt is not found through aria-labelledby: ' + JSON.stringify(result.texts));
    assert.notEqual(byText('Which tasks are done?'), byText('A completely different second prompt'));
    assert.equal(result.boxes.length, 2, 'expected two task checkboxes');
    assert.ok(result.boxes.every(box => box.disabled && box.disabledAttr === ''), 'every checkbox is disabled: ' + JSON.stringify(result.boxes));
    assert.deepEqual(result.boxes.map(box => box.checked), [true, false], 'exactly the done box is checked: ' + JSON.stringify(result.boxes));
    assert.equal(result.boxes[0].checkedAttr, '');
    assert.deepEqual(result.attributeValues, [], 'a boolean leaked into an attribute value');
    assert.deepEqual(result.attributeNames, []);
  } finally {
    server.close();
    server.closeAllConnections?.();
    try { store.close(); } catch {}
  }
});
