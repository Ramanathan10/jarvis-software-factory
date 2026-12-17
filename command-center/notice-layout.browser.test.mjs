import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { findBrowser, launchBrowser } from './browser-launch.mjs';
import { removeRoot } from './browser-cleanup.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const browserPath = findBrowser();
const skip = browserPath ? false : 'No Chrome or Edge was found (set CHROME_PATH to one), so the notice layout browser test did not run.';

let root;
let browser;
let socket;
let openStore;
let start;
let nextId = 0;
const waiting = new Map();
const pageErrors = [];
const centers = [];
const daemons = new Map();
const baselines = new Map();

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

const gitIn = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Factory Test', '-c', 'user.email=factory-test@example.invalid',
  '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commitIn(checkout, folder) {
  mkdirSync(join(checkout, folder), { recursive: true });
  writeFileSync(join(checkout, folder, 'file.txt'), randomUUID());
  gitIn(checkout, 'add', '-A');
  gitIn(checkout, 'commit', '-q', '-m', 'change ' + folder);
}

function originAhead(checkout, folder) {
  const base = gitIn(checkout, 'rev-parse', 'HEAD');
  commitIn(checkout, folder);
  gitIn(checkout, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitIn(checkout, 'reset', '-q', '--hard', base);
}

function seed(dbPath, stories) {
  const store = openStore(dbPath);
  try {
    for (let n = 1; n <= stories; n++) {
      const id = 'WEB-' + n;
      store.record({ story: id, key: randomUUID(), type: 'create', title: 'Story ' + id, detail: 'Story ' + id, branch: 'story/' + id.toLowerCase(), worktree: join(root, id), harness: 'Seed Harness', repo: 'example/web-app' });
    }
  } finally {
    store.close();
  }
}

const states = {
  'no notice': { profile: false, code: false },
  '#profile-problem only': { profile: true, code: false },
  '#code-notice only': { profile: false, code: true },
  'both notices': { profile: true, code: true },
};

async function daemon(name, stories) {
  const key = name + ' ' + stories;
  if (daemons.has(key)) return daemons.get(key);
  const { profile, code } = states[name];
  const folder = mkdtempSync(join(root, 'daemon-'));
  const checkout = join(folder, 'checkout');
  mkdirSync(checkout);
  gitIn(checkout, 'init', '-q', '-b', 'main');
  for (const each of ['command-center', 'mission-console', 'adapters']) commitIn(checkout, each);
  if (code) originAhead(checkout, 'adapters');
  const dbPath = join(folder, 'console.sqlite');
  seed(dbPath, stories);
  const models = profile
    ? () => { throw new Error('The profile at ' + join(folder, 'profile.json') + ' is not valid JSON: Expected double-quoted property name in JSON at position 38'); }
    : () => ({});
  const center = await start({ port: 0, dbPath, checkout, codeCheckMs: 0, models, adapters: new Map(), quietMs: 3600000, launch: async () => { throw new Error('no worker may start in a browser test'); } });
  centers.push(center);
  if (code) commitIn(checkout, 'command-center');
  const deadline = Date.now() + 15000;
  let meta;
  do {
    meta = await fetch(center.url + 'api/meta').then(response => response.json());
    if (!code || (/Restart it/.test(meta.codeNotice) && /behind origin\/main/.test(meta.codeNotice))) break;
    await sleep(100);
  } while (Date.now() < deadline);
  assert.equal(Boolean(meta.profileProblem), profile, 'profileProblem in /api/meta: ' + meta.profileProblem);
  if (code) assert.match(meta.codeNotice ?? '', /Restart it[\s\S]*\n\n[\s\S]*behind origin\/main/);
  else assert.equal(meta.codeNotice, undefined);
  daemons.set(key, center);
  return center;
}

async function measure(name, stories, { width, height }) {
  const { profile, code } = states[name];
  const center = await daemon(name, stories);
  await send('Page.navigate', { url: 'about:blank' });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: center.url });
  await until(`document.querySelector('#live-label')?.textContent === 'LIVE' && document.querySelector('#stat-active').textContent === '${stories}' && document.querySelector('#crew').children.length > 0`, 'the board');
  if (profile) await until(`!document.querySelector('#profile-problem').hidden`, '#profile-problem');
  if (code) await until(`!document.querySelector('#code-notice').hidden`, '#code-notice');
  await evaluate(`document.fonts.ready.then(() => true)`);
  await sleep(600);
  return evaluate(`(() => {
    const rect = selector => {
      const { top, bottom, left, right, height } = document.querySelector(selector).getBoundingClientRect();
      return { top, bottom, left, right, height };
    };
    const notices = ['#profile-problem', '#code-notice']
      .filter(selector => !document.querySelector(selector).hidden)
      .map(selector => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(selector));
        return { selector, ...rect(selector), text: range.getBoundingClientRect().height };
      });
    window.scrollTo(1e6, 1e6);
    const scrolled = [window.scrollX, window.scrollY];
    window.scrollTo(0, 0);
    return {
      header: rect('header.bar'), crew: rect('#crew'), main: rect('main.layout'), board: rect('.board-wrap'), feed: rect('#feed-panel'), notices,
      width: innerWidth, height: innerHeight, scrolled,
      scrollWidth: document.scrollingElement.scrollWidth, scrollHeight: document.scrollingElement.scrollHeight,
    };
  })()`);
}

function faults(now, base, wide) {
  const found = [];
  const px = value => Math.round(value * 10) / 10;
  const near = (actual, expected, what) => { if (!(Math.abs(actual - expected) <= 1)) found.push(what + ': ' + px(actual) + ', expected ' + px(expected)); };
  const holds = (condition, what) => { if (!condition) found.push(what); };
  near(now.header.height, base.header.height, 'header height');
  near(now.crew.height, base.crew.height, 'crew height');
  near(now.header.top, 0, 'header top');
  let above = now.header.bottom;
  for (const notice of now.notices) {
    holds(notice.height > 0, notice.selector + ' has no height');
    holds(notice.height <= notice.text + 32, notice.selector + ' is ' + px(notice.height) + ' tall around ' + px(notice.text) + ' of text');
    holds(notice.top >= above - 1, notice.selector + ' top ' + px(notice.top) + ' overlaps what ends at ' + px(above));
    holds(notice.bottom <= now.crew.top + 1, notice.selector + ' bottom ' + px(notice.bottom) + ' is below the crew top ' + px(now.crew.top));
    above = notice.bottom;
  }
  holds(now.crew.top >= now.header.bottom - 1, 'the crew overlaps the header');
  near(now.main.top, now.crew.bottom, 'main top against crew bottom');
  near(now.main.bottom, now.height, 'main bottom against viewport bottom');
  if (wide) {
    holds(now.feed.left >= now.board.right - 1, 'board and feed are not side by side');
    for (const [what, panel] of [['board', now.board], ['feed', now.feed]]) {
      near(panel.top, now.main.top, what + ' top against main top');
      near(panel.height, now.main.height, what + ' height against main height');
    }
  } else {
    near(now.board.top, now.main.top, 'board top against main top');
    near(now.feed.top, now.board.bottom, 'feed top against board bottom');
    near(now.feed.bottom, now.main.bottom, 'feed bottom against main bottom');
    near(now.board.height + now.feed.height, now.main.height, 'board plus feed height against main height');
  }
  holds(now.scrolled[0] === 0 && now.scrolled[1] === 0, 'the page scrolled to ' + now.scrolled.join(','));
  holds(now.scrollWidth <= now.width + 1, 'the page is ' + now.scrollWidth + ' wide in a ' + now.width + ' viewport');
  holds(now.scrollHeight <= now.height + 1, 'the page is ' + now.scrollHeight + ' tall in a ' + now.height + ' viewport');
  return found;
}

before(async () => {
  if (skip) return;
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'notice-layout-browser-'));
  process.env.AI_SDLC_HOME = join(root, 'home');
  ({ openStore } = await import('../mission-console/store.mjs'));
  ({ start } = await import('./serve.mjs'));

  browser = await launchBrowser(browserPath, root, { size: '1440,900' });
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
  await Promise.all(centers.map(center => center.close()));
  await removeRoot(root, leftovers);
});

for (const stories of [1, 30]) {
  for (const size of [{ width: 1440, height: 900 }, { width: 900, height: 800 }]) {
    const wide = size.width > 1100;
    const key = stories + ' ' + size.width;
    const baseline = async () => {
      if (!baselines.has(key)) baselines.set(key, await measure('no notice', stories, size));
      return baselines.get(key);
    };
    for (const name of Object.keys(states)) {
      test('the board layout is intact with ' + name + ', ' + stories + ' on the board, at ' + size.width + ' wide', { skip }, async () => {
        const base = await baseline();
        const now = name === 'no notice' ? base : await measure(name, stories, size);
        assert.equal(now.notices.length, Number(states[name].profile) + Number(states[name].code), 'the notices shown');
        assert.deepEqual(faults(now, base, wide), []);
      });
    }
  }
}
