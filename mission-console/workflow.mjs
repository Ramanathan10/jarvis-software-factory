const policies = {
  fast: 'For a low-risk change that touches no risky code. Use a short plan, targeted checks and a one-line retro. Write failing tests first for behavior changes and get an independent review of them; prose and formatting may use a focused self-review. If after approval the change touches risky code or is more than low-risk, stop and release the worker. Have Jarvis record replan with mode strict and the reason. Wait for fresh plan approval.',
  standard: 'Write failing tests first. Say in the approved plan whether the change touches risky code, and why. Get an independent review of changed behavior.',
  strict: 'Use the full AI SDLC. Write failing tests first, run applicable mutation checks, get independent adversarial review, and record a retrospective with lessons.'
};

const reviews = {
  fast: ['focused', 'independent', 'adversarial'],
  standard: ['independent', 'adversarial'],
  strict: ['adversarial']
};

export function workflow(mode, ErrorType = Error) {
  if (typeof mode !== 'string' || !Object.hasOwn(policies, mode)) throw new ErrorType('Choose fast, standard or strict for mode.');
  return 'Workflow: ' + mode + '. ' + policies[mode] + ' On the review handoff supply reviewMethod (' + reviews[mode].join(' or ') + ') and explain the result. Keep owner approval, phase order, required profile gates except those Checks by mode in ai-sdlc skips, PR monitoring and requested evidence. Never claim a skipped check passed.';
}

export function checkEvidence(mode, phase, input, ErrorType = Error) {
  if (input.type !== 'handoff') return;
  if (input.reviewMethod !== undefined && (!mode || phase !== 'review')) throw new ErrorType('Only a review handoff with an explicit mode takes reviewMethod.');
  if (!mode) return;
  if (phase === 'review' && !reviews[mode].includes(input.reviewMethod)) {
    throw new ErrorType('Report reviewMethod for ' + mode + ' as ' + reviews[mode].join(' or ') + '.');
  }
  if (phase === 'gates' && (input.counts?.failed || input.notRun || !input.counts?.passed)) {
    throw new ErrorType('Record passing gate counts with zero failures before moving on.');
  }
  if (phase === 'mutation' && !input.counts?.total && !input.notRun && !input.reusedPass) {
    throw new ErrorType('Record mutation counts, supply reusedPass for an unchanged pass, or explain why mutation did not run in notRun.');
  }
}
