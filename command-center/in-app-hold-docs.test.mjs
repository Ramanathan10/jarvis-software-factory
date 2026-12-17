import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const flat = file => read(file).replace(/\s+/g, ' ');
const runbook = 'skills/jarvis/RUNBOOK.md';
const adr = 'docs/adr/0050-in-app-wakes-wait-for-an-idle-chat.md';

const row = (file, name) => {
  const line = read(file).split('\n').find(each => each.startsWith('| ' + name + ' | The extension runs inside the Jarvis chat'));
  assert.ok(line, 'missing the app row for ' + name);
  return line.replace(/\s+/g, ' ');
};

test('the runbook says the extension holds a stuck-story or quiet-worker message until the chat is idle', () => {
  const wake = row(runbook, 'Wake the coordinator');
  assert.match(wake, /time it was sent\. The extension holds/);
  assert.match(wake, /holds a stuck-story or quiet-worker message while the chat is in a turn and sends it only if it still holds when the chat goes idle/);
  assert.match(wake, /Hawkeye messages are not held/);
  assert.match(wake, /A message can still arrive late, so compare/);
  assert.doesNotMatch(wake, /the chat can deliver it late, after a long run of turns/);
});

test('the runbook says the wake and the Waiting on Jarvis mark survive an extension restart', () => {
  assert.match(flat(runbook), /\*\*Stuck stories\.\*\*.*The wake and the ["'“]Waiting on Jarvis["'”] mark survive an extension restart\./);
});

test('the runbook says a quiet-worker message waits for an idle chat and is dropped if the worker has recorded something', () => {
  assert.match(flat(runbook), /is not waiting on the owner; like a stuck-story message, it waits for the chat to go idle and is dropped if the worker has recorded something by then\./);
});

test('ADR 0050 explains the hold, the start state and bound, the file, and what is left alone', () => {
  assert.ok(existsSync(new URL('../' + adr, import.meta.url)), 'missing ' + adr);
  const text = flat(adr);
  assert.match(text, /idle/);
  assert.match(text, /recall/i);
  assert.match(text, /30 minutes|stallMs/);
  assert.match(text, /in-app-wakes\.json/);
  assert.match(text, /Hawkeye/);
  assert.match(text, /owner-decision|owner decision/i);
});

const adr53 = 'docs/adr/0053-in-app-wakes-are-never-queued-behind-a-turn.md';

test('the runbook says the forward names the story and event seqs, and Jarvis reads the handover for the worker assigned then', () => {
  const wake = row(runbook, 'Wake the coordinator');
  assert.match(wake, /naming the story and event seqs, even while the chat is busy\. Jarvis reads the story's handover when it arrives and forwards it with `send_session_message` to the worker assigned then, or starts or resumes one when none is\./);
  assert.doesNotMatch(wake, /naming the story, event seqs and worker session/);
  assert.doesNotMatch(wake, /If the story has no worker, the message says so/);
});

test('the runbook says the extension holds from load to the first idle, sends one held message per idle, and at the bound asks the owner instead', () => {
  const wake = row(runbook, 'Wake the coordinator');
  assert.match(wake, /Hawkeye messages are not held\. The extension also holds from the moment it loads until the chat's first idle, and sends at most one held message per idle\. When the chat has been busy for 30 minutes with no idle, it still sends nothing: it asks the owner with the Done or Hold card for a story nobody works on, and the dashboard notice names the stories Jarvis has not been told about\./);
});

test('the runbook says the stuck-story card is asked at once when the chat has been busy for 30 minutes', () => {
  assert.match(flat(runbook), /\*\*Stuck stories\.\*\*.*Done or Hold\. When the chat has been busy for 30 minutes with no idle, the extension asks that card at once, without waking the chat\./);
});

test('the end-to-end readme says a story staffed while the chat is busy past the bound is sent no wake, only the owner\'s card', () => {
  assert.match(flat('e2e/README.md'), /that a story nobody works on and a quiet worker each wake the chat once, that a story staffed while the chat is busy past the bound is sent no wake, only the owner's card, that `pr-ready` is refused/);
});

test('ADR 0053 explains why a wake is never queued behind a turn, and ADR 0050 and the index point to it', () => {
  assert.ok(existsSync(new URL('../' + adr53, import.meta.url)), 'missing ' + adr53);
  const text = flat(adr53);
  assert.match(text, /^# 0053\. In-app wakes are never queued behind a turn/);
  assert.match(text, /recall/i);
  assert.match(text, /session\.idle/);
  assert.match(text, /30 minutes|stallMs/);
  assert.match(text, /Done or Hold/);
  assert.match(text, /turn_start/);
  assert.match(flat(adr), /Amended by \[0053\]\(0053-in-app-wakes-are-never-queued-behind-a-turn\.md\)/);
  assert.match(flat(adr), /Superseded by 0053: the watch tracks the chat and starts busy; the extension only forwards these events./);
  assert.match(flat(adr), /Superseded by 0053, which sends nothing at the bound\. Bound:/);
  assert.match(flat('docs/adr/README.md'), /\| \[0053\]\(0053-in-app-wakes-are-never-queued-behind-a-turn\.md\) \| In-app wakes are never queued behind a turn \|/);
});
