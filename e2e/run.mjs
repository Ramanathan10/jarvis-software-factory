import { readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { harnesses, row } from '../adapters/harnesses.mjs';
import { isMain } from '../mission-console/is-main.mjs';
import * as inApp from './in-app.mjs';
import { openRig } from './rig.mjs';

const folder = new URL('./scenarios/', import.meta.url);
const names = readdirSync(folder).filter(file => file.endsWith('.mjs')).map(file => file.slice(0, -4)).sort();
const load = name => import(new URL(name + '.mjs', folder));
const commandLine = Object.keys(harnesses).filter(name => harnesses[name].workers === 'command-line');
const inAppNames = Object.keys(harnesses).filter(name => harnesses[name].workers === 'in-app');
const known = name => {
  try {
    row(name);
    return true;
  } catch {
    return false;
  }
};
const usage = 'Usage: node e2e/run.mjs [harness] [scenario ...] [--keep] [--turn-seconds <n>]\n' +
  '       node e2e/run.mjs --list\n' +
  'Without a harness, every scenario runs once for each harness whose workers start from the command line (' + commandLine.join(', ') + '), except those its harnesses export leaves out\n' +
  'and ' + inApp.name + ' runs once for each harness whose workers run inside its app: ' + inAppNames.join(', ') + '\n' +
  'Scenarios: ' + names.join(', ');

export const selectRuns = (harnessNames, scenarios) => harnessNames.map(harness => ({
  harness,
  scenarios: scenarios.filter(scenario => !scenario.harnesses || scenario.harnesses.includes(harness)).map(scenario => scenario.name),
}));

export const refusal = (runs, appNames, scenarios) => runs.some(run => run.scenarios.length) || appNames.length ? '' :
  'None of the chosen harnesses runs these scenarios: ' + scenarios.map(scenario => scenario.name + (scenario.harnesses?.length ?
    ' runs only on ' + scenario.harnesses.join(', ') : ' runs on no harness')).join('; ') + '.';

export const passedLine = (runs, appNames, steps) => 'PASSED: ' + [
  ...runs.map(run => run.harness + ', ' + run.scenarios.length + (run.scenarios.length === 1 ? ' scenario' : ' scenarios')),
  ...appNames.length ? [appNames.join(', ') + ', ' + inApp.name] : [],
].join('; ') + ', ' + steps + ' steps';

async function main() {
  let values;
  let chosen;
  let entries;
  try {
    let positionals;
    ({ values, positionals } = parseArgs({ allowPositionals: true, options: {
      keep: { type: 'boolean' }, list: { type: 'boolean' },
      'turn-seconds': { type: 'string', default: '60' },
    } }));
    if (values.list) {
      for (const name of names) console.log(name + ' - ' + (await load(name)).title);
      return 0;
    }
    if (!(Number(values['turn-seconds']) > 0)) throw new Error('Give --turn-seconds a positive number.');
    const named = positionals.length && known(positionals[0]) ? positionals[0] : undefined;
    chosen = named ? positionals.slice(1) : positionals;
    const unknown = chosen.filter(name => !names.includes(name) && name !== inApp.name);
    if (unknown.length) throw new Error('Unknown scenario or harness: ' + unknown.join(', ') + '.');
    const wantsApp = chosen.includes(inApp.name);
    chosen = chosen.filter(name => name !== inApp.name);
    entries = (named ? [named] : [...(wantsApp && !chosen.length ? [] : commandLine), ...(chosen.length && !wantsApp ? [] : inAppNames)]).map(row);
    const other = entries.find(entry => !['command-line', 'in-app'].includes(entry.workers));
    if (other) throw new Error(other.name + ' starts no workers, so these checks cannot drive it.');
    if (named && entries[0].workers === 'in-app' && chosen.length) {
      throw new Error(entries[0].name + ' runs its workers inside its app, so only ' + inApp.name + ' runs for it.');
    }
    if (named && entries[0].workers === 'command-line' && wantsApp) {
      throw new Error(inApp.name + ' runs only for a harness whose workers run inside its app: ' + inAppNames.join(', ') + '.');
    }
  } catch (error) {
    console.error(error.message + '\n' + usage);
    return 2;
  }

  const tally = { steps: 0, failed: 0 };
  const failedScenarios = [];
  const selected = chosen.length ? chosen : names;
  const apps = entries.filter(entry => entry.workers === 'in-app');
  entries = entries.filter(entry => entry.workers === 'command-line');
  const loaded = new Map();
  for (const name of selected) loaded.set(name, await load(name));
  const picked = selected.map(name => ({ name, harnesses: loaded.get(name).harnesses }));
  const runs = selectRuns(entries.map(entry => entry.name), picked);
  const refused = refusal(runs, apps.map(entry => entry.name), picked);
  if (refused) {
    console.error(refused + '\n' + usage);
    return 2;
  }
  for (const entry of apps) {
    console.log('# ' + entry.name + ': ' + inApp.name + ': ' + inApp.title);
    const before = tally.failed;
    try {
      await inApp.runInApp({ entry, tally, keep: values.keep });
    } catch (error) {
      if (tally.failed === before) {
        tally.failed += 1;
        console.log('not ok - ' + entry.name + ': ' + inApp.name + ': ' + error.message);
      }
      failedScenarios.push(entry.name + ': ' + inApp.name);
    }
  }
  for (const [index, entry] of entries.entries()) {
    for (const name of runs[index].scenarios) {
      const scenario = loaded.get(name);
      console.log('# ' + entry.name + ': ' + name + ': ' + scenario.title);
      const before = tally.failed;
      let rig;
      try {
        rig = await openRig({ entry, turnMs: Number(values['turn-seconds']) * 1000, tally, profile: scenario.profile?.(entry) });
        await scenario.run(rig);
        await rig.step('every turn started and ended in order, none failed or was lost, and no worker is left running', () => rig.checkTurns());
        await rig.step('every worker and Jarvis turn ran the scripted program with ' + entry.name + '\'s start or resume arguments', () => rig.checkCalls());
      } catch (error) {
        if (tally.failed === before) {
          tally.failed += 1;
          console.log('not ok - ' + entry.name + ': ' + name + ': ' + error.message);
        }
      } finally {
        if (tally.failed > before) failedScenarios.push(entry.name + ': ' + name);
        await rig?.close({ keep: values.keep || tally.failed > before });
      }
    }
  }
  console.log(failedScenarios.length ? 'FAILED: ' + failedScenarios.join(', ') : passedLine(runs, apps.map(entry => entry.name), tally.steps));
  return failedScenarios.length ? 1 : 0;
}

if (isMain(import.meta.url)) process.exitCode = await main();
