import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const adrFile = () => readdirSync(new URL('../docs/adr/', import.meta.url)).find(name => /^\d{4}-a-story-shows-where-its-time-went\.md$/.test(name));

test('an ADR records how a story shows where its time went', () => {
  const name = adrFile();
  assert.ok(name, 'docs/adr/NNNN-a-story-shows-where-its-time-went.md');
  const text = read('docs/adr/' + name);
  for (const phrase of [/waiting on you/i, /agents working/i, /idle/i, /merged/, /share/i]) assert.match(text, phrase);
});

test('the ADR index lists the ADR with its title', () => {
  const name = adrFile();
  assert.ok(name, 'the ADR file');
  const number = name.slice(0, 4);
  assert.ok(read('docs/adr/README.md').includes('| [' + number + '](' + name + ') | A story shows where its time went |'));
});

test('the Mission Console README has the "Where the time went" paragraph after "Clear shipped stories"', () => {
  const text = read('mission-console/README.md');
  const clear = text.indexOf('### Clear shipped stories');
  const paragraph = text.indexOf('**Where the time went.**');
  assert.ok(clear >= 0 && paragraph > clear, 'a paragraph after "Clear shipped stories"');
  const body = text.slice(paragraph, text.indexOf('\n', paragraph));
  for (const phrase of ['detail window', 'Track row', 'Archive row', 'recorded merge', 'solid', 'striped', 'outlined', 'plan approval or any open question', 'share of the total', 'ADR 00']) assert.ok(body.includes(phrase), phrase);
});

test('ADR 0010 says "event details", not "timeline details"', () => {
  const name = readdirSync(new URL('../docs/adr/', import.meta.url)).find(each => each.startsWith('0010-'));
  const text = read('docs/adr/' + name);
  assert.match(text, /Plans, answers and event details shown on the dashboards/);
  assert.doesNotMatch(text, /timeline details/);
});
