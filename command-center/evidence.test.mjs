import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const module = await import('./ui/evidence.js').catch(() => ({}));
const need = name => (...args) => {
  assert.equal(typeof module[name], 'function', 'command-center/ui/evidence.js must export ' + name);
  return module[name](...args);
};
const captureType = need('captureType');
const lineDiff = need('lineDiff');
const pairEvidence = need('pairEvidence');
const sideOf = need('sideOf');

let counter = 0;
const art = (kind, caption, path) => ({ id: 'a' + ++counter, kind, caption, path, size: 10, mtimeMs: 1, at: '2026-01-01T00:00:00.000Z' });
const ids = list => list.map(item => item.id);
const shape = result => ({
  pairs: result.pairs.map(pair => [pair.before.id, pair.after.id]),
  singles: ids(result.singles),
  documents: ids(result.documents),
});

test('captureType tells an image, a video and a text capture from the file', () => {
  for (const name of ['a.png', 'a.jpg', 'a.jpeg', 'a.webp', 'A.PNG']) assert.equal(captureType(art('before', 'x', 'C:\\s\\' + name)), 'image', name);
  for (const name of ['a.mp4', 'a.webm']) assert.equal(captureType(art('recording', 'x', '/s/' + name)), 'video', name);
  for (const name of ['a.md', 'a.json', 'a.txt']) assert.equal(captureType(art('document', 'x', '/s/' + name)), 'text', name);
  assert.equal(captureType(art('before', 'x', '/s/a.gif')), null);
});

test('sideOf takes the side from the kind, then from a caption starting Before or After', () => {
  assert.equal(sideOf(art('before', 'Home screen', '/s/a.png')), 'before');
  assert.equal(sideOf(art('after', 'Home screen', '/s/a.png')), 'after');
  assert.equal(sideOf(art('diagram', 'Before: the old flow', '/s/a.png')), 'before');
  assert.equal(sideOf(art('recording', '   after the change', '/s/a.mp4')), 'after');
  assert.equal(sideOf(art('document', 'BEFORE: command output', '/s/a.txt')), 'before');
  assert.equal(sideOf(art('document', 'AFTER: command output', '/s/a.md')), 'after');
  assert.equal(sideOf(art('document', 'after: lower case', '/s/a.md')), 'after');
  assert.equal(sideOf(art('diagram', 'Architecture of the change', '/s/a.png')), null);
  assert.equal(sideOf(art('document', 'MEDIA-1 context pack', '/s/context-pack.md')), null);
});

test('sideOf gives a summary caption no side', () => {
  assert.equal(sideOf(art('document', 'Before and after: what changed on three screens', '/s/comparison.md')), null);
  assert.equal(sideOf(art('document', 'Before-and-after summary', '/s/comparison.md')), null);
  assert.equal(sideOf(art('document', 'After versus before: the difference', '/s/time-1-difference.md')), null);
});

test('a before and an after whose names differ only by before and after form one pair', () => {
  const before = art('before', 'Board before', '/s/shots/board-before.png');
  const after = art('after', 'Board after', '/s/shots/board-after.png');
  assert.deepEqual(shape(pairEvidence([before, after])), { pairs: [[before.id, after.id]], singles: [], documents: [] });
  const swapped = art('before', 'Board', '/s/shots/before-board.png');
  const swappedAfter = art('after', 'Board', '/s/shots/board-after.png');
  assert.deepEqual(shape(pairEvidence([swapped, swappedAfter])).pairs, [[swapped.id, swappedAfter.id]]);
});

test('pairs hold their registration order, each at its earlier member', () => {
  const p1 = art('before', 'P', '/s/x/p-before.png');
  const q1 = art('before', 'Q', '/s/x/q-before.png');
  const q2 = art('after', 'Q', '/s/x/q-after.png');
  const p2 = art('after', 'P', '/s/x/p-after.png');
  assert.deepEqual(shape(pairEvidence([p1, q1, q2, p2])).pairs, [[p1.id, p2.id], [q1.id, q2.id]]);
  const r2 = art('after', 'R', '/s/x/r-after.png');
  const s1 = art('before', 'S', '/s/x/s-before.png');
  const s2 = art('after', 'S', '/s/x/s-after.png');
  const r1 = art('before', 'R', '/s/x/r-before.png');
  assert.deepEqual(shape(pairEvidence([r2, s1, s2, r1])).pairs, [[r1.id, r2.id], [s1.id, s2.id]]);
});

test('WAKE-1: six befores and twelve afters, six of them the same paths again, make six pairs and no single', () => {
  const befores = [1, 2, 3, 4, 5, 6].map(n => art('before', 'Before ' + n, '/n/WAKE-1/shots/screen-' + n + '-before.png'));
  const first = [1, 2, 3, 4, 5, 6].map(n => art('after', 'After ' + n, '/n/WAKE-1/shots/screen-' + n + '-after.png'));
  const again = [1, 2, 3, 4, 5, 6].map(n => art('after', 'After ' + n + ' again', '/n/WAKE-1/shots/screen-' + n + '-after.png'));
  const result = pairEvidence([...befores, ...first, ...again]);
  assert.deepEqual(shape(result), { pairs: befores.map((before, index) => [before.id, again[index].id]), singles: [], documents: [] });
});

test('a before and an after whose keys differ, a capture with no side and a diagram are singles in registration order', () => {
  const login = art('before', 'Login', '/s/shots/login-before.png');
  const diagram = art('diagram', 'Flow', '/s/shots/flow.png');
  const settings = art('after', 'Settings', '/s/shots/settings-after.png');
  const recording = art('recording', 'Walkthrough', '/s/shots/walkthrough.mp4');
  assert.deepEqual(shape(pairEvidence([login, diagram, settings, recording])), { pairs: [], singles: [login.id, diagram.id, settings.id, recording.id], documents: [] });
});

test('a before and an after of different types do not pair', () => {
  const image = art('before', 'Output', '/s/out/output-before.png');
  const text = art('document', 'AFTER: output', '/s/out/output-after.txt');
  const video = art('after', 'Output', '/s/out/output-after.webm');
  assert.deepEqual(shape(pairEvidence([image, text])), { pairs: [], singles: [image.id, text.id], documents: [] });
  assert.deepEqual(shape(pairEvidence([image, video])), { pairs: [], singles: [image.id, video.id], documents: [] });
});

test('two afters with the same key: the newer is in the pair and the older is a single', () => {
  const before = art('before', 'Board', '/a/shots/board-before.png');
  const older = art('after', 'Board first try', '/a/shots/board-after.png');
  const newer = art('after', 'Board second try', '/b/shots/after-board.png');
  assert.deepEqual(shape(pairEvidence([before, older, newer])), { pairs: [[before.id, newer.id]], singles: [older.id], documents: [] });
  const olderBefore = art('before', 'Board old', '/a/shots/before-board.png');
  const newerBefore = art('before', 'Board new', '/b/shots/board-before.png');
  const after = art('after', 'Board', '/a/shots/board-after.png');
  assert.deepEqual(shape(pairEvidence([olderBefore, newerBefore, after])), { pairs: [[newerBefore.id, after.id]], singles: [olderBefore.id], documents: [] });
});

test('only the newest entry of a path is kept, for media and for documents', () => {
  const first = art('after', 'First', '/s/shots/a.png');
  const second = art('after', 'Second', '/s/shots/a.png');
  assert.deepEqual(shape(pairEvidence([first, second])), { pairs: [], singles: [second.id], documents: [] });
  const doc1 = art('document', 'Plan v1', '/s/design.md');
  const doc2 = art('document', 'Plan v2', '/s/design.md');
  assert.deepEqual(shape(pairEvidence([doc1, doc2])), { pairs: [], singles: [], documents: [doc2.id] });
});

test('RETRO-1: reproduction-output.txt pairs with reproduction-output-after.txt', () => {
  const before = art('document', 'BEFORE: reproduction output', '/n/RETRO-1/reproduction-output.txt');
  const after = art('document', 'AFTER: reproduction output', '/n/RETRO-1/reproduction-output-after.txt');
  assert.deepEqual(shape(pairEvidence([before, after])), { pairs: [[before.id, after.id]], singles: [], documents: [] });
});

test('NAV-1 and TIME-1 summaries and context packs stay documents', () => {
  const pack = art('document', 'NAV-1 context pack', '/s/NAV-1/context-pack.md');
  const design = art('document', 'NAV-1 proposed plan', '/s/NAV-1/nav-1-design.md');
  const summary = art('document', 'Before and after: five screens compared', '/s/NAV-1/comparison.md');
  const hyphen = art('document', 'Before-and-after summary', '/s/ADM-1/comparison.md');
  const versus = art('document', 'After versus before: the difference', '/s/TIME-1/time-1-difference.md');
  assert.deepEqual(shape(pairEvidence([pack, design, summary, hyphen, versus])), { pairs: [], singles: [], documents: ids([pack, design, summary, hyphen, versus]) });
});

test('TURN-1: before-073e06e.txt and after-410d2e8.txt stay two singles because the commit ids differ', () => {
  const before = art('document', 'BEFORE: turn output', '/n/TURN-1/before-073e06e.txt');
  const after = art('document', 'AFTER: turn output', '/n/TURN-1/after-410d2e8.txt');
  assert.deepEqual(shape(pairEvidence([before, after])), { pairs: [], singles: [before.id, after.id], documents: [] });
});

test('QFMT-1: the second-pass after with a commit id is a single beside the first after pair', () => {
  const before = art('before', 'Question card', '/s/QFMT-1/before-question-card.png');
  const after = art('after', 'Question card', '/s/QFMT-1/after-question-card.png');
  const second = art('after', 'Question card, second pass', '/s/QFMT-1/after-question-card-c9e6a18.png');
  assert.deepEqual(shape(pairEvidence([before, after, second])), { pairs: [[before.id, after.id]], singles: [second.id], documents: [] });
});

test('CARD-1: image, video and text pairs sit in order with the documents apart', () => {
  const pack = art('document', 'CARD-1 context pack', '/s/CARD-1/context-pack.md');
  const design = art('document', 'CARD-1 plan', '/s/CARD-1/card-1-design.md');
  const beforeBoard = art('before', 'Board', '/s/CARD-1/shots/before-board.png');
  const beforeCards = art('before', 'Cards', '/s/CARD-1/shots/before-cards.png');
  const beforeVideo = art('recording', 'Before clip', '/s/CARD-1/shots/before-clip.mp4');
  const beforeText = art('document', 'BEFORE: test output', '/s/CARD-1/shots/test-output.txt');
  const afterBoard = art('after', 'Board', '/s/CARD-1/shots/after-board.png');
  const afterCards = art('after', 'Cards', '/s/CARD-1/shots/after-cards.png');
  const afterVideo = art('recording', 'After clip', '/s/CARD-1/shots/after-clip.mp4');
  const afterText = art('document', 'AFTER: test output', '/s/CARD-1/shots/test-output-after.txt');
  const result = pairEvidence([pack, design, beforeBoard, beforeCards, beforeVideo, beforeText, afterBoard, afterCards, afterVideo, afterText]);
  assert.deepEqual(shape(result), {
    pairs: [[beforeBoard.id, afterBoard.id], [beforeCards.id, afterCards.id], [beforeVideo.id, afterVideo.id], [beforeText.id, afterText.id]],
    singles: [],
    documents: [pack.id, design.id],
  });
});

test('no artifacts give three empty lists', () => {
  assert.deepEqual(shape(pairEvidence([])), { pairs: [], singles: [], documents: [] });
});

const flags = (side, flag) => side.map(line => Boolean(line[flag]));
const texts = side => side.map(line => line.text);

test('lineDiff marks nothing on equal texts', () => {
  const result = lineDiff('a\nb\nc', 'a\nb\nc');
  assert.deepEqual(texts(result.before), ['a', 'b', 'c']);
  assert.deepEqual(texts(result.after), ['a', 'b', 'c']);
  assert.deepEqual(flags(result.before, 'removed'), [false, false, false]);
  assert.deepEqual(flags(result.after, 'added'), [false, false, false]);
});

test('lineDiff marks an added line in the after only', () => {
  const result = lineDiff('a\nb', 'a\nx\nb');
  assert.deepEqual(texts(result.after), ['a', 'x', 'b']);
  assert.deepEqual(flags(result.after, 'added'), [false, true, false]);
  assert.deepEqual(flags(result.before, 'removed'), [false, false]);
});

test('lineDiff marks a removed line in the before only', () => {
  const result = lineDiff('a\nx\nb', 'a\nb');
  assert.deepEqual(texts(result.before), ['a', 'x', 'b']);
  assert.deepEqual(flags(result.before, 'removed'), [false, true, false]);
  assert.deepEqual(flags(result.after, 'added'), [false, false]);
});

test('lineDiff marks a changed line removed in the before and added in the after', () => {
  const result = lineDiff('a\nold\nb', 'a\nnew\nb');
  assert.deepEqual(flags(result.before, 'removed'), [false, true, false]);
  assert.deepEqual(flags(result.after, 'added'), [false, true, false]);
});

test('lineDiff finds the longest common subsequence', () => {
  const result = lineDiff('a\nb\nc\nd', 'b\nd\ne');
  assert.deepEqual(flags(result.before, 'removed'), [true, false, true, false]);
  assert.deepEqual(flags(result.after, 'added'), [false, false, true]);
});

test('lineDiff ignores line endings, trailing spaces and a final newline', () => {
  for (const [before, after] of [['a\r\nb\r\n', 'a\nb\n'], ['a  \nb\t', 'a\nb'], ['a\nb\n', 'a\nb'], ['a\nb', 'a\nb\n\n'.slice(0, -1)]]) {
    const result = lineDiff(before, after);
    assert.deepEqual(flags(result.before, 'removed'), result.before.map(() => false), JSON.stringify([before, after]));
    assert.deepEqual(flags(result.after, 'added'), result.after.map(() => false), JSON.stringify([before, after]));
  }
  const crlf = lineDiff('a\r\nb\r\n', 'a\nb\n');
  assert.deepEqual(texts(crlf.before), ['a', 'b']);
  assert.deepEqual(texts(lineDiff('a\nb\n', 'a\nb').after), ['a', 'b']);
});

test('lineDiff marks a change of indentation', () => {
  const result = lineDiff('a\n  b', 'a\n    b');
  assert.deepEqual(flags(result.before, 'removed'), [false, true]);
  assert.deepEqual(flags(result.after, 'added'), [false, true]);
});

test('lineDiff treats an empty text as no lines', () => {
  const result = lineDiff('', 'a');
  assert.equal(result.before.length, 0);
  assert.deepEqual(flags(result.after, 'added'), [true]);
});

const lines = count => Array.from({ length: count }, (_, index) => 'line ' + index);

test('lineDiff compares up to 2,000 lines a side, a final newline not counted', () => {
  const before = lines(2000).join('\n') + '\n';
  const changed = lines(2000);
  changed[1000] = 'different';
  const result = lineDiff(before, changed.join('\n') + '\n');
  assert.ok(result);
  assert.equal(result.before.length, 2000);
  assert.equal(result.after.length, 2000);
  assert.equal(flags(result.before, 'removed').filter(Boolean).length, 1);
  assert.equal(flags(result.after, 'added').filter(Boolean).length, 1);
});

test('lineDiff returns null when either side has more than 2,000 lines', () => {
  assert.equal(lineDiff(lines(2001).join('\n'), lines(5).join('\n')), null);
  assert.equal(lineDiff(lines(5).join('\n'), lines(2001).join('\n')), null);
  assert.equal(lineDiff(lines(2001).join('\n') + '\n', lines(2001).join('\n')), null);
});

test('mission-console/README.md describes how the Command Center pairs and shows captures', () => {
  const readme = readFileSync(new URL('../mission-console/README.md', import.meta.url), 'utf8');
  const sentence = "The Command Center takes each capture's side from its kind or a caption starting Before or After, pairs a before with the after of the same file name, and shows images, videos and text captures (a `document` whose detail starts with Before or After) side by side in the story's detail window.";
  assert.ok(readme.includes(sentence));
  assert.ok(!readme.includes('The dashboard renders images and videos from registered paths.'));
});

const pairIds = (...artifacts) => shape(pairEvidence(artifacts)).pairs;
const singleIds = (...artifacts) => shape(pairEvidence(artifacts)).singles;

test('captureType needs a document kind for a text file and a known extension for any capture', () => {
  assert.equal(captureType(art('document', 'x', '/s/a.gif')), null);
  assert.equal(captureType(art('document', 'x', '/s/a.pdf')), null);
  assert.equal(captureType(art('diagram', 'x', '/s/a.txt')), null);
  assert.equal(captureType(art('recording', 'x', '/s/a.md')), null);
  assert.equal(captureType(art('before', 'x', '/s/a.json')), null);
  assert.equal(captureType(art('document', 'x', '/s/png')), null);
  assert.equal(captureType(art('before', 'x', '/s/webm')), null);
  assert.equal(captureType(art('document', 'x', '/s/md')), null);
  assert.equal(captureType(art('before', 'x', '/s/.png')), 'image');
  assert.equal(captureType(art('document', 'x', '/s/.md')), 'text');
  assert.equal(captureType(art('before', 'x', 'C:\\s\\dir.png\\a.gif')), null);
  assert.equal(captureType(art('before', 'x', 'C:\\s\\dir.gif\\a.png')), 'image');
  assert.equal(captureType({ kind: 'document' }), null);
  assert.equal(captureType({ kind: 'before', path: null }), null);
});

test('sideOf reads a summary caption only from its start, with any run of spaces or hyphens', () => {
  assert.equal(sideOf(art('document', 'Before: the before and after of the board', '/s/a.md')), 'before');
  assert.equal(sideOf(art('document', 'After: see before and after notes', '/s/a.md')), 'after');
  assert.equal(sideOf(art('document', 'Before: the after versus before', '/s/a.md')), 'before');
  assert.equal(sideOf(art('document', '  Before and after summary', '/s/a.md')), null);
  assert.equal(sideOf(art('document', '\tBefore-and-after summary', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'Before  and  after summary', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'Before - and -- after summary', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'Before--and--after summary', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'BEFORE AND AFTER summary', '/s/a.md')), null);
  assert.equal(sideOf(art('document', '  After versus before', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'After  versus before', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'After\tversus before', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'AFTER VERSUS before', '/s/a.md')), null);
});

test('sideOf takes a side only from a caption that starts with the word', () => {
  assert.equal(sideOf(art('document', 'Notes on the after state', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'The before screen', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'Afterwards we looked', '/s/a.md')), null);
  assert.equal(sideOf(art('document', 'Beforehand', '/s/a.md')), null);
  assert.equal(sideOf(art('document', '\n after: ok', '/s/a.md')), 'after');
  assert.equal(sideOf(art('document', 'Before, then after', '/s/a.md')), 'before');
  assert.equal(sideOf(art('document', 'Before', '/s/a.md')), 'before');
  assert.equal(sideOf({ kind: 'document', path: '/s/a.md' }), null);
  assert.equal(sideOf({ kind: 'document', caption: null, path: '/s/a.md' }), null);
  assert.equal(sideOf(art('before', 'Notes on the after state', '/s/a.md')), 'before');
  assert.equal(sideOf(art('after', 'Before and after', '/s/a.md')), 'after');
});

test('pairing ignores case, runs of separators, and leading and trailing dashes in the names', () => {
  assert.equal(pairIds(art('before', 'x', '/s/Board-BEFORE.png'), art('after', 'x', '/s/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a_b-before.png'), art('after', 'x', '/s/a-b-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a b-before.png'), art('after', 'x', '/s/a.b-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a__b--before.png'), art('after', 'x', '/s/a-.b-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a_ _b-before.png'), art('after', 'x', '/s/a-b-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/---board---before.png'), art('after', 'x', '/s/board.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/before--board.png'), art('after', 'x', '/s/board--after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/_board_before.png'), art('after', 'x', '/s/ board after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/-before-board-.png'), art('after', 'x', '/s/.board..after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a-b-before.png'), art('after', 'x', '/s/ab-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/s/a-b-c-before.png'), art('after', 'x', '/s/a-bc-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/s/a_b-before.png'), art('after', 'x', '/s/ab-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/s/before-a.png'), art('after', 'x', '/s/after-b.png')).length, 0);
});

test('pairing ignores the extension within one type and the case of the extension', () => {
  assert.equal(pairIds(art('before', 'x', '/s/board-before.png'), art('after', 'x', '/s/board-after.jpg')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/board-before.jpeg'), art('after', 'x', '/s/board-after.WEBP')).length, 1);
  assert.equal(pairIds(art('recording', 'Before', '/s/clip-before.mp4'), art('recording', 'After', '/s/clip-after.webm')).length, 1);
  assert.equal(pairIds(art('document', 'BEFORE: x', '/s/out-before.md'), art('document', 'AFTER: x', '/s/out-after.txt')).length, 1);
  assert.equal(pairIds(art('document', 'BEFORE: x', '/s/out.json'), art('document', 'AFTER: x', '/s/out-after.md')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a.b.png'), art('after', 'x', '/s/a.b-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a.b-before.png'), art('after', 'x', '/s/a-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/s/.png'), art('after', 'x', '/s/after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/before.png'), art('after', 'x', '/s/.png')).length, 1);
});

test('pairing needs the same containing folder name and the same file name', () => {
  assert.equal(pairIds(art('before', 'x', '/s/x/board-before.png'), art('after', 'x', '/s/y/board-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/a/x/board-before.png'), art('after', 'x', '/b/x/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/a/bc-before.png'), art('after', 'x', '/s/ab/c-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/s/ab/c-before.png'), art('after', 'x', '/s/a/bc-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', '/s/Shots/board-before.png'), art('after', 'x', '/t/shots/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/shots_1/board-before.png'), art('after', 'x', '/t/shots-1/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/before-shots/board-before.png'), art('after', 'x', '/t/shots-after/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/s/shots/board-before.png'), art('after', 'x', '/s/shots/other-after.png')).length, 0);
});

test('pairing reads Windows backslash paths the same as forward slashes', () => {
  assert.equal(pairIds(art('before', 'x', 'C:\\a\\x\\board-before.png'), art('after', 'x', 'D:\\b\\x\\board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', 'C:\\a\\x\\board-before.png'), art('after', 'x', '/b/x/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', 'C:\\a\\x\\board-before.png'), art('after', 'x', 'C:\\a\\y\\board-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', 'C:\\a\\x\\board-before.png'), art('after', 'x', 'C:\\a\\x\\board-after.png')).length, 1);
  const older = art('after', 'old', 'C:\\s\\shots\\a.png');
  const newer = art('after', 'new', 'C:/s/shots/a.png');
  assert.deepEqual(singleIds(older, newer), [newer.id]);
  const other = art('after', 'other', 'C:\\s\\shots\\b.png');
  assert.deepEqual(singleIds(older, other, newer), [other.id, newer.id]);
});

test('a file with no folder pairs with a file whose folder name is empty and not with a named folder', () => {
  assert.equal(pairIds(art('before', 'x', 'board-before.png'), art('after', 'x', 'board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', 'board-before.png'), art('after', 'x', '/board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', '/board-before.png'), art('after', 'x', 'board-after.png')).length, 1);
  assert.equal(pairIds(art('before', 'x', 'board-before.png'), art('after', 'x', '/s/board-after.png')).length, 0);
  assert.equal(pairIds(art('before', 'x', 'board-before.png'), art('after', 'x', 'was/board-after.png')).length, 0);
});

test('an artifact without a path is a document, and artifacts without a path count as one path', () => {
  const none = { id: 'n1', kind: 'document', caption: 'one' };
  const nothing = { id: 'n2', kind: 'document', caption: 'two', path: null };
  const blank = { id: 'n3', kind: 'document', caption: 'three', path: '' };
  assert.deepEqual(shape(pairEvidence([none])), { pairs: [], singles: [], documents: ['n1'] });
  assert.deepEqual(shape(pairEvidence([none, nothing, blank])), { pairs: [], singles: [], documents: ['n3'] });
});

test('two different paths whose segments join to the same letters stay two artifacts', () => {
  const first = art('after', 'one', '/s/a/bc.png');
  const second = art('after', 'two', '/s/ab/c.png');
  assert.deepEqual(singleIds(first, second), [first.id, second.id]);
  const third = art('document', 'three', '/s/a/bc.md');
  const fourth = art('document', 'four', '/s/ab/c.md');
  assert.deepEqual(shape(pairEvidence([third, fourth])).documents, [third.id, fourth.id]);
});

test('a path registered again keeps the newest entry at its newest position among the others', () => {
  const a1 = art('after', 'a1', '/s/a.png');
  const b1 = art('after', 'b1', '/s/b.png');
  const a2 = art('after', 'a2', '/s/a.png');
  assert.deepEqual(singleIds(a1, b1, a2), [b1.id, a2.id]);
  const c1 = art('after', 'c1', '/s/c.png');
  const c2 = art('after', 'c2', '/s/c.png');
  const d1 = art('after', 'd1', '/s/d.png');
  const e1 = art('after', 'e1', '/s/e.png');
  const d2 = art('after', 'd2', '/s/d.png');
  const c3 = art('after', 'c3', '/s/c.png');
  assert.deepEqual(singleIds(c1, c2, d1, e1, d2, c3), [e1.id, d2.id, c3.id]);
  const docs = [art('document', 'x1', '/s/x.md'), art('document', 'y1', '/s/y.md'), art('document', 'x2', '/s/x.md'), art('document', 'z1', '/s/z.md')];
  assert.deepEqual(shape(pairEvidence(docs)).documents, [docs[1].id, docs[2].id, docs[3].id]);
});

test('singles and pairs formed out of order still come back in registration order', () => {
  const b0 = art('before', 'x', '/s/x/one-before.png');
  const g0 = art('after', 'x', '/s/x/gamma.png');
  const b1 = art('before', 'x', '/s/x/two-before.png');
  const a1 = art('after', 'x', '/s/x/two-after.png');
  const b2 = art('before', 'x', '/s/y/one-before.png');
  const a2 = art('after', 'x', '/s/x/one-after.png');
  const d0 = art('diagram', 'x', '/s/x/delta.png');
  const result = pairEvidence([b0, g0, b1, a1, b2, a2, d0]);
  assert.deepEqual(shape(result), { pairs: [[b0.id, a2.id], [b1.id, a1.id]], singles: [g0.id, b2.id, d0.id], documents: [] });
  const many = [];
  for (let n = 0; n < 12; n++) many.push(art('after', 'n' + n, '/s/x/n' + n + '.png'));
  const other = [];
  for (let n = 0; n < 12; n++) other.push(art('before', 'n' + n, '/s/y/n' + n + '-before.png'));
  const mixed = [];
  for (let n = 0; n < 12; n++) mixed.push(many[n], other[(n * 5) % 12]);
  const result2 = pairEvidence(mixed);
  assert.deepEqual(result2.singles.map(item => item.id), mixed.map(item => item.id));
});

test('a file the viewer cannot show is a document even when it carries a side', () => {
  const before = art('before', 'Board', '/s/x/board-before.gif');
  const after = art('after', 'Board', '/s/x/board-after.gif');
  assert.deepEqual(shape(pairEvidence([before, after])), { pairs: [], singles: [], documents: [before.id, after.id] });
  const pdfBefore = art('document', 'BEFORE: report', '/s/x/report-before.pdf');
  const pdfAfter = art('document', 'AFTER: report', '/s/x/report-after.pdf');
  assert.deepEqual(shape(pairEvidence([pdfBefore, pdfAfter])).documents, [pdfBefore.id, pdfAfter.id]);
  const rawBefore = art('document', 'BEFORE: log', '/s/x/log-before.log');
  assert.deepEqual(shape(pairEvidence([rawBefore])), { pairs: [], singles: [], documents: [rawBefore.id] });
  const diagramText = art('diagram', 'Before: flow', '/s/x/flow.txt');
  assert.deepEqual(shape(pairEvidence([diagramText])), { pairs: [], singles: [], documents: [diagramText.id] });
});

test('a text document with no side is a document and one with a side is a text capture', () => {
  const plain = art('document', 'Plan', '/s/x/plan.md');
  const sided = art('document', 'AFTER: plan output', '/s/x/plan.txt');
  assert.deepEqual(shape(pairEvidence([plain, sided])), { pairs: [], singles: [sided.id], documents: [plain.id] });
});

const marks = result => ({
  before: result.before.map(line => (line.removed ? '-' : ' ') + line.text),
  after: result.after.map(line => (line.added ? '+' : ' ') + line.text),
});

test('lineDiff gives exact marked output, breaking a tie by removing from the before first', () => {
  assert.deepEqual(marks(lineDiff('a\nb', 'b\na')), { before: ['-a', ' b'], after: [' b', '+a'] });
  assert.deepEqual(marks(lineDiff('a', 'b')), { before: ['-a'], after: ['+b'] });
  assert.deepEqual(marks(lineDiff('a\nb', 'a\nb')), { before: [' a', ' b'], after: [' a', ' b'] });
  assert.deepEqual(marks(lineDiff('', '')), { before: [], after: [] });
  assert.deepEqual(marks(lineDiff('a\nb\nc', '')), { before: ['-a', '-b', '-c'], after: [] });
  assert.deepEqual(marks(lineDiff('', 'x\ny')), { before: [], after: ['+x', '+y'] });
  assert.deepEqual(marks(lineDiff('a\nb\nc', 'a')), { before: [' a', '-b', '-c'], after: [' a'] });
  assert.deepEqual(marks(lineDiff('c', 'a\nb\nc')), { before: [' c'], after: ['+a', '+b', ' c'] });
  assert.deepEqual(marks(lineDiff('a\nb\nc\nd', 'd\nc\nb\na')), { before: ['-a', '-b', '-c', ' d'], after: [' d', '+c', '+b', '+a'] });
  assert.deepEqual(marks(lineDiff('b\nx', 'a\nb')), { before: [' b', '-x'], after: ['+a', ' b'] });
  assert.deepEqual(marks(lineDiff('x\nb', 'b\ny')), { before: ['-x', ' b'], after: [' b', '+y'] });
  assert.deepEqual(marks(lineDiff('x\ny\nb', 'b\na')), { before: ['-x', '-y', ' b'], after: [' b', '+a'] });
  assert.deepEqual(marks(lineDiff('a\nb\nb', 'b\nc\nb')), { before: ['-a', ' b', ' b'], after: [' b', '+c', ' b'] });
});

test('lineDiff treats trailing blanks of any length as no difference and keeps the original text', () => {
  const result = lineDiff('a   \nb\t\t \nc', 'a\nb\nc  ');
  assert.deepEqual(marks(result), { before: [' a   ', ' b\t\t ', ' c'], after: [' a', ' b', ' c  '] });
  assert.deepEqual(marks(lineDiff('a  \n  \nb', 'a\n\nb')), { before: [' a  ', '   ', ' b'], after: [' a', ' ', ' b'] });
  assert.deepEqual(marks(lineDiff(' a', 'a')), { before: ['- a'], after: ['+a'] });
  assert.deepEqual(marks(lineDiff('a b', 'a  b')), { before: ['-a b'], after: ['+a  b'] });
  assert.deepEqual(marks(lineDiff('a', 'a.')), { before: ['-a'], after: ['+a.'] });
  assert.deepEqual(marks(lineDiff('a  ', 'a\t')), { before: [' a  '], after: [' a\t'] });
});

const seeded = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const trimmed = line => line.replace(/[ \t]+$/, '');

const lcsLength = (a, b) => {
  const rows = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) rows[i][j] = a[i - 1] === b[j - 1] ? rows[i - 1][j - 1] + 1 : Math.max(rows[i - 1][j], rows[i][j - 1]);
  return rows[a.length][b.length];
};

const checkDiff = (a, b) => {
  const result = lineDiff(a.join('\n'), b.join('\n'));
  const label = JSON.stringify([a, b]);
  assert.deepEqual(result.before.map(line => line.text), a, label);
  assert.deepEqual(result.after.map(line => line.text), b, label);
  const keptBefore = result.before.filter(line => !line.removed).map(line => trimmed(line.text));
  const keptAfter = result.after.filter(line => !line.added).map(line => trimmed(line.text));
  assert.deepEqual(keptBefore, keptAfter, label);
  assert.equal(keptBefore.length, lcsLength(a.map(trimmed), b.map(trimmed)), label);
  assert.ok(result.before.every(line => !line.added) && result.after.every(line => !line.removed), label);
};

test('lineDiff keeps both sides whole and leaves exactly the longest common subsequence unmarked', () => {
  const random = seeded(20260701);
  const alphabet = ['a', 'b', 'c', 'd', 'a ', 'b\t', '  e'];
  const make = size => Array.from({ length: size }, () => alphabet[Math.floor(random() * alphabet.length)]);
  let cases = 0;
  for (const [maxA, maxB] of [[3, 3], [6, 6], [10, 4], [4, 10], [12, 12], [25, 25], [40, 8], [8, 40]]) {
    for (let n = 0; n < 60; n++) {
      checkDiff(make(Math.floor(random() * (maxA + 1))), make(Math.floor(random() * (maxB + 1))));
      cases++;
    }
  }
  assert.equal(cases, 480);
});

test('lineDiff on every pair of short sequences over two letters finds the longest common subsequence', () => {
  const all = [];
  for (let length = 0; length <= 4; length++) for (let bits = 0; bits < 1 << length; bits++) all.push(Array.from({ length }, (_, k) => (bits >> k) & 1 ? 'b' : 'a'));
  for (const a of all) for (const b of all) checkDiff(a, b);
});
