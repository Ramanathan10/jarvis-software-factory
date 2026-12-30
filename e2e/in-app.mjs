import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { createConsoleService } from '../command-center/console-service.mjs';
import { createInAppWatch } from '../command-center/in-app.mjs';
import { PR_VIEW_FIELDS, summarizePr, watchOnce } from '../mission-console/watcher.mjs';
import { gh } from './gh-stand-in.mjs';

export const name = 'in-app-story-to-merge';
export const title = 'A story whose workers run inside the app goes from intake to merge: the watch wakes the chat for a story nobody works on and for a quiet worker, a story staffed while the chat is busy past the bound is sent no wake, and pr-ready waits for Hawkeye, and the chat is told of new review feedback and a merge conflict';

const story = 'E2E-APP';
const url = 'https://github.com/e2e-owner/greetings/pull/1';
const head = 'a'.repeat(40);
const passing = [{ __typename: 'CheckRun', name: 'Tests', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const fresh = key => ({
  approvals: [], changesRequested: [], unresolved: 1, earlier: 0, keys: [key], more: false, lastActivityAt: '2026-01-01T12:00:00.000Z',
  items: [{ key, kind: 'thread', author: 'reviewer-a', bot: false, excerpt: 'Please rename this.', url: url + '#' + key }],
});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function until(what, check, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + what + '.');
    await pause(50);
  }
}

export async function runInApp({ entry, tally, keep = false }) {
  const root = mkdtempSync(join(tmpdir(), 'factory-e2e-app-'));
  const github = join(root, 'github');
  mkdirSync(github);
  const service = createConsoleService({ dbPath: join(root, 'console.sqlite'), home: join(root, 'home') });
  const wakes = [];
  const reviewing = { on: false };
  const readPr = async target => {
    const read = summarizePr(JSON.parse(gh(github, ['pr', 'view', target, '--json', PR_VIEW_FIELDS], { cwd: root })));
    return reviewing.on ? { ...read, review: fresh('PRRT_e2e') } : read;
  };
  mkdirSync(join(root, 'home'), { recursive: true });
  const file = join(root, 'home', 'in-app-wakes.json');
  let refusedFeedback = false;
  const chat = sent => {
    if (!refusedFeedback && sent.text.includes('new review feedback')) {
      refusedFeedback = true;
      throw new Error('Chat disconnected.');
    }
    wakes.push(sent);
  };
  let testBusy = false;
  const build = () => {
    const made = createInAppWatch({
      service, wake: async sent => {
        chat(sent);
        if (!testBusy) setImmediate(() => made.idle());
      }, observe: (store, options) => watchOnce(store, { ...options, readPr }),
      watchSeconds: 0.2, pollMs: 50, quietMs: 300, askMs: 3600000, stallMs: 1200, log: () => {}, busy: false, file,
    });
    return made;
  };
  const watch = build();
  const stop = watch.start();
  const now = () => service.snapshot().find(item => item.id === story);
  const record = (type, input = {}) => service.recordEvent({ story, type, ...input });
  const refusal = (type, input) => {
    try {
      record(type, input);
      return '';
    } catch (error) {
      return error.message;
    }
  };
  const said = pattern => wakes.filter(sent => sent.story === story && pattern.test(sent.text));
  const pull = (state, { mergeable = 'MERGEABLE', mergeStateStatus = 'CLEAN' } = {}) => writeFileSync(join(github, 'pulls.json'), JSON.stringify([{
    number: 1, url, title: 'E2E pull request', body: 'Body.', base: 'main', head: 'e2e', headAtOpen: head, draft: false, state, origin: '', comments: [],
    checks: passing, mergeable, mergeStateStatus,
  }]));
  const step = async (label, body) => {
    tally.steps += 1;
    const number = tally.steps;
    const began = Date.now();
    try {
      await body();
      console.log('ok ' + number + ' - ' + label + ' (' + ((Date.now() - began) / 1000).toFixed(1) + 's)');
    } catch (error) {
      tally.failed += 1;
      console.log('not ok ' + number + ' - ' + label + '\n  ' + error.message.replaceAll('\n', '\n  '));
      throw error;
    }
  };

  try {
    await step('a story nobody works on is sent no wake while the chat is busy, not even past the bound, and is asked about instead, and a story staffed before the idle gets no stale wake', async () => {
      const bound = 'E2E-BOUND';
      const folder = join(root, 'bound');
      const outside = relative(root, folder);
      expect(outside !== '' && !outside.startsWith('..') && !isAbsolute(outside), 'The bound step folder is outside the scenario root: ' + folder);
      const own = createConsoleService({ dbPath: join(folder, 'console.sqlite'), home: join(folder, 'home') });
      const sentToChat = [];
      try {
        const alone = createInAppWatch({
          service: own, wake: async sent => { sentToChat.push(sent); }, observe: async () => [],
          quietMs: 300, askMs: 3600000, stallMs: 1200, log: () => {}, file: join(folder, 'bound-wakes.json'),
        });
        own.createStory({ story: bound, title: 'E2E bound story', detail: 'E2E brief.', branch: 'e2e-bound', worktree: join(folder, 'work'), harness: entry.name });
        await pause(500);
        await alone.check();
        expect(sentToChat.length === 0, 'The chat was sent a no-worker wake while it was busy.');
        await pause(1000);
        await alone.check();
        expect(sentToChat.length === 0, 'The chat was sent a no-worker wake while it was busy, past the bound.');
        const card = own.snapshot().find(item => item.id === bound).questions.filter(question => question.id.startsWith('action-jarvis-'));
        expect(card.length === 1, 'The owner was asked ' + card.length + ' times about a story the chat could not be told about.');
        expect(/has not been told about E2E-BOUND/.test(alone.warning() ?? ''), 'The console shows no notice that the chat was not told: ' + alone.warning());
        own.recordEvent({ story: bound, type: 'assign-worker', session: 'app-session-bound' });
        await alone.idle();
        await pause(300);
        expect(sentToChat.length === 0, 'The chat was sent a no-worker wake for a story that was staffed before it went idle.');
        expect(alone.warning() === undefined, 'The notice stayed after the chat went idle.');
      } finally {
        own.close();
      }
      let after = '';
      try {
        own.snapshot();
      } catch (error) {
        after = error.message;
      }
      expect(after !== '', 'The bound step console service was still open after the step.');
    });
    await step('a story staffed while the chat is busy gets no stale no-worker wake, and a restarted watch does not repeat the wake it is then sent', async () => {
      const hold = 'E2E-HOLD';
      const forHold = () => wakes.filter(sent => sent.story === hold && /with no worker assigned/.test(sent.text));
      testBusy = true;
      watch.turnStarted();
      service.createStory({ story: hold, title: 'E2E held story', detail: 'E2E brief.', branch: 'e2e-hold', worktree: join(root, 'hold'), harness: entry.name });
      await pause(400);
      await watch.check();
      expect(forHold().length === 0, 'The chat was sent a no-worker wake while it was busy.');
      expect(!service.snapshot().find(item => item.id === hold).questions.some(question => question.id.startsWith('action-jarvis-')), 'The bound raised a card for the held story before it was staffed.');
      service.recordEvent({ story: hold, type: 'assign-worker', session: 'app-session-hold' });
      testBusy = false;
      await watch.idle();
      await pause(500);
      expect(forHold().length === 0, 'The chat was sent a no-worker wake for a story that was staffed before it went idle.');
      const staffed = service.snapshot().find(item => item.id === hold);
      service.recordEvent({ story: hold, type: 'release-worker', assignment: staffed.worker.id, detail: 'E2E hold released.' });
      await until('the wake for the released story', () => forHold().length);
      await pause(400);
      expect(forHold().length === 1, 'The chat was woken ' + forHold().length + ' times for the released story.');
      const restarted = build();
      await restarted.check();
      await restarted.check();
      await pause(300);
      expect(forHold().length === 1, 'A restarted watch woke the chat again for the same story revision (' + forHold().length + ' wakes).');
    });
    await step('a new story with no worker wakes the chat once and shows as waiting on Jarvis', async () => {
      service.createStory({ story, title: 'E2E app story', detail: 'E2E brief.', branch: 'e2e', worktree: join(root, 'work'), harness: entry.name });
      await until('the wake for a story nobody works on', () => said(/with no worker assigned/).length);
      await pause(600);
      expect(said(/with no worker assigned/).length === 1, 'The chat was woken ' + said(/with no worker assigned/).length + ' times for one idle spell.');
      expect(watch.waiting(now())?.why === 'nobody is working on it', 'The story does not show as waiting on Jarvis.');
    });
    await step('a worker that is assigned and records nothing is reported to the chat once, by its session', async () => {
      record('assign-worker', { session: 'app-session-1' });
      const wake = (await until('the wake for a quiet worker', () => said(/has recorded nothing/)[0])).text;
      expect(/Check its session app-session-1:/.test(wake), 'The wake does not name the worker session: ' + wake);
      await pause(600);
      expect(said(/has recorded nothing/).length === 1, 'The quiet worker was reported ' + said(/has recorded nothing/).length + ' times.');
    });
    await step('the story reaches ci with a pull request Hawkeye cannot read yet, and the console is given the warning', async () => {
      record('release-worker', { assignment: now().worker.id, detail: 'E2E worker done.' });
      if (now().phase === 'scout') record('handoff', { detail: 'E2E context.' });
      record('plan', { comparison: false, detail: 'E2E plan.' });
      record('approve');
      record('handoff', { detail: 'E2E tests ready.' });
      record('handoff', { detail: 'E2E red.', command: 'node --test' });
      record('handoff', { detail: 'E2E green.', command: 'node --test' });
      record('handoff', { detail: 'E2E gates.', command: 'node --test' });
      record('handoff', { detail: 'E2E mutation.', command: 'node --test' });
      record('handoff', { detail: 'E2E review.' });
      record('pr-opened', { url });
      expect(now().phase === 'ci', 'The story is in ' + now().phase + ', not ci.');
      await until('the warning about the unread pull request', () => /could not observe E2E-APP/.test(watch.warning() ?? ''));
    });
    await step('pr-ready with a head is refused until Hawkeye has observed the pull request, then accepted', async () => {
      const early = refusal('pr-ready', { head, detail: 'E2E ready.' });
      expect(/has not observed this pull request yet/.test(early), 'pr-ready was not refused for the missing observation: ' + (early || 'accepted'));
      pull('OPEN');
      await until('the observation', () => now().prObservation?.status === 'passed');
      await until('the warning to clear', () => watch.warning() === undefined);
      const late = refusal('pr-ready', { head, detail: 'E2E ready.' });
      expect(said(/^Hawkeye observed the pull request on story E2E-APP .*: passed[.] /).length === 1, 'The chat was not told once that the pull request passed.');
      expect(late === '', 'pr-ready was refused after the observation: ' + late);
      expect(now().phase === 'merge', 'The story is in ' + now().phase + ', not merge.');
    });
    await step('new review feedback and then a merge conflict each wake the chat, naming them', async () => {
      reviewing.on = true;
      await until('the wake for new review feedback', () => said(/^Hawkeye observed the pull request on story E2E-APP .*: passed, new review feedback[.] /).length);
      expect(refusedFeedback, 'Chat never rejected the first feedback notification.');
      await pause(500);
      expect(said(/new review feedback/).length === 1, 'The retry sent feedback twice.');
      pull('OPEN', { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' });
      await until('the wake for a merge conflict', () => said(/^Hawkeye observed the pull request on story E2E-APP .*: passed, a merge conflict[.] /).length);
    });
    await step('a merge Hawkeye observes wakes the chat, and merged moves the story to the retro', async () => {
      pull('MERGED');
      await until('the wake for the merge', () => said(/^Hawkeye observed the pull request on story E2E-APP .*: merged[.] /).length);
      record('merged', { detail: 'E2E merged.' });
      expect(now().phase === 'retro', 'The story is in ' + now().phase + ', not retro.');
    });
    await step('once the watch stops, nothing more is observed and the chat is not woken again', async () => {
      await stop();
      const before = wakes.length;
      await pause(800);
      expect(wakes.length === before, 'The chat was woken after the watch stopped.');
    });
  } finally {
    await stop();
    service.close();
    if (keep) console.log('  kept ' + root);
    else rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
