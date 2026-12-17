import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const flat = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const says = (path, phrase) => assert.ok(flat(path).includes(phrase), path + ' does not say: ' + phrase);

test("publishing step 6 keeps an Azure DevOps description under 4000 characters", () => {
  says("./SKILL.md", "with `--work-items <id>` when the work item is an Azure DevOps work item. On Azure DevOps, keep the description under 4000 characters: link the committed spec instead of pasting it, give text evidence as a short summary with the local path of any file that holds it, and count the description file's characters before `az repos pr create` and before `az repos pr update`. When the spec is not committed, give a short summary of it and say the full spec is in the Command Center.");
});

test("the Azure DevOps evidence sentence points to the length rule in step 6", () => {
  says("./SKILL.md", "On Azure DevOps, give the comparison in words and list each file in the Evidence section; do not upload. Text evidence follows the length rule in Publishing step 6.");
});
