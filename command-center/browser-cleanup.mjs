import { rmSync } from 'node:fs';

const timer = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function removeRoot(root, leftovers = [], { remove = rmSync, wait = timer, retries = 10, delayMs = 500 } = {}) {
  const processes = Array.isArray(leftovers) ? leftovers : [];
  let failure;
  if (root) {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (attempt > 0) await wait(delayMs);
      try {
        remove(root, { recursive: true, force: true });
        failure = undefined;
        break;
      } catch (error) {
        failure = error;
      }
    }
  }
  const lines = [];
  if (failure) lines.push(`Could not remove the temporary folder ${root}: ${failure.code ?? failure.message}`);
  if (processes.length > 0) lines.push(`Browser close reported: ${processes.join('; ')}`);
  if (lines.length > 0) throw new Error(lines.join('\n'));
}
