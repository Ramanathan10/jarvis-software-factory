import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("before-and-after report reads the values in the evidence, not only the counts", () => {
  says("./SKILL.md", "- The local paths of the images Read the values in the evidence, not only the counts. A value most lines or rows share, or a default such as an all-zero GUID or 0, is explained in the report before the owner is asked to accept it. A pair of images is the evidence.");
});
