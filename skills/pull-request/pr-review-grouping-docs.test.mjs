import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const text = path => { const url = new URL(path, root); return (existsSync(url) ? readFileSync(url, 'utf8') : '').replace(/\s+/g, ' '); };
const says = (path, ...phrases) => {
  const body = text(path);
  const missing = phrases.filter(phrase => !body.includes(phrase.replace(/\s+/g, ' ')));
  assert.deepEqual(missing, [], path + ' does not say it');
};
const omits = (path, ...phrases) => {
  const body = text(path);
  const present = phrases.filter(phrase => body.includes(phrase.replace(/\s+/g, ' ')));
  assert.deepEqual(present, [], path + ' still says it');
};

const ADR = 'docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md';
const SPEC = 'docs/specs/story/prr-1-pr-review-phase.md';

test('PR review records one question per distinct finding and groups same-rule bot threads and same-change human threads on one file and current line', () => {
  says('skills/pull-request/SKILL.md',
    'one `question` per distinct finding',
    'name the same rule at the same file and current line',
    'ask for the same change at the same file and current line');
});

test('PR review never shares a question between a bot thread and a human thread', () => {
  says('skills/pull-request/SKILL.md', 'a bot thread and a human thread never share one');
});

test('PR review maps each question id to every item it covers and replies in each thread a question covers', () => {
  says('skills/pull-request/SKILL.md',
    'maps each question id to every item it covers',
    'Reply in each thread a question covers');
});

test('PR review sends every thread a grouped question covers back to build', () => {
  says('skills/pull-request/SKILL.md',
    'reply in every thread it covers that it is going back to build',
    'the link of every thread it covers');
  omits('skills/pull-request/SKILL.md', "the item's link");
});

test('ADR 0020 and the PR review spec say one question per distinct finding', () => {
  says(ADR, 'one question per distinct finding');
  says(SPEC, 'one question per distinct finding');
});

test('the Jarvis phase table and the console README say distinct finding', () => {
  says('skills/jarvis/SKILL.md', '`question` per distinct finding');
  says('mission-console/README.md', 'summarizes each distinct finding as a question');
});

test('the Jarvis phase table replies in every thread the answer covers when going back to build', () => {
  says('skills/jarvis/SKILL.md', 'a reply in every thread the answer covers that it is going back to build');
  omits('skills/jarvis/SKILL.md', 'a reply on that item that it is going back to build');
});

test('no restatement still asks one question per thread or comment', () => {
  omits('skills/pull-request/SKILL.md', 'one `question` per thread or comment');
  omits(ADR, 'one question per thread or comment');
  omits(SPEC, 'one question per thread or comment', 'Post one question per item');
  omits('skills/jarvis/SKILL.md', '`question` per comment');
  omits('mission-console/README.md', 'summarizes each comment as a question');
});
