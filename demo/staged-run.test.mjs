import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import { freePort, sandbox, sleep } from './test-demo.mjs';

const lanes = {
  scout: 'Plan', planning: 'Plan', approval: 'Plan', building: 'Build', gates: 'Build', mutation: 'Build',
  publishing: 'Ship', ci: 'Ship', merge: 'Ship',
};
const board = list => Object.fromEntries(list.map(story => [story.id, lanes[story.phase] ?? story.phase]));
const afterReview = ['building', 'gates', 'mutation', 'review', 'comparison', 'publishing', 'ci', 'merge', 'retro', 'lessons', 'closed'];
const tests = ['testing', 'red', 'building', 'gates', 'mutation', 'review'];
const firstPass = ['scout', 'planning', 'approval', ...tests, ...afterReview];
const sentBack = ['scout', 'planning', 'approval', 'planning', 'approval', ...tests, ...afterReview];
const lessonUrl = 'https://lumen-notes.example/lumen-notes-demo/factory-skills/pull/31';
const pageBreak = 'A long note breaks between lines, never through one.';
const tableComment = 'Also cover a note that is one long table.';
const otherComment = 'Keep the file name short.';
const typedName = 'The note\'s title, then the notebook name';

const open = story => story.questions.filter(question => !question.answer && !question.withdrawn);
const phases = history => history.map(event => event.phase).filter((phase, at, all) => phase !== all[at - 1]);
const find = (list, id) => list.find(story => story.id === id);

function section(text, heading) {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = lines.findIndex(line => line.trim() === '## ' + heading);
  if (start < 0) return undefined;
  const length = lines.slice(start + 1).findIndex(line => /^## /.test(line));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n');
}

const numbered = text => (text.match(/^\s*\d+\.\s/gm) ?? []).length;
const headings = text => text.replace(/\r/g, '').split('\n').filter(line => /^## /.test(line)).map(line => line.slice(3).trim());

async function until(demo, what, check, ms = 90000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = check(await demo.stories());
    if (found) return found;
    if (Date.now() > deadline) {
      const tail = (await demo.history('LUMEN-12')).slice(-8).map(event => event.type + ' (' + event.phase + '): ' + event.detail);
      assert.fail('Timed out waiting for ' + what + '.\n' + tail.join('\n') + '\n' + demo.output);
    }
    await sleep(100);
  }
}

const card = list => {
  const main = find(list, 'LUMEN-12');
  if (main.worker?.turn || main.releasedWorker) return;
  return main.phase === 'approval' || open(main).length ? main : undefined;
};

async function ownerCard(demo, what, phase) {
  const main = await until(demo, what, card);
  assert.equal(main.phase, phase, what);
  await sleep(2500);
  const still = find(await demo.stories(), 'LUMEN-12');
  assert.equal(still.phase, phase, 'the story moved past ' + what + ' before the owner acted');
  assert.deepEqual(open(still).map(question => question.id), open(main).map(question => question.id));
  assert.equal(still.plan, main.plan);
  return still;
}

const answer = (demo, story, question, text) => demo.decide({ story: story.id, type: 'answer', question, answer: text ?? story.questions.find(item => item.id === question).recommended });

async function answerQuestions(demo) {
  const asked = await ownerCard(demo, 'the planning questions', 'planning');
  assert.deepEqual(open(asked).map(question => question.id).toSorted(), ['attachments', 'file-name']);
  assert.ok(asked.draftPlan?.text, 'no working plan is shown beside the questions');
  const [attachments, name] = ['attachments', 'file-name'].map(id => asked.questions.find(question => question.id === id));
  assert.ok(attachments.options.length >= 2 && Number.isInteger(attachments.recommended));
  assert.ok(name.options.length >= 2 && Number.isInteger(name.recommended));
  assert.match(name.prompt, /What should the exported file be called\?/);
  assert.match(attachments.options[attachments.recommended], /Yes, list them at the end/);
  assert.match(name.options[name.recommended], /^The note's title$/);
  await demo.decide({ story: 'LUMEN-12', type: 'answer', question: 'attachments', answer: attachments.options[attachments.recommended] });
  await demo.decide({ story: 'LUMEN-12', type: 'answer', question: 'file-name', answer: typedName });
  return { attachments: attachments.options[attachments.recommended], name: typedName };
}

function checkFeaturePlan(plan, answers, criteria) {
  assert.ok(plan.length < 16000);
  assert.deepEqual(headings(plan).filter(name => ['Problem', 'Settled decisions', 'Design', 'Acceptance criteria', 'Test level', 'Run decisions'].includes(name)),
    ['Problem', 'Settled decisions', 'Design', 'Acceptance criteria', 'Test level', 'Run decisions']);
  const decisions = section(plan, 'Settled decisions');
  assert.ok(decisions.includes(answers.attachments), 'the plan does not quote the attachments answer');
  assert.ok(decisions.includes(answers.name), 'the plan does not quote the typed file name verbatim');
  assert.equal(numbered(section(plan, 'Acceptance criteria')), criteria);
  assert.ok(section(plan, 'Acceptance criteria').includes(pageBreak));
}

async function designText(demo, story, home) {
  const designs = story.artifacts.filter(artifact => artifact.kind === 'document' && /design[^\\/]*\.md$/i.test(artifact.path));
  assert.ok(designs.length >= 1, 'no design document is registered');
  const design = designs.at(-1);
  const inside = relative(home, design.path);
  assert.ok(!inside.startsWith('..') && !isAbsolute(inside), design.path + ' is outside the demo home');
  const media = await fetch(demo.origin + '/api/media?story=' + story.id + '&id=' + encodeURIComponent(design.id));
  assert.equal(media.status, 200);
  return { text: await media.text(), file: readFileSync(design.path, 'utf8') };
}

const sameText = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

async function reviewSendBack(demo) {
  const history = await demo.history('LUMEN-12');
  const returns = history.filter(event => event.type === 'return-to-build');
  assert.equal(returns.length, 1);
  assert.equal(returns[0].phase, 'building');
  assert.match(returns[0].detail, /page-break criterion has no test: a long line splits across two pages/);
  const passed = history.filter(event => event.type === 'handoff' && event.phase === 'comparison');
  assert.equal(passed.length, 1);
  assert.ok(passed[0].seq > returns[0].seq);
  assert.deepEqual(history.filter(event => event.type === 'comparison-choice' || event.phase === 'comparison-choice'), [], 'the demo story runs the new route and never reaches the owner decision');
  return history;
}

async function lumen13(demo) {
  const found = await until(demo, 'LUMEN-13 to wait at its plan approval', list => {
    const story = find(list, 'LUMEN-13');
    return story?.phase === 'approval' && !story.worker?.turn && !story.releasedWorker && story;
  }, 120000);
  assert.equal(found.repo, 'lumen-notes-demo/lumen-notes');
  assert.equal(found.questions.length, 0);
  assert.deepEqual(open(found), []);
  assert.equal(found.blocked, undefined);
  const plan = found.plan;
  assert.deepEqual(headings(plan).filter(name => ['Reproduction', 'Root cause', 'Fix', 'Acceptance criteria', 'Test level'].includes(name)),
    ['Reproduction', 'Root cause', 'Fix', 'Acceptance criteria', 'Test level']);
  assert.equal(numbered(section(plan, 'Acceptance criteria')), 3);
  assert.match(plan, /Searching 'cafe' misses a note titled 'Café'/);
  assert.match(plan, /accent/i);
  assert.match(plan, /regression test/i);
  const history = await demo.history('LUMEN-13');
  assert.ok(history.some(event => /Searching 'cafe' misses a note titled 'Café'/.test(event.detail ?? '')), 'the scout recorded no reproduction');
  assert.ok(history.some(event => /without folding accents/i.test(event.detail ?? '')), 'the scout recorded no root cause');
  assert.deepEqual(phases(history), ['scout', 'planning', 'approval']);
  const created = history.filter(event => event.type === 'create');
  assert.equal(created.length, 1);
  const main = await demo.history('LUMEN-12');
  const passed = main.filter(event => event.type === 'handoff' && event.phase === 'comparison');
  assert.equal(passed.length, 1);
  assert.ok(created[0].seq > passed[0].seq, 'LUMEN-13 was created (seq ' + created[0].seq + ') before the passing review handoff (seq ' + passed[0].seq + ')');
  return found;
}

async function toComparison(demo, home, { approvePlan }) {
  const asked = await answerQuestions(demo);
  const first = await ownerCard(demo, 'the plan approval', 'approval');
  checkFeaturePlan(first.plan, asked, 5);
  assert.doesNotMatch(first.plan, /Your comments/);
  assert.deepEqual((await demo.stories()).map(story => story.id), ['LUMEN-12'], 'LUMEN-13 exists before LUMEN-12\'s review has passed');
  let approved = first;
  if (!approvePlan) {
    await demo.decide({
      story: 'LUMEN-12', type: 'plan-feedback', planSeq: first.planSeq, note: 'Mostly there.',
      comments: [{ quote: pageBreak, comment: tableComment }, { quote: 'Problem', comment: otherComment }],
    });
    const back = await until(demo, 'the story to return to planning', list => find(list, 'LUMEN-12').phase === 'planning' && find(list, 'LUMEN-12'));
    assert.equal(back.feedback.comments.length, 2);
    approved = await ownerCard(demo, 'the revised plan approval', 'approval');
    assert.notEqual(approved.plan, first.plan);
    const opening = approved.plan.slice(0, 1500);
    assert.match(opening, /Your comments/);
    for (const text of [pageBreak, tableComment, 'Problem', otherComment]) assert.ok(approved.plan.includes(text), 'the revised plan does not quote ' + text);
    assert.ok(approved.plan.indexOf(tableComment) < approved.plan.indexOf('## Settled decisions'), 'the comments are not quoted first');
    assert.match(approved.plan, /Changed after your comments/);
    checkFeaturePlan(approved.plan, asked, 6);
    assert.match(section(approved.plan, 'Acceptance criteria'), /table/i);
    assert.match(section(approved.plan, 'Test level'), /table/i);
    assert.ok(!section(approved.plan, 'Acceptance criteria').includes(otherComment));
  }
  await demo.decide({ story: 'LUMEN-12', type: 'approve', planSeq: approved.planSeq });
  const design = await designText(demo, find(await demo.stories(), 'LUMEN-12'), home);
  assert.ok(sameText(design.text, approved.plan), 'the plan reader does not show the approved plan');
  assert.equal(design.file, design.text);
  const compared = await ownerCard(demo, 'the comparison card', 'comparison');
  assert.equal(open(compared).length, 1);
  assert.equal((await demo.stories()).find(story => story.id === 'LUMEN-12').pr, undefined);
  for (const kind of ['before', 'after']) {
    const shown = compared.artifacts.find(artifact => artifact.kind === kind);
    assert.equal(basename(shown?.path ?? ''), 'lumen-export-' + kind + '.png');
    assert.ok(statSync(shown.path).size < 100 * 1024);
    const media = await fetch(demo.origin + '/api/media?story=LUMEN-12&id=' + encodeURIComponent(shown.id));
    assert.equal(media.status, 200);
    await media.arrayBuffer();
  }
  return { compared, approved, asked };
}

test('the whole demo runs from scout to closed through a plan send-back, stopping only at the owner\'s cards', { timeout: 420000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = box.launch([String(await freePort()), '--home', home, '--pace', '0', '--no-open']);
  await demo.ready;
  const start = await demo.stories();
  assert.deepEqual(start.map(story => story.id), ['LUMEN-12']);
  assert.equal(lanes[start[0].phase], 'Plan');
  assert.equal(start.filter(story => story.phase === 'closed').length, 0);

  const { compared, approved } = await toComparison(demo, home, { approvePlan: false });
  const history = await reviewSendBack(demo);
  assert.equal(history.filter(event => event.type === 'plan-feedback').length, 1);
  assert.equal(history.filter(event => event.type === 'assign-worker' && event.phase === 'planning').length, 2);

  const second = await lumen13(demo);
  assert.equal(find(await demo.stories(), 'LUMEN-12').phase, 'comparison');
  assert.equal(second.id, 'LUMEN-13');
  assert.deepEqual(board((await demo.stories()).filter(story => story.id === 'LUMEN-13')), { 'LUMEN-13': 'Plan' });

  await answer(demo, compared, open(compared)[0].id);
  const closed = await until(demo, 'LUMEN-12 to close', list => find(list, 'LUMEN-12').phase === 'closed' && list, 180000);
  await sleep(2000);
  const last = await demo.stories();
  const main = find(closed, 'LUMEN-12');
  assert.equal(main.pr, 'https://lumen-notes.example/pull/12');
  assert.equal(main.retro.lessonPrs.length, 1);
  assert.equal(main.retro.lessonPrs[0].url, lessonUrl);
  assert.match(main.retro.detail ?? '', /When a plan states a layout rule, its acceptance criteria name the test that proves it\./);
  assert.equal(last.filter(story => story.phase === 'closed').length, 1);
  for (const story of last) assert.equal(story.repo, 'lumen-notes-demo/lumen-notes', story.id);

  const final = await demo.history('LUMEN-12');
  assert.deepEqual(phases(final), sentBack);
  const lessons = final.filter(event => event.type === 'lesson-pr');
  assert.equal(lessons.length, 1);
  assert.equal(lessons[0].url ?? lessonUrl, lessonUrl);
  const observed = final.filter(event => event.type === 'pr-observed');
  assert.equal(observed.length, 1);
  assert.equal(observed[0].phase, 'lessons');
  assert.ok(JSON.stringify(observed[0]).includes('merged'));
  const handoffs = final.filter(event => event.type === 'handoff');
  assert.equal(handoffs.at(-1).phase, 'closed');

  const waiting = find(last, 'LUMEN-13');
  assert.equal(waiting.phase, 'approval');
  assert.equal(waiting.blocked, undefined);
  assert.ok(!(await demo.history('LUMEN-13')).some(event => event.type === 'approve'));
  assert.ok(sameText((await designText(demo, find(last, 'LUMEN-12'), home)).text, approved.plan), 'the approved plan changed after approval');

  const everything = (await Promise.all(['LUMEN-12', 'LUMEN-13'].map(id => demo.history(id)))).flat();
  assert.deepEqual(everything.filter(event => event.type === 'turn-ended' && event.worker?.lastTurn?.outcome !== 'ended'), []);
  assert.deepEqual((await demo.history('LUMEN-13')).filter(event => event.type === 'pr-observed'), []);

  const files = readdirSync(home, { recursive: true });
  assert.deepEqual(files.filter(path => /(^|[\\/])\.git$/.test(path)), []);
  assert.deepEqual(files.filter(path => basename(path) === 'calls.log'), []);
  assert.ok(files.some(path => basename(path) === 'lumen-12-design.md'));
  assert.ok(files.some(path => basename(path) === 'lumen-12-design-revised.md'));

  const fromHome = relative(homedir(), home);
  const name = userInfo().username.toLowerCase();
  if ((fromHome.startsWith('..') || isAbsolute(fromHome)) && !home.toLowerCase().includes(name)) {
    assert.ok(!JSON.stringify([last, everything]).toLowerCase().includes(name), 'the dashboard shows the user name');
  }

  assert.ok(box.started().some(turn => /scripted\.mjs$/.test(turn.args[0] ?? '')), 'no scripted turn was recorded');
  assert.equal(await demo.stop(), 0, demo.output);
  assert.deepEqual(box.leftovers(t), []);
  await assert.rejects(fetch(demo.origin + '/api/stories'));
  assert.equal(existsSync(home), false);
  assert.ok(box.untouched());
});

test('approving the first plan with no comments still shows the review send-back, the design and LUMEN-13', { timeout: 300000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const demo = box.launch([String(await freePort()), '--home', home, '--pace', '0', '--no-open']);
  await demo.ready;
  const { approved } = await toComparison(demo, home, { approvePlan: true });
  assert.doesNotMatch(approved.plan, /Your comments/);
  assert.doesNotMatch(approved.plan, /Changed after your comments/);
  await reviewSendBack(demo);
  const history = await demo.history('LUMEN-12');
  assert.equal(history.filter(event => event.type === 'plan-feedback').length, 0);
  assert.equal(history.filter(event => event.type === 'assign-worker' && event.phase === 'planning').length, 1);
  assert.deepEqual(phases(history).slice(0, 3 + tests.length), [...firstPass.slice(0, 3 + tests.length)]);
  await lumen13(demo);
  const compared = find(await demo.stories(), 'LUMEN-12');
  await answer(demo, compared, open(compared)[0].id);
  const closed = await until(demo, 'LUMEN-12 to close', list => find(list, 'LUMEN-12').phase === 'closed' && list, 180000);
  assert.deepEqual(phases(await demo.history('LUMEN-12')), firstPass);
  assert.equal(find(closed, 'LUMEN-12').retro.lessonPrs[0].url, lessonUrl);
  assert.equal(await demo.stop(), 0, demo.output);
  assert.deepEqual(box.leftovers(t), []);
  assert.equal(existsSync(home), false);
});

test('q stops turns that are still running, deletes the home, and a rerun shows the same starting board', { timeout: 240000 }, async t => {
  const box = sandbox(t);
  const home = join(box.root, 'demo-home');
  const port = String(await freePort());
  for (const round of [1, 2]) {
    const demo = box.launch([port, '--home', home, '--pace', '3', '--no-open']);
    await demo.ready;
    assert.deepEqual(board(await demo.stories()), { 'LUMEN-12': 'Plan' }, 'round ' + round);
    const running = await until(demo, 'a running worker turn', list => list.map(story => story.worker?.turn?.pid).find(Boolean), 60000);
    const working = box.leftovers(t);
    assert.ok(working.some(found => found.pid === running), 'the running turn is not found by its command line');
    assert.ok(working.some(found => /daemon\.mjs$/.test(found.args[0])), 'the daemon is not found by its command line');
    assert.equal(await demo.stop(), 0, demo.output);
    assert.deepEqual(box.leftovers(t), []);
    await assert.rejects(fetch(demo.origin + '/api/stories'));
    assert.equal(existsSync(home), false);
  }
});
