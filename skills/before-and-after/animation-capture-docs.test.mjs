import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("before-and-after shoots an animated state inside its hold", () => {
  says("./SKILL.md", "A state that shows only during an animation, such as a highlight that fades, is shot while the animated property holds its full value. Read the keyframes and the duration: a 1.6 s highlight held from 0% to 40% must be shot within its first 0.64 s, because the fade starts long before the animation ends.");
});
