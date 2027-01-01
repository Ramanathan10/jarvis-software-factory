import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './probe-lib.mjs';

const ask = (s, question = 'q', options = ['All', 'Selected']) => s.record('question', { question, prompt: 'Which?', options, recommended: 0 });
const answered = s => s.store.history(s.id).find(event => event.type === 'answer');

test('stores the note on the question and leaves the answer as it was', t => {
  const s = setup(t); ask(s);
  s.record('answer', { question: 'q', answer: 1, note: 'Only these matter.' });
  const question = s.story().questions.find(item => item.id === 'q');
  assert.equal(question.note, 'Only these matter.');
  assert.equal(question.answer, 'Selected');
});

test('the history entry shows the answer and the note', t => {
  const s = setup(t); ask(s);
  s.record('answer', { question: 'q', answer: 1, note: 'Only these matter.' });
  assert.match(answered(s).detail, /Selected/);
  assert.match(answered(s).detail, /Only these matter\./);
});

test('without a note nothing changes', t => {
  const s = setup(t); ask(s);
  s.record('answer', { question: 'q', answer: 0 });
  assert.equal(answered(s).detail, 'All');
  assert.equal('note' in s.story().questions[0], false);
});

test('refuses a long note and a note that is not text, and records nothing', t => {
  const s = setup(t); ask(s);
  for (const note of ['x'.repeat(501), 7, { a: 1 }]) assert.throws(() => s.record('answer', { question: 'q', answer: 0, note }));
  assert.equal(s.story().questions[0].answer, undefined);
  s.record('answer', { question: 'q', answer: 0, note: 'x'.repeat(500) });
});

test('other events still refuse a note', t => {
  const s = setup(t);
  assert.throws(() => s.record('plan', { comparison: false, detail: 'Plan.', note: 'x' }));
});

test('a custom answer and a mode question keep working with a note', t => {
  const s = setup(t);
  s.record('question', { question: 'mode', prompt: 'Mode?', options: ['Fast', 'Standard', 'Strict'], recommended: 0, modeChoice: true });
  s.record('answer', { question: 'mode', answer: 2, note: 'Risky.' });
  assert.equal(s.story().mode, 'strict');
  ask(s, 'free');
  s.record('answer', { question: 'free', answer: 'Neither', note: 'See thread.' });
  assert.equal(s.story().questions.find(item => item.id === 'free').answer, 'Neither');
});

test('the note survives reopening the database', t => {
  const s = setup(t); ask(s);
  s.record('answer', { question: 'q', answer: 0, note: 'Kept.' });
  assert.equal(s.open().snapshot()[0].questions[0].note, 'Kept.');
});

test('a replayed request with the same key records one answer', t => {
  const s = setup(t); ask(s);
  const input = { story: s.id, type: 'answer', question: 'q', answer: 0, note: 'Once.', key: 'same', revision: s.story().revision };
  s.store.record(input); s.store.record(input);
  assert.equal(s.store.history(s.id).filter(event => event.type === 'answer').length, 1);
});
