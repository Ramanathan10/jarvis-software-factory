import { openStore } from '../mission-console/store.mjs';

export const slug = 'e2e-owner/greetings';

export function seed(rig, story, events) {
  const store = openStore(rig.db);
  try {
    for (const [at, [type, input]] of events.entries()) {
      const { revision } = store.snapshot().find(item => item.id === story);
      store.record({ story, type, revision, key: story + '-seed-' + at, ...input });
    }
    for (const event of store.pendingFor(story)) store.ack(event.seq);
  } finally {
    store.close();
  }
}

const handoff = detail => ['handoff', { detail, command: 'node --test' }];

export const toBuilding = [
  ['plan', { comparison: false, detail: 'E2E plan.' }],
  ['approve', {}],
  handoff('E2E tests ready.'),
  handoff('E2E red.'),
];

export const toPublishing = [...toBuilding, handoff('E2E green.'), handoff('E2E gates.'), handoff('E2E mutation.'), handoff('E2E review.')];
