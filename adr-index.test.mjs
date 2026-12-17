import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const adrs = fileURLToPath(new URL('./docs/adr/', import.meta.url));

function adrFiles(folder) {
  return readdirSync(folder).filter(name => /^\d{4}-.+\.md$/.test(name));
}

function indexRows(folder) {
  const lines = readFileSync(join(folder, 'README.md'), 'utf8').split(/\r?\n/);
  return lines.filter(line => line.startsWith('|')).slice(2).map(line => {
    const [, number, file] = line.match(/^\| \[(\d{4})\]\((\d{4}-[^)]+\.md)\) \|.*\|$/) ?? [];
    return { line, number, file };
  });
}

function checkDuplicateNumbers(folder) {
  const shared = Object.values(Object.groupBy(adrFiles(folder), name => name.slice(0, 4)))
    .filter(files => files.length > 1);
  assert.ok(!shared.length, [
    ...shared.map(files => 'These ADRs share a number: ' + files.join(', ')),
    'Renumber the one this branch added and fix its row in docs/adr/README.md.',
    'Then search the old number in *.test.mjs files and docs; for example',
    'command-center/stalled-turn-docs.test.mjs and command-center/assigned-before-start-docs.test.mjs find an ADR by number.',
  ].join('\n'));
}

function checkIndexMatchesFolder(folder) {
  const files = adrFiles(folder);
  const rows = indexRows(folder);
  const linked = rows.map(row => row.file).filter(Boolean);
  const problems = [
    ...rows.filter(row => !row.file).map(row => 'Row not in the form | [NNNN](NNNN-slug.md) | ... |: ' + row.line),
    ...files.filter(file => !linked.includes(file)).map(file => 'No README row for ' + file),
    ...linked.filter(file => !files.includes(file)).map(file => 'A README row links a missing file: ' + file),
    ...linked.filter((file, i) => linked.indexOf(file) !== i).map(file => 'Two README rows link ' + file),
  ];
  assert.ok(!problems.length, problems.join('\n'));
}

function checkRowNumbers(folder) {
  const wrong = indexRows(folder).filter(row => row.file && !row.file.startsWith(row.number));
  assert.ok(!wrong.length, wrong.map(row => 'Row number differs from its file: ' + row.line).join('\n'));
}

test('no two ADRs share a number', () => checkDuplicateNumbers(adrs));
test('the ADR index and the ADR folder agree', () => checkIndexMatchesFolder(adrs));
test('each index row is numbered like the file it links', () => checkRowNumbers(adrs));

const row = (file, number = file.slice(0, 4)) => `| [${number}](${file}) | A decision |`;

function fixture(t, files, rows, newline = '\n') {
  const folder = mkdtempSync(join(tmpdir(), 'adr-index-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const file of files) writeFileSync(join(folder, file), '# A decision\n');
  const readme = ['# Records', '', 'An introduction.', '', '| No. | Decision |', '|---|---|', ...rows, ''];
  writeFileSync(join(folder, 'README.md'), readme.join(newline));
  return folder;
}

function rejects(check, folder, ...expected) {
  assert.throws(() => check(folder), error => {
    for (const pattern of expected) assert.match(error.message, pattern);
    return true;
  });
}

function acceptsAll(folder) {
  checkDuplicateNumbers(folder);
  checkIndexMatchesFolder(folder);
  checkRowNumbers(folder);
}

const first = '0001-first.md';
const second = '0002-second.md';

test('a matching folder and index pass, whatever the gaps and row order', t => {
  const later = '0005-later.md';
  acceptsAll(fixture(t, [first, later], [row(later), row(first)]));
});

test('a matching index with CRLF line endings passes', t => {
  acceptsAll(fixture(t, [first, second], [row(first), row(second)], '\r\n'));
});

test('files not named NNNN-*.md are ignored', t => {
  acceptsAll(fixture(t, [first, 'notes.md', '001-short.md', '0001-draft.txt'], [row(first)]));
});

test('a shared number names both files and says how to renumber', t => {
  const other = '0001-other.md';
  const folder = fixture(t, [first, other], [row(first), row(other)]);
  rejects(checkDuplicateNumbers, folder,
    /0001-first\.md/, /0001-other\.md/, /renumber the one this branch added/i, /fix its row in docs\/adr\/README\.md/,
    /old number/i, /\*\.test\.mjs/, /files and docs/, /stalled-turn-docs/, /assigned-before-start-docs/);
  checkIndexMatchesFolder(folder);
  checkRowNumbers(folder);
});

test('a shared number with a row missing fails both the number and the index checks', t => {
  const folder = fixture(t, [first, '0001-other.md'], [row(first)]);
  rejects(checkDuplicateNumbers, folder, /0001-first\.md/, /0001-other\.md/);
  rejects(checkIndexMatchesFolder, folder, /0001-other\.md/);
});

test('an ADR without an index row is named', t => {
  rejects(checkIndexMatchesFolder, fixture(t, [first, second], [row(first)]), /0002-second\.md/);
});

test('an ADR without a row is named when the index has CRLF line endings', t => {
  rejects(checkIndexMatchesFolder, fixture(t, [first, second], [row(first)], '\r\n'), /0002-second\.md/);
});

test('a row linking a missing file is named', t => {
  rejects(checkIndexMatchesFolder, fixture(t, [first], [row(first), row(second)]), /0002-second\.md/);
});

test('a row numbered unlike its file is named', t => {
  rejects(checkRowNumbers, fixture(t, [first, second], [row(first), row(second, '0007')]),
    /0007/, /0002-second\.md/);
});

test('a table row that does not parse is named', t => {
  const folder = fixture(t, [first], [row(first), '| 0002 | A row with no link |']);
  rejects(checkIndexMatchesFolder, folder, /A row with no link/);
});

test('a file linked by two rows is named', t => {
  rejects(checkIndexMatchesFolder, fixture(t, [first], [row(first), row(first)]), /0001-first\.md/);
});

test('a row that differs from its file only in letter case fails', t => {
  rejects(checkIndexMatchesFolder, fixture(t, [first], [row('0001-First.md')]), /0001-First\.md/);
});
