import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const flat = path => read(path).replace(/\s+/g, ' ');
const PR = 'skills/pull-request/SKILL.md';

const replies = () => {
  const body = read(PR);
  const start = body.indexOf('\n### Replies\n');
  assert.ok(start >= 0, 'the pull-request skill has no ### Replies section');
  const rest = body.slice(start + 1);
  const end = rest.slice(4).search(/\n##+ |\n\*\*A lesson PR/);
  return (end < 0 ? rest : rest.slice(0, end + 4)).replace(/\s+/g, ' ');
};
const between = (from, to) => {
  const body = read(PR);
  const section = body.slice(body.indexOf(from));
  const start = section.search(new RegExp('^' + to + '\\. ', 'm'));
  assert.ok(start >= 0, 'no step ' + to + ' in ' + from);
  return section.slice(start).split('\n')[0];
};

test('the pull-request skill states once what a reply says', () => {
  assert.equal(read(PR).split('\n### Replies\n').length - 1, 1);
  const text = replies();
  assert.match(text, /whether we agree/i);
  assert.match(text, /what changed or why nothing did/i);
});

test('a reply never mentions the factory\'s procedure', () => {
  const text = replies();
  assert.match(text, /never mentions?/i);
  for (const term of [/stages/i, /step numbers/i, /story ids/i, /event numbers/i, /handoffs/i, /worker names/i, /Command Center/]) assert.match(text, term);
});

test('no reply is posted before the owner answers or before the fix is pushed, and an owner-answered thread gets none', () => {
  const text = replies();
  assert.match(text, /before the owner answers/i);
  assert.match(text, /between (their|the) answer and the push/i);
  assert.match(text, /commit link/i);
  assert.match(text, /resolved?/i);
  assert.match(text, /CI need not|without waiting for CI|does not wait for CI/i);
  assert.match(text, /thread the owner answered[^.]*no reply/i);
});

test('no shipped skill or doc tells a worker to reply that a thread is going back to build', () => {
  const skills = readdirSync(new URL('skills/', root), { recursive: true }).map(String).filter(name => name.endsWith('.md')).map(name => 'skills/' + name.replaceAll('\\', '/'));
  for (const path of [...skills, 'mission-console/README.md', 'docs/adr/0020-pr-review-is-a-detour-run-by-hawkeye.md']) {
    assert.doesNotMatch(flat(path), /repl(y|ies)[^.]{0,80}going back to build|going[- ]back reply|that it becomes a follow-up story/i, path);
  }
});

test('publishing replies right after the push, and PR review steps 2, 6 and 8 point to Replies', () => {
  const publishing = read(PR).slice(read(PR).indexOf('### Publishing'), read(PR).indexOf('### PR review'));
  assert.match(publishing, /git push[\s\S]*prOwed[\s\S]*Replies/);
  for (const number of [2, 6, 8]) assert.match(between('### PR review', number), /Replies/, 'step ' + number);
  assert.match(between('### PR review', 8), /post nothing/i);
  assert.match(between('### PR review', 8), /`thread`/);
});

test('a lesson PR reply for separate work links the issue or says it will be handled separately', () => {
  const lesson = read(PR).split('\n').find(line => line.startsWith('**A lesson PR.**'));
  assert.match(lesson, /handled separately/);
  assert.match(lesson, /issue/);
  assert.match(lesson, /Replies/);
});

test('greploop and the Jarvis PR review row point to Replies', () => {
  assert.match(flat('skills/greploop/SKILL.md'), /Replies/);
  assert.doesNotMatch(flat('skills/greploop/SKILL.md'), /what changed and how it was verified/);
  const row = read('skills/jarvis/SKILL.md').split('\n').find(line => line.startsWith('| 8. PR review'));
  assert.match(row, /Replies/);
});

test('Jarvis staffs a CI worker when pr-ready is refused for a missing reply', () => {
  for (const path of ['skills/jarvis/SKILL.md', 'skills/jarvis/BACKGROUND.md', 'skills/jarvis/RUNBOOK.md']) {
    assert.match(flat(path), /missing reply/i, path);
  }
});

test('publishing also replies to sent-back findings that have no thread id', () => {
  const step = between('### Publishing', 5);
  assert.match(step, /`to-build` entr(y|ies) (that has|with) no `thread`/);
  assert.match(step, /`return-to-build` events/);
  assert.match(step, /readOnly:true/);
  assert.match(step, /[Ss]kip[^.]*answered/);
});

test('step 8 lists a finding with no review thread as a to-build entry', () => {
  const step = between('### PR review', 8);
  assert.match(step, /review body/);
  assert.match(step, /rejecting vote/);
  assert.match(step, /`author` and `comment`[^.]*no `path`/);
});

test('a CI worker counts only a reply since the send-back and does not wait without limit', () => {
  const paragraph = read(PR).split('\n').find(line => line.includes('refused for a missing reply'));
  assert.match(paragraph, /unless a reply of yours since its `since`/);
  assert.match(paragraph, /ten minutes/);
  assert.match(paragraph, /`question`[^.]*still owed/);
});

test('step 8 says an Azure DevOps comment is a thread, so its to-build entry carries thread with no path', () => {
  const sentence = between('### PR review', 8).split(/(?<=\.) /).find(text => /Azure DevOps/.test(text) && /every (\w+ )?comment\b[^.]*\bis a thread/i.test(text));
  assert.ok(sentence, 'step 8 does not say every Azure DevOps comment is a thread');
  assert.match(sentence, /`thread`/);
  assert.match(sentence, /(no|without a) `path`/);
});

for (const [name, source] of [['Replies', replies], ['the spec', () => flat('docs/specs/story/reply-33-plain-pr-replies.md')]]) {
  test(name + ' gives only a GitHub conversation comment the reply only', () => {
    const sentences = source().split(/(?<=\.) /).filter(sentence => /conversation comment[^.]*reply only/i.test(sentence));
    assert.ok(sentences.length, name + ' does not say which conversation comment gets the reply only');
    for (const sentence of sentences) assert.match(sentence, /GitHub/);
  });
}

test('publishing names a GitHub conversation comment among the findings with no thread', () => {
  const list = between('### Publishing', 5).match(/no `thread`[^().]*\(([^)]*)\)/);
  assert.ok(list, 'step 5 does not list the findings that have no `thread`');
  assert.match(list[1], /GitHub conversation comment|conversation comment on GitHub/);
});

const missingReply = () => {
  const paragraph = read(PR).split('\n').find(line => line.includes('refused for a missing reply'));
  const start = paragraph.indexOf('refused for a missing reply');
  const end = paragraph.indexOf('refused for "CI failed"', start);
  assert.ok(end > start, 'the missing-reply case is not followed by the "CI failed" case');
  return paragraph.slice(paragraph.lastIndexOf('. ', start) + 2, end);
};

test('a CI worker releases once nothing is owed and only then sends pr-ready', () => {
  const text = missingReply();
  assert.match(text, /`story\.prOwed` is empty|empty `story\.prOwed`/);
  assert.match(text, /`release-worker`[\s\S]{0,120}?`pr-ready`|`pr-ready`[^.]{0,80}\bafter\b[^.]{0,80}`release-worker`/);
});

const WITHOUT_AGAIN = /without (replying|posting( (a|another|a second|a new))? repl|a(nother| second| new) reply)/i;
for (const [name, source] of [
  ['Publishing step 5', () => between('### Publishing', 5)],
  ['PR review step 2', () => between('### PR review', 2)],
  ['the CI worker paragraph', missingReply],
]) {
  test(name + ' resolves an already answered, still unresolved thread without replying again', () => {
    const text = source();
    const at = text.search(WITHOUT_AGAIN);
    assert.ok(at >= 0, name + ' does not say to resolve without replying again');
    const near = text.slice(Math.max(0, at - 350), at + 300);
    assert.match(near, /resolv/i);
    assert.match(near, /\bunresolved\b|not (yet )?(been )?resolved|still (open|active)/i);
    assert.match(near, /no (later|newer) (comment|reply)|(nobody|no one|nothing)( else)?( has)?( been)? (commented|written|replied|posted|said)[^.]*\b(after|since)\b|no comment[^.]*\b(after|since|later|newer)\b|(newest|latest|last) comment/i);
  });
}

test('a pr-ready refused for an unresolved thread takes the same path', () => {
  const sentences = missingReply().split(/(?<=\.) (?=[A-Z`])/);
  assert.ok(sentences.some(sentence => /refus/i.test(sentence) && /\bunresolved\b/i.test(sentence)),
    'the CI worker paragraph does not say what to do when pr-ready is refused for an unresolved thread');
});
