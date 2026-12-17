import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('./SKILL.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = phrase => assert.ok(skill.includes(phrase), 'SKILL.md does not say: ' + phrase);

test('captures are uploaded only to a private repository, by a gh that can, after a look at each file', () => {
  says('`gh repo view --json visibility` answers `PRIVATE` or `INTERNAL`; `gh pr create --help` lists `--attach`');
  says('it shows no secret, personal data or real customer content');
  says('so can everyone if the repository is ever made public');
});

test('a capture that is not uploaded is named by caption and file name, never by its local path', () => {
  says("list each file's caption and file name, never its local path, in the Evidence section");
  says('such as a `gh` that needs upgrading to 2.99.0');
  says('no local path may remain in it');
  assert.ok(!skill.includes('caption and local path'));
});

test('step 6 says how images and recordings are written so GitHub shows them, and keeps them on a later update', () => {
  says('with one `--attach <file>` for each newest registered before, after, recording or diagram file');
  says('a recording as `![](<path>)` alone in its own paragraph, which makes it a player');
  says('keep its uploaded addresses; attach only a capture registered since');
});
