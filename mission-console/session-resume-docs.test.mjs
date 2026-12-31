import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const file = '0067-a-new-assignment-starts-a-new-session.md';
const read = path => {
  const url = new URL(path, root);
  assert.ok(existsSync(url), path + ' does not exist');
  return readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
};
const record = () => read('docs/adr/' + file);
const flat = () => record().replace(/\s+/g, ' ');
const sentences = () => flat().split(/(?<=\.) | - |\|/);

test('the record is accepted and decides that a new assignment starts a new session', () => {
  assert.match(record(), /^Status: Accepted$/m);
  const decision = record().split(/^## /m).find(section => section.startsWith('Decision\n')) ?? '';
  assert.ok(decision.replace(/\s+/g, ' ').includes('A new assignment starts a new session.'),
    'the Decision section does not say it');
});

test('the record states what resuming within an hour was measured to save', () => {
  assert.match(flat(), /build(ing)? to gates\b[^.]*\babout nothing/i);
  assert.match(flat(), /mean[^|]*\$0\.03 to \$0\.63 per story \(0\.2% to 5%/i);
});

test('the record states that resuming after an hour costs more', () => {
  assert.ok(sentences().some(sentence => /\bhour\b|\bcold\b/i.test(sentence) && /\bdearer\b|\bcosts? more\b/i.test(sentence)),
    'no sentence says a resume after an hour is dearer');
});

test('the record states the limits of the measurement', () => {
  assert.match(flat(), /main (worker[- ])?sessions? only|only (the )?main (worker[- ])?sessions?/i);
  assert.match(flat(), /no step (was )?run both ways/i);
});

test('the ADR index links the record', () => {
  assert.ok(read('docs/adr/README.md').split('\n')
    .includes(`| [0067](${file}) | A new worker assignment starts a new session |`), 'no index row for ' + file);
});
