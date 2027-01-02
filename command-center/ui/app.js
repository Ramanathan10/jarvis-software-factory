import { newlyWaiting, titleFor } from './attention.js';
import { badgeSvg } from './badge.js';
import { captureType, lineDiff, pairEvidence, sideOf } from './evidence.js';
import { feedEntries, freshEntries } from './feed.js';
import { jarvisHold, jarvisStatus } from './jarvis.js';
import { renderMarkdown } from './markdown.js';
import { rowsOf } from './diff.js';
import { endingOf, eventsOf, gateResult, isPlumbing, oldestFirst, outcomeOf, phaseAt, questionsOf, returnsOf, shownStages, spansOf, stageById, stageOf, visitsOf, workersOf } from './stages.js';
import { duration, measure, nextIndex, stepText, totalsText } from './timeline.js';

const $ = id => document.getElementById(id);
let columns = [];
const crewOrder = ['coordinator', 'planner', 'scout', 'tester', 'implementer', 'reviewer', 'verifier', 'watcher', 'diagrammer', 'approver'];
const ACTIVE_MS = 10 * 60 * 1000;
const eventRoles = {
  create: 'coordinator', question: 'planner', 'draft-plan': 'planner', plan: 'planner',
  answer: 'approver', approve: 'approver', 'comparison-choice': 'approver', 'request-cleanup': 'approver',
  'assign-worker': 'coordinator', 'release-worker': 'coordinator', handoff: 'coordinator',
  'jarvis-woken': 'coordinator', 'jarvis-turn-started': 'coordinator', 'jarvis-turn-ended': 'coordinator',
  'pr-opened': 'watcher', 'pr-observed': 'watcher', 'merged-checks': 'watcher', 'checks-seen': 'approver', 'pr-ready': 'watcher', 'pr-review-start': 'watcher', merged: 'watcher',
};

let meta = { roles: {}, phases: {} };
let stories = [];
let feedMaxSeq = null;
let feedKeyword = '';
let feedStory = null;
let lastFrameAt = 0;
const eventTimes = [];
let filterRole = null;
let waitingBefore = 0;
let filterRepo = '';
let view = localStorage.getItem('aisdlc-view') ?? 'lanes';

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
};
const md = (text, extra = '') => el('div', { class: ('md ' + extra).trim() }, ...renderMarkdown(text, el));

function showWindow(dialog, title, restore) {
  dialog.querySelector('.win-title').textContent = title;
  dialog.restore = restore;
  $('dock').querySelector(`[data-for="${dialog.id}"]`)?.remove();
  if (!dialog.open) dialog.showModal();
}

for (const dialog of document.querySelectorAll('dialog.win')) {
  const max = dialog.querySelector('[data-win="max"]');
  dialog.querySelector('.win-ctl').addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.win;
    if (action === 'close') dialog.close();
    if (action === 'max') {
      const on = dialog.classList.toggle('max');
      max.title = on ? 'Restore down' : 'Maximize';
      max.setAttribute('aria-label', max.title);
      max.textContent = on ? '\u2750' : '\u25A1';
    }
    if (action === 'min') {
      const title = dialog.querySelector('.win-title').textContent;
      dialog.close();
      $('dock').append(el('button', {
        type: 'button', 'data-for': dialog.id, title: 'Restore ' + title,
        onclick: e => { e.currentTarget.remove(); dialog.restore ? dialog.restore() : dialog.showModal(); },
      }, el('span', {}, title), el('span', { class: 'dock-up', 'aria-hidden': 'true' }, '\u25B4')));
    }
  });
  dialog.querySelector('.win-bar').addEventListener('dblclick', event => { if (!event.target.closest('button')) max.click(); });
}

function openPlan(story) {
  const reader = $('plan-reader');
  const title = story.id + ' · plan';
  const restore = () => { const current = stories.find(item => item.id === story.id); current?.phase === 'approval' ? openPlan(current) : toast('This plan is no longer waiting for approval.'); };
  if (reader.dataset.story === story.id && reader.dataset.planSeq === String(story.planSeq)) { showWindow(reader, title, restore); return; }
  const previous = reader.dataset.story === story.id ? reader.draft?.() : '';
  reader.dataset.story = story.id;
  reader.dataset.planSeq = String(story.planSeq);
  const comments = [];
  const count = el('span', {}, '');
  const refresh = () => { const n = comments.filter(item => item.comment.trim()).length; count.textContent = n ? ' (' + n + ')' : ''; };
  const body = md(story.plan ?? '', 'commentable');
  body.addEventListener('click', event => {
    if (event.target.closest('a, input, textarea, button, .comment-box')) return;
    const target = event.target.closest('li, p, h3, h4, h5, h6, pre, blockquote, tr');
    if (!target || !body.contains(target)) return;
    const existing = comments.find(item => item.target === target);
    if (existing) { existing.box.querySelector('textarea').focus(); return; }
    const quote = (target.matches('li') ? [...target.childNodes].filter(node => !node.matches?.('ul, ol, .comment-box')).map(node => node.textContent).join('') : target.textContent).trim();
    const item = { target, quote, comment: '' };
    const input = el('textarea', { rows: 3, placeholder: 'Your comment on this part of the plan', oninput: e => { item.comment = e.target.value; refresh(); } });
    item.box = el('div', { class: 'comment-box' },
      el('small', {}, 'Comment on: ' + (quote.length > 120 ? quote.slice(0, 120) + '…' : quote)),
      input,
      el('button', { type: 'button', class: 'link', onclick: () => {
        item.box.remove(); target.classList.remove('commented'); comments.splice(comments.indexOf(item), 1); refresh();
      } }, 'Remove'));
    target.classList.add('commented');
    if (target.matches('li')) target.append(item.box);
    else (target.matches('tr') ? target.closest('.md-table') : target).after(item.box);
    comments.push(item);
    input.focus();
  });
  const note = el('textarea', { rows: 3, placeholder: 'Overall feedback (optional)' });
  note.value = previous || '';
  reader.draft = () => [note.value, ...comments.filter(item => item.comment.trim()).map(item => 'On "' + item.quote + '": ' + item.comment)].filter(Boolean).join('\n\n');
  const submit = async (event, button) => {
    const sent = await decide(story, event, button);
    if (reader.dataset.story !== story.id || reader.dataset.planSeq !== String(story.planSeq)) return;
    if (sent) {
      reader.draft = null;
      reader.close();
      return;
    }
    if (!reader.open) return;
    try {
      const current = (await (await fetch('/api/stories')).json()).find(item => item.id === story.id);
      if (reader.open && reader.dataset.story === story.id && current?.phase === 'approval' && current.planSeq !== story.planSeq) openPlan(current);
    } catch {
      toast('Could not refresh the plan. Your notes are still here.', true);
    }
  };
  const send = el('button', { type: 'button', onclick: async e => {
    const payload = comments.filter(item => item.comment.trim()).map(({ quote, comment }) => ({ quote, comment: comment.trim() }));
    if (!payload.length && !note.value.trim()) { toast('Click a part of the plan to comment, or add overall feedback.', true); return; }
    await submit({ type: 'plan-feedback', comments: payload, note: note.value.trim() }, e.currentTarget);
  } }, 'Request changes', count);
  const approve = el('button', { type: 'button', class: 'primary', onclick: e => submit({ type: 'approve' }, e.currentTarget) }, 'Approve plan');
  $('plan-body').replaceChildren(
    el('small', {}, story.id + ' · plan approval' + workflowLabel(story)),
    el('h2', {}, story.title),
    el('p', { class: 'hint' }, 'Click any heading, paragraph, bullet or table row to comment on it.'),
    body,
    previous && el('p', { class: 'hint' }, 'This plan changed. Review your unsent notes from the previous plan below.'),
    el('h3', {}, 'Overall feedback'),
    note);
  $('plan-actions').replaceChildren(send, approve);
  showWindow(reader, title, restore);
}

const initials = alias => (alias || '?').split(/\s+/).map(word => word[0]).join('').slice(0, 2).toUpperCase();
const alias = role => role === 'approver' ? 'You' : meta.roles[role]?.alias ?? role;
const avatar = (role, { small = false, moving = false, label } = {}) => {
  const badge = meta.roles[role]?.badge;
  return el('span', { class: ['avatar', small && 'sm', moving && 'moving', !badge && 'initials'].filter(Boolean).join(' '), title: label, 'aria-label': label, role: label && 'img' },
    badge ? badgeSvg(badge) : initials(alias(role)));
};
const ago = iso => {
  if (!iso) return '';
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (seconds < 60) return seconds + 's ago';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
  return Math.floor(seconds / 86400) + 'd ago';
};

const elapsed = (from, to) => {
  if (!from) return '';
  const minutes = Math.max(0, Math.floor(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 60000));
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
  return Math.floor(minutes / 1440) + 'd ' + Math.floor((minutes % 1440) / 60) + 'h';
};

const KINDS = [['working', 'Agents working'], ['waiting', 'Waiting on you'], ['idle', 'Idle']];
const bars = new WeakMap();
const KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];

function paintBar(group) {
  const state = bars.get(group);
  const shown = state.hover ?? state.focus;
  state.line.textContent = shown === null ? state.totals : state.labels[shown];
}

function refreshBar(group) {
  const state = bars.get(group);
  const measured = measure(state.timeline, Date.now());
  state.totals = totalsText(measured);
  state.labels = measured.steps.map(step => stepText(meta.phases[step.phase]?.[1] ?? step.phase, step));
  group.setAttribute('aria-label', 'Where the time went: ' + state.totals);
  measured.steps.forEach((step, index) => {
    const segment = state.segments[index];
    segment.node.setAttribute('aria-label', state.labels[index]);
    segment.node.style.cssText = 'flex-grow:' + step.length;
    step.parts.forEach((part, at) => { segment.parts[at].style.cssText = 'flex-grow:' + part.length; });
  });
  paintBar(group);
}

const setStop = (state, index) => state.segments.forEach((segment, at) => segment.node.setAttribute('tabindex', at === index ? '0' : '-1'));

function timeBlock(story, tip) {
  const timeline = story.timeline;
  if (!timeline) return null;
  const state = { timeline, line: el('span', { class: 'time-totals', title: tip }), hover: null, focus: null, segments: [], totals: '', labels: [] };
  const group = el('div', { class: 'time-bar', role: 'group', 'data-story': story.id, 'data-live': timeline.end === null }, ...timeline.steps.map((step, index) => {
    const parts = step.parts.map(part => el('span', { class: 'tl-part', 'data-kind': part.kind }));
    const node = el('div', {
      class: 'tl-seg', role: 'img', tabindex: index === 0 ? 0 : -1, 'data-role': meta.phases[step.phase]?.[0],
      onpointerenter: () => { state.hover = index; paintBar(group); },
      onpointerleave: () => { state.hover = null; paintBar(group); },
      onfocus: () => { state.focus = index; setStop(state, index); paintBar(group); },
      onblur: () => { state.focus = null; paintBar(group); },
      onkeydown: event => {
        if (!KEYS.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        const to = nextIndex(event.key, index, state.segments.length);
        setStop(state, to);
        state.segments[to].node.focus();
      },
    }, parts);
    state.segments.push({ node, parts });
    return node;
  }));
  bars.set(group, state);
  refreshBar(group);
  return el('div', { class: 'time-block' }, group, state.line);
}

const timeLegend = () => el('ul', { class: 'time-legend', 'aria-label': 'Kinds of time' }, KINDS.map(([kind, name]) =>
  el('li', {}, el('span', { class: 'tl-swatch', 'data-kind': kind, 'aria-hidden': 'true' }), name)));

const timeTip = story => 'Started ' + new Date(story.createdAt).toLocaleString() + ' · updated ' + ago(story.updatedAt);
function deliverySummary(metrics) {
  if (!metrics) return [];
  const { completedMs, completed, started, failures, rework, reported, estimate } = metrics;
  const cost = reported !== null ? '$' + reported.toFixed(2) + ' reported'
    : estimate !== null ? '$' + estimate.toFixed(2) + ' estimated' : 'Cost unavailable';
  return [el('p', { class: 'hint', title: 'Through merge. Estimates use completed worker turns only. Rework counts plan feedback, replans and returns to build or testing.' },
    [cost, ...(started ? [duration(completedMs) + ' worker time', completed + '/' + started + ' turns measured'] : ['Worker time not measured']),
      failures + ' failed or lost', plural(rework, 'rework event', 'rework events')].join(' · '))];
}

const timeParts = story => [el('h3', {}, 'Where the time went'), timeBlock(story, timeTip(story)), timeLegend(), ...deliverySummary(story.timeline?.metrics)];

function noteFocus(inDetail) {
  const segment = document.activeElement?.closest?.('.tl-seg');
  const group = segment?.closest('.time-bar');
  if (!group || Boolean(segment.closest('.time-section')) !== inDetail) return null;
  return { story: group.getAttribute('data-story'), index: [...group.querySelectorAll('.tl-seg')].indexOf(segment) };
}

function restoreFocus(note, root) {
  if (!note) return;
  const group = [...root.querySelectorAll('.time-bar')].find(each => each.getAttribute('data-story') === note.story);
  const segments = group ? [...group.querySelectorAll('.tl-seg')] : [];
  if (!segments.length) return;
  const index = Math.min(note.index, segments.length - 1);
  setStop(bars.get(group), index);
  segments[index].focus({ preventScroll: true });
}

function ownerOf(story) {
  if (jarvisHolds(story)) return 'coordinator';
  if (story.worker) return story.worker.role;
  if (openQuestions(story).length) return 'approver';
  return meta.phases[story.phase]?.[0] ?? 'coordinator';
}
const openQuestions = story => (story.questions ?? []).filter(question => !question.answer && !question.withdrawn && (story.phase !== 'closed' || question.id.startsWith('action-jarvis-')));
const waitingOnYou = story => story.phase === 'approval' || (story.phase === 'comparison-choice' && !jarvisHold(story)) || openQuestions(story).length > 0;
const unseenFailures = story => story.mergedChecks?.checks.filter(check => check.state === 'failed' && !check.seen) ?? [];
const needsYou = story => waitingOnYou(story) || unseenFailures(story).length > 0;
const jarvisHolds = story => !story.worker && !story.blocked && story.phase !== 'closed' && !waitingOnYou(story) && jarvisHold(story);
const idleReasons = {
  scout: 'no scout session active', gates: 'waiting for the deterministic gates', mutation: 'waiting for the mutation check', retro: 'waiting for the retro', lessons: 'Waiting on lesson PRs',
  planning: 'no planner session active', testing: 'no tester session active', red: 'waiting to verify red',
  building: 'no implementer session active', review: 'waiting for review to start', comparison: 'waiting for before-and-after capture',
  diagram: 'waiting for the diagram', publishing: 'no publisher session active',
  merge: 'waiting on reviewer approval and merge', 'pr-review': 'waiting for the PR review worker',
};
const mergedInRetro = story => story.phase === 'retro' && Boolean(story.retro?.mergedAt);
const conflicting = story => ['ci', 'merge'].includes(story.phase) && story.prObservation?.merge === 'conflicting';
const phaseLabel = (story, fallback = story.phase) => mergedInRetro(story) ? 'Merged · finishing retro' : story.phase === 'merge' && conflicting(story) ? 'Merge conflict with main' : meta.phases[story.phase]?.[1] ?? fallback;
const runOnHead = (story, name) => story.pipelineRuns?.findLast(run => run.name === name && run.head === story.prObservation?.head);
function ciReason(story) {
  const seen = story.prObservation;
  if (!seen) return 'no Hawkeye observation of the PR yet';
  const head = seen.head.slice(0, 7);
  if (seen.status === 'merged') return 'PR merged, waiting for Jarvis to record it';
  if (seen.status === 'closed') return 'PR closed without merge';
  if (seen.status === 'failed') return 'CI failed on ' + head;
  if (seen.status === 'running') return 'checks running on ' + head;
  const required = story.requiredPipelines ?? [];
  for (const name of required) {
    const run = runOnHead(story, name);
    if (run?.result !== 'passed') return run ? name + ' ' + run.result + ' on ' + head : 'no run of ' + name + ' on ' + head;
  }
  if (seen.status === 'no-checks' && !required.length) return 'no checks reported on ' + head;
  const review = seen.review;
  if (review?.changesRequested.length) return 'changes requested by ' + review.changesRequested.join(', ');
  if (review?.unresolved > 0) return review.unresolved + ' unresolved review thread' + (review.unresolved === 1 ? '' : 's');
  return (required.length ? required.join(', ') : 'checks') + ' passed on ' + head + ', waiting for pr-ready';
}
const idleReason = story => conflicting(story) ? 'waiting for Jarvis to send it back to build' : story.phase === 'ci' ? ciReason(story) : idleReasons[story.phase] ?? 'no active worker';
function requiredRuns(story) {
  const head = story.prObservation?.head;
  return story.requiredPipelines?.length > 0 && story.requiredPipelines.map(name => {
    const run = runOnHead(story, name);
    if (!run) return el('div', {}, name + ': ' + (head ? 'no run on ' + head.slice(0, 7) : 'no observed head yet'));
    return el('div', {}, name + ': ' + run.result + ' · run ' + run.id + ' on ' + head.slice(0, 7) + ' · ', el('a', { href: run.url, target: '_blank', rel: 'noopener' }, 'link'));
  });
}
function isBusy(story) {
  if (story.phase === 'closed' || story.blocked || waitingOnYou(story)) return false;
  const held = jarvisHolds(story);
  if (held) return held === 'checking';
  if (story.worker) return Boolean(story.worker.turn) || !story.worker.lastTurn;
  return Boolean(story.activity?.at) && Date.now() - Date.parse(story.activity.at) < ACTIVE_MS;
}
function failureOf(story) {
  const last = story.worker?.lastTurn;
  if (!last || story.worker.turn || story.blocked || waitingOnYou(story) || story.phase === 'closed' || !['failed', 'lost'].includes(last.outcome)) return null;
  const lost = last.outcome === 'lost';
  const lines = (story.events?.find(event => event.type === 'turn-ended' && event.at === last.at)?.detail ?? '').split('\n').filter(Boolean);
  const log = lines.at(-1)?.match(/^See (.*)\.$/)?.[1];
  const tail = lines.slice(1, log ? -1 : undefined);
  const marker = lost ? 'Stopped, cause unknown' : 'Failed' + (last.signal ? ' · signal ' + last.signal : last.code == null ? '' : ' · exit ' + last.code);
  const head = lines[0] ?? (lost ? 'Worker session stopped, cause unknown.' : 'Worker turn failed' + (last.signal ? ' (signal ' + last.signal + ').' : last.code == null ? '.' : ' (exit code ' + last.code + ').'));
  return { marker, head, tail, log, line: tail.at(-1), at: last.at, code: last.code };
}
const failureWords = story => { const failure = failureOf(story); return failure && failure.marker + (jarvisStatus(story) ? ' · ' + jarvisStatus(story) : ''); };
const failureNote = failure => failure.head + (failure.line ? ' ' + failure.line : '');
const boardColumns = () => columns.filter(column => !column.phases.includes('closed'));
const shipped = () => stories.filter(story => story.phase === 'closed');
const progress = story => {
  const all = columns.flatMap(column => column.phases);
  return Math.round(((all.indexOf(story.phase) + 1) / all.length) * 100);
};
const stepLabel = (story, column) => column.phases.includes('comparison') && story.comparisonRequested !== undefined
  ? [column.name + (story.comparisonRequested ? ' ✓' : ' ✗'), column.name + ' · before & after ' + (story.comparisonRequested ? 'planned' : 'skipped')]
  : [column.name, column.name];
const columnIndex = story => columns.findIndex(column => column.phases.includes(story.phase));
const belongsTo = (story, role) => ownerOf(story) === role || (role === 'approver' && needsYou(story));
const repos = () => [...new Set(stories.map(story => story.repo).filter(Boolean))].sort();
const visible = () => stories.filter(story => (!filterRole || belongsTo(story, filterRole)) && (!filterRepo || story.repo === filterRepo));

function setFilter(role) {
  filterRole = filterRole === role ? null : role;
  render();
}
function openInbox(story, kind) {
  if (filterRole !== 'approver') setFilter('approver');
  const card = $('decisions').querySelector(`.decision[data-story="${CSS.escape(story)}"][data-kind="${kind}"]`);
  if (!card) return;
  card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  card.classList.add('flash');
  setTimeout(() => card.classList.remove('flash'), 1600);
}
const openCard = story => openDetail(story.id);
function setView(next) {
  if (filterRole === 'approver') filterRole = null;
  view = next;
  localStorage.setItem('aisdlc-view', next);
  render();
}

function renderStats() {
  const open = stories.filter(story => story.phase !== 'closed');
  $('stat-active').textContent = open.length;
  $('stat-agents').textContent = new Set(open.filter(isBusy).map(ownerOf)).size;
  const waiting = stories.filter(needsYou);
  $('stat-waiting').textContent = waiting.length;
  $('stat-shipped').textContent = shipped().length;
  $('stat-waiting').parentElement.classList.toggle('hot', waiting.length > 0);
  document.title = titleFor(waiting.length);
  announce(waiting);
  if (filterRole === 'approver' && waitingBefore > 0 && waiting.length === 0) filterRole = null;
  waitingBefore = waiting.length;
}

let announced = null;
// Decisions and failed checks are separate notifications with separate tags, so neither hides or replaces the other.
function announce(waiting) {
  const decisions = waiting.filter(waitingOnYou).map(story => {
    const questions = openQuestions(story);
    return { key: [story.id, story.phase, ...questions.map(question => question.id)].join('|'), story, tag: story.id,
      needs: questions[0]?.prompt ?? (story.phase === 'approval' ? 'The plan is ready for your approval.' : 'A decision is waiting on you.') };
  });
  const failures = waiting.flatMap(story => {
    const unseen = unseenFailures(story);
    const needs = 'Failed after the merge: ' + unseen.map(check => check.name).join(', ');
    return unseen.map(check => ({ key: ['failed', story.id, check.name, check.url].join('|'), story, tag: story.id + '/checks', needs }));
  });
  const { seen, fresh } = newlyWaiting(announced, [...decisions, ...failures]);
  announced = seen;
  if (globalThis.Notification?.permission !== 'granted') return;
  for (const { story, needs, tag } of new Map(fresh.map(item => [item.tag, item])).values()) {
    const notice = new Notification(story.id + ' is waiting on you', { body: story.title + '\n' + needs, tag });
    notice.onclick = () => { window.focus(); if (filterRole !== 'approver') setFilter('approver'); };
  }
}

function renderCrew() {
  const work = new Map();
  for (const story of stories) {
    const finished = story.phase === 'closed' && !openQuestions(story).length;
    if (finished && !needsYou(story)) continue;
    for (const role of new Set([...(finished ? [] : [ownerOf(story)]), ...(needsYou(story) ? ['approver'] : [])])) {
      if (!work.has(role)) work.set(role, []);
      work.get(role).push(story);
    }
  }
  $('crew').classList.toggle('filtering', Boolean(filterRole));
  $('crew').replaceChildren(...crewOrder.filter(role => meta.roles[role]).map(role => {
    const assigned = work.get(role) ?? [];
    const busy = assigned.some(story => role === 'approver' ? needsYou(story) : isBusy(story));
    const state = busy ? (role === 'approver' ? 'needs' : 'busy') : assigned.length ? 'queued' : 'idle';
    return el('button', {
      type: 'button', class: 'agent ' + state + (filterRole === role ? ' selected' : ''), 'data-role': role,
      'aria-pressed': String(filterRole === role),
      title: alias(role) + ' · ' + meta.roles[role].job + (filterRole === role ? ' (click to show everyone)' : ' (click to show only their work)'),
      onclick: () => setFilter(role),
    },
      avatar(role, { moving: state === 'busy' }),
      el('div', { class: 'who' },
        el('b', {}, alias(role)),
        el('small', {}, meta.roles[role].job),
        el('em', {}, assigned.length ? assigned.map(story => story.id + (role === 'approver' || isBusy(story) ? '' : story.blocked ? ' · blocked' : waitingOnYou(story) ? ' · waiting on you' : ' · not running')).join(', ') : 'standing by')));
  }));
}

const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const STALL_MS = 24 * 3600 * 1000;
const stalled = story => ['ci', 'merge'].includes(story.phase) && Boolean(story.prObservation?.review?.lastActivityAt) &&
  Date.now() - Date.parse(story.prObservation.review.lastActivityAt) > STALL_MS;
function reviewState(story) {
  const review = story.prObservation?.review;
  if (!['ci', 'merge'].includes(story.phase)) return null;
  const labels = [
    conflicting(story) && el('span', { class: 'blocking' }, 'Merge conflict with main'),
    story.prObservation?.merge === 'behind' && el('span', { class: 'earlier' }, 'Behind main'),
    !conflicting(story) && story.prObservation?.rebase === 'conflicting' && el('span', { class: 'earlier' },
      'Rebase and merge would conflict: use ' + (story.prObservation.safe === 'squash' ? 'Squash and merge' : 'a merge commit')),
    review?.changesRequested.length > 0 && el('span', { class: 'blocking' }, 'Changes requested · ' + plural(review.changesRequested.length, 'reviewer', 'reviewers')),
    review?.unresolved > 0 && el('span', { class: 'blocking' }, plural(review.unresolved, 'unresolved thread', 'unresolved threads')),
    review?.earlier > 0 && el('span', { class: 'earlier' }, 'Earlier-head feedback · ' + review.earlier),
    review && stalled(story) && el('span', { class: 'stalled' }, 'No review activity for ', el('time', { 'data-since': review.lastActivityAt }, elapsed(review.lastActivityAt))),
  ].filter(Boolean);
  return labels.length ? el('p', { class: 'review' }, ...labels) : null;
}

const lessonState = item => {
  const seen = item.observation;
  return !seen ? 'open' : seen.status === 'merged' ? 'merged' : seen.status === 'closed' ? 'closed' : seen.merge === 'conflicting' ? 'conflicting'
    : seen.status === 'failed' ? 'checks failing' : 'open';
};
const lessonList = story => story.retro?.lessonPrs?.length > 0 && el('ul', { class: 'lessons' }, ...(story.retro?.lessonPrs ?? []).map(item =>
  el('li', {}, Object.assign(el('a', { target: '_blank', rel: 'noopener', onclick: event => event.stopPropagation() }, '#' + item.url.match(/(\d+)\/?$/)?.[1]), { href: item.url }), ' · ' + lessonState(item))));

const workflowLabel = story => story.mode ? ' · ' + story.mode[0].toUpperCase() + story.mode.slice(1) : '';

function storyCard(story) {
  const role = ownerOf(story);
  const busy = isBusy(story);
  const waiting = waitingOnYou(story);
  const last = story.events?.[0];
  const held = jarvisHolds(story);
  const failure = failureOf(story);
  const idle = !busy && !waiting && !story.blocked && !held && !failure;
  const label = alias(role) + ' · ' + (phaseLabel(story));
  const placement = story.id + ':' + story.phase;
  const arriving = !seenCards.has(placement);
  seenCards.add(placement);
  return el('article', {
    class: ['card', arriving && 'new', busy && 'busy', waiting && 'waiting', story.blocked && 'blocked', failure && 'failed', idle && 'idle'].filter(Boolean).join(' '),
    'data-role': role, tabindex: 0,
    onclick: () => openCard(story),
    onkeydown: event => event.key === 'Enter' && openCard(story),
  },
    el('header', {},
      el('span', { class: 'id' }, story.id + workflowLabel(story)),
      idle ? el('span', { class: 'avatar sm', title: label, 'aria-label': label, role: 'img' }, '··') : avatar(role, { small: true, moving: busy, label })),
    el('h3', {}, story.title),
    last && (waiting || story.blocked) && el('p', { class: 'last' }, last.detail),
    story.workerHealth && el('p', { class: 'last failure', role: 'status' }, story.workerHealth),
    failure && el('p', { class: 'last failure' }, failure.line ?? failure.head),
    mergedInRetro(story) && el('p', { class: 'last' }, phaseLabel(story)),
    story.phase === 'lessons' && el('p', { class: 'last' }, phaseLabel(story)),
    story.phase === 'lessons' && lessonList(story),
    reviewState(story),
    el('div', { class: 'owner' },
      (!busy || held) && el('span', { class: 'who' }, story.blocked ? 'Blocked' : waiting ? 'Waiting on you' : failureWords(story) ?? jarvisStatus(story) ?? 'Idle · ' + idleReason(story)),
      el('span', { class: 'aside' },
        el('span', { class: 'links' },
          hasDesign(story) && el('a', { href: '#', onclick: event => { event.preventDefault(); event.stopPropagation(); openDesign(story.id); } }, 'Plan'),
          story.pipeline && el('a', { href: story.pipeline, target: '_blank', rel: 'noopener', onclick: event => event.stopPropagation() }, 'Run')),
        story.pr && story.phase !== 'lessons' && el('a', { href: story.pr, target: '_blank', rel: 'noopener', onclick: event => event.stopPropagation() }, 'PR'),
        el('time', { 'data-at': story.updatedAt }, ago(story.updatedAt)))),
    el('div', { class: 'meter' }, el('span', { style: 'transform:scaleX(' + progress(story) / 100 + ')' })));
}

function renderToolbar() {
  for (const button of document.querySelectorAll('.views button')) button.setAttribute('aria-selected', String(button.dataset.view === view));
  const names = repos();
  const picker = $('repo-filter');
  picker.hidden = names.length < 2;
  picker.replaceChildren(el('option', { value: '' }, 'All repositories'), ...names.map(name => el('option', { value: name }, name)));
  picker.value = filterRepo;
  const filter = $('filter');
  filter.hidden = !filterRole;
  if (!filterRole) return filter.replaceChildren();
  filter.dataset.role = filterRole;
  filter.replaceChildren(
    avatar(filterRole, { small: true }),
    el('span', {}, 'Only ' + (filterRole === 'approver' ? 'your' : alias(filterRole) + '\u2019s') + ' work · ' + visible().length + ' of ' + stories.length),
    el('button', { type: 'button', onclick: () => setFilter(filterRole), 'aria-label': 'Clear filter' }, 'Show everyone'));
}

function emptyBoard() {
  return el('p', { class: 'empty' }, filterRole ? alias(filterRole) + ' has nothing assigned right now' + (filterRepo ? ' in ' + filterRepo : '') + '.' : 'No stories yet.');
}

function renderLanes(items) {
  return boardColumns().map(column => {
    const here = items.filter(story => column.phases.includes(story.phase));
    return el('div', { class: 'lane' + (here.some(isBusy) ? ' hot' : '') + (here.length ? '' : ' empty') },
      el('h2', {}, column.name, el('span', {}, here.length)),
      el('div', { class: 'cards' }, here.map(storyCard)));
  });
}

function renderAgents(items) {
  const rows = crewOrder.map(role => [role, items.filter(story => ownerOf(story) === role)]).filter(([, list]) => list.length);
  if (!rows.length) return [emptyBoard()];
  return rows.map(([role, list]) => {
    const busy = list.some(story => role === 'approver' ? waitingOnYou(story) : isBusy(story));
    return el('section', { class: 'swim' + (busy ? ' hot' : ''), 'data-role': role },
      el('button', { type: 'button', class: 'swim-head', onclick: () => setFilter(role), title: 'Filter to ' + alias(role) },
        avatar(role, { moving: busy && role !== 'approver' }),
        el('span', { class: 'who' }, el('b', {}, alias(role)), el('small', {}, meta.roles[role]?.job ?? ''), el('em', {}, list.length + (list.length === 1 ? ' story' : ' stories')))),
      el('div', { class: 'swim-cards' }, [...list].sort((a, b) => columnIndex(a) - columnIndex(b)).map(storyCard)));
  });
}

function renderTrack(items) {
  if (!items.length) return [emptyBoard()];
  const sorted = [...items].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return [el('div', { class: 'track-head' }, el('span', {}, 'Story'), el('ol', { class: 'steps legend' }, boardColumns().map(column => el('li', {}, column.name))), timeLegend())]
    .concat(sorted.map(story => {
      const role = ownerOf(story);
      const busy = isBusy(story);
      const waiting = waitingOnYou(story);
      const at = columnIndex(story);
      const last = story.events?.[0];
      const held = jarvisHolds(story);
      const failure = failureOf(story);
      const idle = !busy && !waiting && !story.blocked && !held && !failure;
      return el('article', {
        class: ['track', busy && 'busy', waiting && 'waiting', story.blocked && 'blocked', failure && 'failed', idle && 'idle'].filter(Boolean).join(' '),
        'data-role': role, tabindex: 0,
        onclick: () => openCard(story),
        onkeydown: event => event.key === 'Enter' && openCard(story),
      },
        el('div', { class: 'track-info' },
          el('header', {}, el('span', { class: 'id' }, story.id)),
          el('h3', {}, story.title),
          el('div', { class: 'owner' },
            el('span', {}, (phaseLabel(story, columns[at]?.name)) + (story.blocked ? ' · blocked' : waiting ? ' · waiting on you' : failure ? ' · ' + failureWords(story) : idle || held ? ' · ' + (jarvisStatus(story) ?? 'idle, ' + idleReason(story)) : '')),
            busy && el('span', { class: 'dots' }, el('i'), el('i'), el('i')))),
        el('div', { class: 'track-run' },
          el('ol', { class: 'steps' }, boardColumns().map((column, index) => {
            const [name, title] = index === at ? Array(2).fill(phaseLabel(story, column.name)) : stepLabel(story, column);
            return el('li', { class: index < at ? 'past' : index === at ? 'now' : '', title }, el('span', {}, name));
          })),
          timeBlock(story, timeTip(story)),
          last && el('p', { class: 'last' }, failure ? failureNote(failure) : last.detail)));
    }));
}

const mergedAt = story => story.retro?.mergedAt ?? story.events?.find(event => event.type === 'merged')?.at ?? story.updatedAt;
const clearing = new Set();

function renderArchive() {
  const rows = shipped().filter(story => !filterRepo || story.repo === filterRepo).sort((a, b) => Date.parse(mergedAt(b)) - Date.parse(mergedAt(a)));
  if (!rows.length) return [el('p', { class: 'empty' }, 'No shipped stories.')];
  const ids = rows.map(story => story.id);
  return [
    el('div', { class: 'archive-head' }, el('span', {}, rows.length + (rows.length === 1 ? ' shipped story' : ' shipped stories')), timeLegend(),
      el('button', { type: 'button', class: 'danger', disabled: ids.some(id => clearing.has(id)), onclick: () => confirmClear(ids) }, 'Clear all (' + rows.length + ')')),
    ...rows.map(story => el('article', {
      class: 'archive-row', tabindex: 0,
      onclick: () => openDetail(story.id),
      onkeydown: event => event.key === 'Enter' && openDetail(story.id),
    },
      el('div', { class: 'archive-info' },
        el('header', {}, el('span', { class: 'id' }, story.id + workflowLabel(story)), story.repo && el('span', { class: 'repo' }, story.repo),
          el('time', { datetime: mergedAt(story), title: 'Merged ' + new Date(mergedAt(story)).toLocaleString() }, new Date(mergedAt(story)).toLocaleDateString())),
        el('h3', {}, story.title),
        timeBlock(story),
        clearing.has(story.id) ? el('p', { class: 'last' }, 'Clearing…')
          : story.cleanup?.blocked && el('p', { class: 'blocked-note' }, 'Clear blocked: ' + story.cleanup.blocked)),
      el('span', { class: 'aside' },
        story.pr && el('a', { href: story.pr, target: '_blank', rel: 'noopener', onclick: event => event.stopPropagation() }, 'PR'),
        (story.retro?.lessonPrs ?? []).map(item => el('a', { href: item.url, target: '_blank', rel: 'noopener', onclick: event => event.stopPropagation() }, 'Lesson #' + item.url.match(/(\d+)\/?$/)?.[1])),
        el('button', { type: 'button', disabled: clearing.has(story.id), onclick: event => { event.stopPropagation(); confirmClear([story.id]); } }, 'Clear')))),
  ];
}

const ignoredLine = ignored => ignored === null ? el('li', {}, 'Ignored files in the worktree could not be listed')
  : ignored.count > 0 && el('li', {}, (ignored.count === 1 ? '1 ignored file' : ignored.count + ' ignored files')
    + ' in the worktree, including ' + ignored.paths.join(', '));

const branchLine = branch => el('li', {}, 'Local branch ' + branch.name + (branch.remove ? '' : ' stays: ' + branch.reason));

async function confirmClear(ids) {
  const previews = [];
  try {
    for (const id of ids) {
      const response = await fetch('/api/clear/preview?story=' + encodeURIComponent(id));
      const body = await response.json();
      if (!response.ok) throw new Error(id + ': ' + body.error);
      previews.push(body);
    }
  } catch (error) {
    toast(error.message, true);
    return;
  }
  const dialog = $('confirm');
  $('confirm-body').replaceChildren(
    el('h2', {}, ids.length === 1 ? 'Clear ' + ids[0] + '?' : 'Clear ' + ids.length + ' shipped stories?'),
    el('p', {}, 'This deletes, for each story:'),
    ...previews.map(preview => el('section', {},
      el('h3', {}, preview.story),
      el('ul', {},
        el('li', {}, 'Worktree ' + preview.worktree.path + (preview.worktree.exists ? '' : ' (already gone)')),
        ignoredLine(preview.ignored),
        branchLine(preview.branch),
        (preview.lessonBranches ?? []).map(branchLine),
        (preview.lessons ?? []).flatMap(lesson => [
          el('li', {}, 'Lesson worktree ' + lesson.path + (lesson.exists ? '' : ' (already gone)') + (lesson.remove ? '' : ' stays: ' + lesson.reason)),
          lesson.remove && ignoredLine(lesson.ignored),
          ...lesson.branches.map(branchLine),
        ]),
        preview.folders.map(folder => el('li', {}, folder)),
        el('li', {}, preview.logs + (preview.logs === 1 ? ' turn log file' : ' turn log files')),
        el('li', {}, 'Its record in the story database')))),
    el('p', { class: 'warn-text' }, 'This cannot be undone.'),
    el('div', { class: 'send' },
      el('button', { type: 'button', onclick: () => { dialog.close(); } }, 'Cancel'),
      el('button', { type: 'button', class: 'danger', onclick: () => runClear(ids) }, 'Delete permanently')));
  dialog.showModal();
}

async function runClear(ids) {
  for (const id of ids) clearing.add(id);
  $('confirm-body').replaceChildren(el('h2', {}, 'Clearing…'));
  render();
  let lines;
  try {
    const response = await fetch('/api/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stories: ids }) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    lines = body.results.map(result => el('li', {}, el('b', {}, result.story + ' ' + result.result), result.reason ? ': ' + result.reason : '',
      result.left?.length > 0 ? el('ul', {}, result.left.map(item => el('li', {}, 'Left ' + item))) : null));
  } catch (error) {
    lines = [el('li', {}, 'Clear failed: ' + error.message)];
  }
  for (const id of ids) clearing.delete(id);
  $('confirm-body').replaceChildren(el('h2', {}, 'Clear results'), el('ul', {}, lines),
    el('div', { class: 'send' }, el('button', { type: 'button', onclick: () => { $('confirm').close(); } }, 'Close')));
  render();
}

function renderBoard() {
  $('empty').hidden = stories.length > 0;
  const items = visible().filter(story => story.phase !== 'closed');
  const board = $('board');
  board.className = 'board view-' + view;
  const note = noteFocus(false);
  board.replaceChildren(...(view === 'archive' ? renderArchive().filter(Boolean) : view === 'agents' ? renderAgents(items) : view === 'track' ? renderTrack(items) : renderLanes(items)));
  restoreFocus(note, board);
}

async function decide(story, event, button) {
  button.disabled = true;
  try {
    await post(story, event);
    if (event.type !== 'checks-seen') toast('Sent to Jarvis');
    return true;
  } catch (error) {
    toast(error.message, true);
    button.disabled = false;
    return false;
  }
}

async function post(story, event, revision = latest(story.id).revision) {
  const response = await fetch('/api/decision', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ story: story.id, revision, ...event,
      ...(['approve', 'plan-feedback'].includes(event.type) ? { planSeq: story.planSeq } : {}) }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

const latest = id => stories.find(story => story.id === id) ?? { revision: undefined };
const drafts = new Map();
const baselines = new Map();
const draftOf = (story, question) => {
  const key = story.id + ':' + question.id;
  if (!drafts.has(key)) drafts.set(key, { choice: null, text: '', shots: [] });
  return drafts.get(key);
};
const answered = draft => draft.choice !== null || draft.text.trim() || draft.shots.length;
const refreshInbox = () => { delete signatures.decisions; render(); refreshWindowDecisions(); };

const cardKey = card => card.dataset.story + ':' + card.dataset.kind;

function keepFocus(tray, header, cards) {
  const old = [...tray.querySelectorAll('.decision')];
  const shown = old.map(cardKey);
  const opened = new Set(old.filter(card => card.querySelector('details')?.open).map(cardKey));
  const active = document.activeElement;
  const typing = active?.tagName === 'TEXTAREA' && tray.contains(active) && {
    question: active.closest('.question').getAttribute('aria-labelledby'),
    selection: [active.selectionStart, active.selectionEnd, active.selectionDirection],
    height: active.style.height,
    scroll: active.scrollTop,
    y: active.offsetTop - tray.offsetTop - tray.scrollTop,
  };
  const place = card => (shown.indexOf(cardKey(card)) + 1) || shown.length + 1;
  cards.sort((a, b) => place(a) - place(b));
  for (const card of cards) {
    if (shown.includes(cardKey(card))) card.classList.add('kept');
    if (opened.has(cardKey(card))) card.querySelector('details').open = true;
  }
  tray.replaceChildren(header, ...cards);
  const area = typing && tray.querySelector('.question[aria-labelledby="' + CSS.escape(typing.question) + '"] textarea');
  if (!area) return;
  area.focus({ preventScroll: true });
  area.setSelectionRange(...typing.selection);
  area.style.height = typing.height;
  area.scrollTop = typing.scroll;
  tray.scrollTop = area.offsetTop - tray.offsetTop - typing.y;
}

async function upload(story, files, into) {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    try {
      const response = await fetch('/api/attachment?story=' + encodeURIComponent(story.id), { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      into.push(body);
      toast('Screenshot attached');
    } catch (error) {
      toast(error.message, true);
    }
  }
  refreshInbox();
}

function shotPicker(story, shots, label) {
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true,
    onchange: event => upload(story, [...event.target.files], shots) });
  return el('div', { class: 'shots' },
    shots.map((shot, index) => el('figure', {},
      el('a', { href: shot.url, target: '_blank', rel: 'noopener' }, el('img', { src: shot.url, alt: 'Attached screenshot ' + (index + 1) })),
      el('button', { type: 'button', class: 'x', 'aria-label': 'Remove screenshot', onclick: () => { shots.splice(index, 1); refreshInbox(); } }, '×'))),
    el('button', { type: 'button', class: 'attach', onclick: () => input.click() }, '+ ' + label),
    input);
}

function answerValue(question, draft) {
  if (!draft.text.trim() && !draft.shots.length) return draft.choice;
  const parts = [];
  if (draft.choice !== null) parts.push(question.options[draft.choice]);
  if (draft.text.trim()) parts.push(draft.text.trim());
  if (draft.shots.length) parts.push('Screenshots:\n' + draft.shots.map(shot => '- ' + shot.path).join('\n'));
  return parts.join('\n\n');
}

async function sendAnswers(story, questions, button) {
  const ready = questions.filter(question => answered(draftOf(story, question)));
  if (!ready.length) return toast('Pick or write an answer first', true);
  button.disabled = true;
  let revision = latest(story.id).revision;
  try {
    for (const question of ready) {
      ({ revision } = await post(story, { type: 'answer', question: question.id, answer: answerValue(question, draftOf(story, question)) }, revision));
      drafts.delete(story.id + ':' + question.id);
    }
    toast(ready.length === 1 ? 'Answer sent to Jarvis' : ready.length + ' answers sent to Jarvis');
  } catch (error) {
    toast(error.message, true);
  }
  button.disabled = false;
  refreshInbox();
}

function questionBlock(story, question, index, total) {
  const draft = draftOf(story, question);
  const promptId = 'q-' + story.id + '-' + question.id;
  const comparison = story.comparisonDecision?.question === question.id;
  const area = el('textarea', { rows: 2, placeholder: comparison ? 'Or describe the changes you want.' : 'Or answer in your own words. Paste screenshots here.',
    oninput: event => {
      draft.text = event.target.value;
      if (draft.text.trim() && draft.choice !== null) {
        draft.choice = null;
        for (const button of event.target.closest('.question').querySelectorAll('.choices button')) button.setAttribute('aria-pressed', 'false');
      }
      event.target.closest('.decision')?.dispatchEvent(new Event('draft'));
    },
    onpaste: event => {
      if (comparison) return;
      const files = [...event.clipboardData.items].filter(item => item.type.startsWith('image/')).map(item => item.getAsFile());
      if (files.length) { event.preventDefault(); upload(story, files, draft.shots); }
    } });
  area.value = draft.text;
  return el('section', { class: 'question' + (answered(draft) ? ' ready' : ''), role: 'group', 'aria-labelledby': promptId },
    el('small', { class: 'q-num' }, 'Question ' + (index + 1) + ' of ' + total + (answered(draft) ? ' · answered' : '')),
    el('div', { class: 'md q-prompt', id: promptId }, ...renderMarkdown(question.prompt, el, { breaks: true })),
    el('div', { class: 'choices' }, question.options.map((option, index) =>
      el('button', { type: 'button', 'aria-pressed': String(draft.choice === index),
        onclick: () => { draft.choice = draft.choice === index ? null : index; if (draft.choice !== null) draft.text = ''; refreshInbox(); } },
        option, index === question.recommended ? el('span', { class: 'rec' }, 'recommended') : null))),
    area,
    comparison ? null : shotPicker(story, draft.shots, 'Screenshot'));
}

function captureCount(story) {
  if (story.phase !== 'comparison') return 0;
  return (story.artifacts ?? []).filter(item => ['before', 'after', 'recording'].includes(item.kind)).length;
}

function decisionCards(story, focus, inWindow) {
  const cards = [];
  {
    const open = openQuestions(story);
    if (open.length) {
      const fillable = open.filter(question => !question.id.startsWith('action-') && story.comparisonDecision?.question !== question.id);
      const count = el('span', {});
      const card = el('div', { class: 'decision grooming', 'data-story': story.id, 'data-kind': 'grooming' },
        el('header', {}, el('small', {}, story.id + (story.phase === 'planning' ? ' · grooming · ' : ' · decision · ') + open.length + (open.length === 1 ? ' question' : ' questions')),
          !inWindow && el('span', { class: 'card-actions' }, story.phase === 'comparison' && hasSidedCapture(story) && el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id, true) }, 'View before and after'), el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id) }, 'Details'))),
        el('p', { class: 'title' }, story.title),
        !inWindow && story.draftPlan && el('details', {}, el('summary', {}, 'Working plan so far'), md(story.draftPlan.text, 'scroll')),
        open.map((question, index) => questionBlock(story, question, index, open.length)),
        el('div', { class: 'send' },
          el('button', { type: 'button', class: 'primary', onclick: e => sendAnswers(story, open, e.currentTarget) }, 'Send answers ', count),
          fillable.length > 0 && el('button', { type: 'button', onclick: e => {
            for (const question of fillable) { const draft = draftOf(story, question); if (!answered(draft)) draft.choice = question.recommended; }
            refreshInbox();
          } }, 'Use recommended for the rest')));
      const update = () => { const n = open.filter(question => answered(draftOf(story, question))).length; count.textContent = n + '/' + open.length; };
      card.addEventListener('draft', update);
      update();
      cards.push(card);
    }
    if (story.phase === 'approval') {
      cards.push(el('div', { class: 'decision', 'data-story': story.id, 'data-kind': 'plan' },
        el('header', {}, el('small', {}, story.id + ' · plan approval' + workflowLabel(story)), !inWindow && el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id) }, 'Details')),
        el('p', { class: 'title' }, story.title),
        md(story.plan ?? '', inWindow ? '' : 'scroll' + (focus ? ' tall' : '')),
        el('div', { class: 'send' },
          el('button', { type: 'button', class: 'primary', onclick: e => decide(story, { type: 'approve' }, e.currentTarget) }, 'Approve plan'),
          el('button', { type: 'button', onclick: () => openPlan(story) }, 'Read, comment or request changes'))));
    }
    if (story.phase === 'comparison-choice' && !jarvisHold(story)) {
      if (!baselines.has(story.id)) baselines.set(story.id, []);
      cards.push(el('div', { class: 'decision', 'data-story': story.id, 'data-kind': 'compare' },
        el('header', {}, el('small', {}, story.id + ' · before and after'), !inWindow && el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id) }, 'Details')),
        el('p', { class: 'title' }, 'Before-and-after for ' + story.title + ': capture it or skip?'),
        el('p', { class: 'hint' }, "Jarvis records the approved spec's choice itself. Answer here only if the spec left it open."),
        shotPicker(story, baselines.get(story.id), 'Baseline screenshot'),
        el('div', { class: 'send' },
          el('button', { type: 'button', onclick: e => decide(story, { type: 'comparison-choice', run: true }, e.currentTarget) }, 'Capture it'),
          el('button', { type: 'button', onclick: e => decide(story, { type: 'comparison-choice', run: false }, e.currentTarget) }, 'Skip'))));
    }
  }
  const failures = unseenFailures(story);
  if (failures.length) {
    cards.push(el('div', { class: 'decision', 'data-story': story.id, 'data-kind': 'checks' },
      el('header', {}, el('small', {}, story.id + ' · failed after the merge'), !inWindow && el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id) }, 'Details')),
      el('p', { class: 'title' }, story.title),
      failures.map(checkLine),
      el('div', { class: 'send' }, el('button', { type: 'button', class: 'primary', onclick: e => decide(story, { type: 'checks-seen', key: crypto.randomUUID() }, e.currentTarget) }, 'Seen'))));
  }
  if (focus && !inWindow) {
    const evidence = captureCount(story);
    for (const card of cards) {
      const context = [story.repo, story.branch, evidence ? plural(evidence, 'attachment', 'attachments') : null].filter(Boolean);
      if (context.length) card.querySelector('.title').after(el('p', { class: 'decision-context' }, context.join(' · ')));
    }
  }
  return cards;
}

const checkLine = check => el('p', { class: 'check-line' },
  check.url ? el('a', { href: check.url, target: '_blank', rel: 'noopener' }, check.name) : check.name, ' · ' + check.state);

function mergedChecksSection(story) {
  const merged = story.mergedChecks;
  if (!merged?.checks.length && !merged?.unreadable) return null;
  return el('section', { class: 'merged-checks' }, el('h3', {}, 'Merged before its checks finished'),
    merged.unreadable ? el('p', {}, 'The checks could not be read, so their result is unknown.') : merged.checks.map(checkLine));
}

function renderDecisions() {
  const focus = filterRole === 'approver';
  const cards = stories.flatMap(story => decisionCards(story, focus, false));
  const tray = $('decisions');
  if (!focus) {
    const rows = cards.map(card => el('button', { type: 'button', class: 'pending-row', onclick: () => openInbox(card.dataset.story, card.dataset.kind) },
      el('small', {}, card.querySelector('small').textContent),
      el('span', {}, card.querySelector('.title').textContent),
      el('em', {}, 'Answer →')));
    tray.hidden = cards.length === 0;
    tray.classList.remove('focus');
    $('board').hidden = false;
    tray.replaceChildren(el('h2', {}, 'Waiting on you · ' + cards.length,
      el('button', { type: 'button', class: 'link', onclick: () => setFilter('approver') }, 'Open inbox')), ...rows);
    return;
  }
  tray.hidden = false;
  tray.classList.toggle('focus', focus);
  $('board').hidden = focus;
  const header = el('h2', {}, 'Waiting on you · ' + cards.length,
    focus ? el('button', { type: 'button', class: 'link', onclick: () => setFilter('approver') }, 'Back to board')
      : el('button', { type: 'button', class: 'link', onclick: () => setFilter('approver') }, 'Open inbox'));
  keepFocus(tray, header, cards.length ? cards : [el('p', { class: 'empty' }, 'Nothing is waiting on you. Jarvis will post grooming questions here.')]);
}

let unread = 0;
const feedMinimized = () => document.body.classList.contains('feed-min');
const showUnread = () => { $('feed-unread').hidden = !unread; $('feed-unread').textContent = unread; };
function setFeedMinimized(minimized) {
  document.body.classList.toggle('feed-min', minimized);
  localStorage.setItem('aisdlc-feed-min', minimized ? '1' : '');
  const toggle = $('feed-toggle');
  toggle.textContent = minimized ? '+' : '−';
  toggle.title = minimized ? 'Restore live feed' : 'Minimize live feed';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', String(!minimized));
  if (!minimized) { unread = 0; showUnread(); }
}
$('feed-toggle').addEventListener('click', event => { event.stopPropagation(); setFeedMinimized(!feedMinimized()); });
$('feed-panel').addEventListener('click', () => { if (feedMinimized()) setFeedMinimized(false); });
setFeedMinimized(localStorage.getItem('aisdlc-feed-min') === '1');

const feedFiltered = () => Boolean(feedKeyword.trim() || feedStory);

function setFeedStory(id) {
  feedStory = id;
  renderFeed();
  (id ? $('feed-story-clear') : $('feed-keyword')).focus();
}

function clearFeedFilters() {
  feedKeyword = '';
  $('feed-keyword').value = '';
  setFeedStory(null);
}

$('feed-keyword').addEventListener('input', event => { feedKeyword = event.target.value; renderFeed(); });
$('feed-keyword').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  feedKeyword = '';
  event.target.value = '';
  renderFeed();
});
$('feed-story-clear').addEventListener('click', () => setFeedStory(null));

function renderFeed() {
  if (!lastFrameAt) return;
  const role = filterRole === 'approver' ? null : filterRole;
  const shownStories = stories.filter(story => (!role || belongsTo(story, role)) && (!filterRepo || story.repo === filterRepo));
  const events = feedEntries(shownStories, { keyword: feedKeyword, story: feedStory });
  const fresh = freshEntries(events, feedMaxSeq);
  const freshSeqs = new Set(fresh.map(event => event.seq));
  feedMaxSeq = stories.reduce((top, story) => (story.events ?? []).reduce((each, event) => Math.max(each, event.seq), top), feedMaxSeq ?? 0);
  for (const event of fresh) eventTimes.push(Date.now());
  if (feedMinimized() && fresh.length) { unread += fresh.length; showUnread(); }
  const narrowed = Boolean(role || filterRepo);
  $('feed-filtered').hidden = !feedFiltered() && !narrowed;
  $('feed-filtered').title = narrowed ? 'The board filter hides the other stories’ events here too. Clear it to see them.' : '';
  $('feed-story').hidden = !feedStory;
  $('feed-story-id').textContent = feedStory ?? '';
  const rows = events.map(event => {
    const role = eventRoles[event.type] ?? meta.phases[event.phase]?.[0] ?? 'coordinator';
    const picked = feedStory === event.story;
    const pick = el('button', { type: 'button', class: 'feed-id', title: !picked ? 'Show only ' + event.story : 'Show all stories' }, event.story);
    pick.addEventListener('click', click => { click.stopPropagation(); setFeedStory(picked ? null : event.story); });
    return el('li', { class: freshSeqs.has(event.seq) ? 'new' : '', 'data-role': role },
      avatar(role, { small: true }),
      el('div', {},
        el('div', { class: 'meta' }, pick, el('span', {}, event.type), el('time', { 'data-at': event.at }, ago(event.at))),
        el('p', {}, event.detail ?? '')));
  });
  if (!rows.length && feedFiltered()) {
    const clear = el('button', { type: 'button' }, 'Clear');
    clear.addEventListener('click', click => { click.stopPropagation(); clearFeedFilters(); });
    rows.push(el('li', { class: 'feed-empty' }, el('span', {}, 'No entries match'), clear));
  }
  $('feed').replaceChildren(...rows);
}

const designOf = story => (story.artifacts ?? []).findLast(artifact => artifact.kind === 'document' && /design[^\\/]*\.md$/i.test(artifact.path));
const hasDesign = story => !['scout', 'planning', 'approval'].includes(story.phase) && Boolean(story.plan || designOf(story));
const mediaUrl = (story, artifact) => '/api/media?' + new URLSearchParams({ story: story.id, id: artifact.id });

async function openDesign(id) {
  const story = stories.find(item => item.id === id);
  if (!story) return;
  const design = designOf(story);
  let text = story.plan ?? '';
  let source = 'Approved plan recorded in the story (no design file registered).';
  if (design) {
    try {
      const response = await fetch(mediaUrl(story, design));
      if (!response.ok) throw new Error();
      text = await response.text();
      source = 'Preserved design · ' + design.path;
    } catch {
      source = 'The preserved design is unavailable or changed. Showing the plan recorded in the story.';
    }
  }
  detailFor = null;
  $('detail-body').replaceChildren(
    el('small', {}, story.id + ' · approved plan and design'),
    el('h2', {}, story.title),
    el('p', { class: 'hint' }, source),
    md(text),
    el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => openDetail(id) }, 'Back to details')));
  showWindow($('detail'), story.id + ' · plan', () => openDesign(id));
}

const fileName = artifact => artifact.path.split(/[\\/]/).pop();
const texts = new Map();

function textOf(story, artifact) {
  const key = story.id + ':' + artifact.id;
  if (!texts.has(key)) {
    texts.set(key, fetch(mediaUrl(story, artifact)).then(response => response.ok ? response.text() : null).catch(() => null).then(text => {
      if (text === null) texts.delete(key);
      return text;
    }));
  }
  return texts.get(key);
}

function hasSidedCapture(story) {
  const { pairs, singles } = pairEvidence(story.artifacts ?? []);
  return pairs.length > 0 || singles.some(sideOf);
}

const currentUrl = (story, artifact) => mediaUrl(story, artifact) + '&current=1';
function unavailable(story, artifact, show) {
  const text = el('span', {}, 'Capture unavailable.');
  const note = el('p', { class: 'unavailable' }, text, ' ', el('code', {}, fileName(artifact)));
  fetch(mediaUrl(story, artifact), { headers: { Range: 'bytes=0-0' } }).then(response => {
    if (response.status === 404) text.textContent = 'The capture file is missing.';
    if (response.status !== 409) return;
    text.textContent = 'This file changed after it was registered.';
    note.append(' ', el('button', { type: 'button', class: 'link', onclick: () => {
      const shown = el('div', { class: 'current-file' }, el('p', { class: 'hint' }, 'Current file, not the one registered.'));
      note.replaceWith(shown);
      show(shown);
    } }, 'Show the current file'));
  }).catch(() => {});
  return note;
}
const showCurrent = (story, artifact, type) => async holder => {
  const url = currentUrl(story, artifact);
  if (type === 'image') return holder.append(el('img', { src: url, alt: artifact.caption }));
  if (type === 'video') return holder.append(el('video', { src: url, controls: true, preload: 'metadata' }));
  const response = await fetch(url).catch(() => null);
  holder.append(response?.ok ? el('pre', {}, await response.text()) : el('p', { class: 'unavailable' }, 'The capture file is missing.'));
};
const unavailableFor = (story, artifact) => unavailable(story, artifact, showCurrent(story, artifact, captureType(artifact)));

function textLines(lines, flag) {
  return el('div', { class: 'lines' }, lines.map(line => el('div', { class: 'line' + (line[flag] ? ' ' + flag : '') },
    el('span', { class: 'sign' }, line[flag] ? (flag === 'added' ? '+' : '-') : ' '), el('span', { class: 'text' }, line.text))));
}

function fillText(story, pane, artifact, text, lines, flag) {
  if (text === null) pane.replaceChildren(unavailableFor(story, artifact));
  else pane.replaceChildren(lines ? textLines(lines, flag) : el('pre', {}, text));
}

function mediaFor(story, artifact, type, enlarge) {
  const url = mediaUrl(story, artifact);
  if (type === 'image') {
    const image = el('img', { src: url, alt: artifact.caption, loading: 'lazy' });
    const holder = el('button', { type: 'button', class: 'thumb', 'aria-label': 'Enlarge ' + artifact.caption, onclick: enlarge }, image);
    image.addEventListener('error', () => holder.replaceWith(unavailableFor(story, artifact)));
    return [holder];
  }
  const video = el('video', { src: url, controls: true, preload: 'metadata' });
  video.addEventListener('error', () => video.replaceWith(unavailableFor(story, artifact)));
  return [video, el('button', { type: 'button', class: 'link', onclick: () => { video.pause(); enlarge(); } }, 'Enlarge')];
}

function captureFigure(story, artifact, partner) {
  const type = captureType(artifact);
  const enlarge = () => openViewer(story, artifact, partner);
  const figure = el('figure', { class: 'capture' }, el('figcaption', {}, artifact.caption));
  if (type === 'text') {
    figure.pane = el('div', { class: 'text-pane' }, el('p', { class: 'hint' }, 'Loading…'));
    figure.append(figure.pane, el('button', { type: 'button', class: 'link', onclick: enlarge }, 'Enlarge'));
  } else figure.append(...mediaFor(story, artifact, type, enlarge));
  return figure;
}

function captureRow(story, pair) {
  const figures = [captureFigure(story, pair.before, pair.after), captureFigure(story, pair.after, pair.before)];
  const row = el('div', { class: 'pair' }, figures);
  if (figures[0].pane) {
    Promise.all([textOf(story, pair.before), textOf(story, pair.after)]).then(([before, after]) => {
      const diff = before !== null && after !== null ? lineDiff(before, after) : null;
      fillText(story, figures[0].pane, pair.before, before, diff?.before, 'removed');
      fillText(story, figures[1].pane, pair.after, after, diff?.after, 'added');
      if (before !== null && after !== null && !diff) row.append(el('p', { class: 'hint note' }, 'Too long to highlight differences.'));
    });
  }
  return row;
}

function singleFigure(story, artifact) {
  const figure = captureFigure(story, artifact, null);
  if (figure.pane) textOf(story, artifact).then(text => fillText(story, figure.pane, artifact, text));
  return figure;
}

function openViewer(story, artifact, partner) {
  const type = captureType(artifact);
  const url = mediaUrl(story, artifact);
  const content = el('div', { class: 'viewer-media' });
  if (type === 'text') {
    content.append(el('p', { class: 'hint' }, 'Loading…'));
    textOf(story, artifact).then(text => content.replaceChildren(text === null ? unavailableFor(story, artifact) : el('pre', {}, text)));
  } else {
    const media = type === 'video' ? el('video', { src: url, controls: true }) : el('img', { src: url, alt: artifact.caption });
    media.addEventListener('error', () => media.replaceWith(unavailableFor(story, artifact)));
    content.append(media);
  }
  const swap = partner && el('button', { type: 'button', onclick: () => openViewer(story, partner, artifact) }, 'Show ' + sideOf(partner));
  $('viewer').replaceChildren(
    el('header', {}, el('span', { class: 'viewer-caption' }, artifact.caption), swap,
      el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => $('viewer').close() }, '✕')),
    content);
  if (!$('viewer').open) $('viewer').showModal();
}

$('viewer').addEventListener('close', () => { if (!$('viewer').open) $('viewer').replaceChildren(); });
$('viewer').addEventListener('click', event => { if (event.target === $('viewer')) $('viewer').close(); });

const turnOutcomes = { ended: 'Ended', failed: 'Failed', lost: 'Stopped, cause unknown' };
function turnOf(worker, failure) {
  if (failure) return failure.marker.replace(/^Failed(?: · )?/, 'Failed ' + ago(failure.at) + (failure.code == null ? '' : ' · ')).replace(/^Stopped, cause unknown$/, 'Stopped, cause unknown ' + ago(failure.at)) + (failure.line ? ' · ' + failure.line : '');
  if (worker?.turn) return 'Running, started ' + ago(worker.turn.at) + ' (process ' + worker.turn.pid + ')';
  if (worker?.lastTurn) return turnOutcomes[worker.lastTurn.outcome] + ' ' + ago(worker.lastTurn.at);
  return null;
}

function modelOf(story) {
  const ran = story.worker?.ran;
  if (ran) return ran.model + (ran.effort ? ' · ' + ran.effort + ' effort' : '');
  const tier = meta.phaseTiers?.[story.phase];
  if (!tier) return null;
  const chosen = meta.models?.[story.harness?.trim().toLowerCase()] ?? {};
  if (chosen[tier] === null) return story.harness + ' default · chosen in the profile';
  const named = chosen[tier];
  return named ? named + ' · set in the profile, not run yet' : 'Not run yet · ' + story.harness + ' will choose';
}

let detailFor = null;
let detailTimeKey = null;
let detailStage = '';
let detailPhase = null;
let detailKey = null;
let detailHistory = null;

function refreshDetailTime() {
  if (!detailFor || !$('detail').open) return;
  const story = stories.find(item => item.id === detailFor);
  const section = $('detail-body').querySelector('.time-section');
  if (!story?.timeline || !section) return;
  const key = JSON.stringify(story.timeline);
  if (key === detailTimeKey) return;
  detailTimeKey = key;
  const note = noteFocus(true);
  section.replaceChildren(...timeParts(story));
  restoreFocus(note, section);
}
const stageName = stage => stage.label ?? meta.phases[stage.phases[0]]?.[1] ?? stage.id;
const currentStage = story => stageOf(story.phase);

function stageTimes(story) {
  const times = new Map();
  if (!story.timeline) return times;
  let before = null;
  for (const step of measure(story.timeline, Date.now()).steps) {
    const stage = stageOf(step.phase);
    const sum = times.get(stage) ?? { length: 0, kinds: { working: 0, waiting: 0, idle: 0 }, visits: 0 };
    sum.length += step.length;
    for (const kind of Object.keys(sum.kinds)) sum.kinds[kind] += step.kinds[kind];
    if (stage !== before) sum.visits++;
    before = stage;
    times.set(stage, sum);
  }
  return times;
}

const eventList = (events, name = 'timeline') => el('ol', { class: name }, events.map(event =>
  el('li', {}, el('time', {}, new Date(event.at).toLocaleString()), ' ', el('b', {}, event.type), ' ', event.detail ?? '')));
const logOf = (title, events, name) => events.length > 0 && el('details', { class: 'stage-log' }, el('summary', {}, title + ' · ' + plural(events.length, 'event', 'events')), eventList(events, name));
const planButton = story => hasDesign(story) && designOf(story) && el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => openDesign(story.id) }, 'Open the design document'));
const filesSection = story => story.files?.length > 0 && el('section', {}, el('h3', {}, 'Files'), el('ul', {}, story.files.map(file => el('li', {}, el('code', {}, file.path), ' ', file.change))));
const stageNote = (title, text) => text && el('section', {}, el('h3', {}, title), el('p', { class: 'stage-note' }, text));
const stageStatus = story => story.blocked ? 'Blocked' : waitingOnYou(story) ? 'Waiting on you'
  : failureWords(story) ?? jarvisStatus(story) ?? (isBusy(story) ? alias(ownerOf(story)) + ' working' : 'Idle · ' + idleReason(story));

function cut(text) {
  const body = md(text, 'cut');
  if (text.length <= 900 && text.split('\n').length <= 12) { body.classList.remove('cut'); return body; }
  const more = el('button', { type: 'button', class: 'link', 'aria-expanded': 'false', onclick: () => {
    const open = more.getAttribute('aria-expanded') !== 'true';
    more.setAttribute('aria-expanded', String(open));
    body.classList.toggle('cut', !open);
    more.textContent = open ? 'Show less' : 'Show more';
  } }, 'Show more');
  return el('div', {}, body, more);
}

function stageRail(story, view, pick) {
  const row = (stage, label, outcome, time, lane) => el('button', {
    type: 'button', class: ['stage', outcome?.state, lane && 'lane-start'].filter(Boolean).join(' '), 'data-role': meta.phases[stage]?.[0],
    'aria-current': detailStage === stage && 'true', 'aria-label': label + (outcome ? ', ' + outcome.label.toLowerCase() : '') + (time ? ', ' + time : ''),
    onclick: () => pick(stage),
  }, el('i', { 'aria-hidden': 'true' }), el('span', { class: 'stage-name' }, label),
  ['returned', 'not-run', 'skipped'].includes(outcome?.state) && el('span', { class: 'stage-mark' }, outcome.label), time && el('span', { class: 'stage-time' }, time));
  let lane = null;
  return el('nav', { class: 'stage-rail', 'aria-label': 'Stages' }, row('', 'Whole story', null, ''), ...shownStages(story, view.spans).map(stage => {
    const name = meta.phases[stage.phases[0]]?.[2];
    const starts = name !== lane;
    lane = name;
    const time = view.times.get(stage.id);
    return row(stage.id, stageName(stage), outcomeOf(story, stage.id, view.spans, view.events), time ? duration(time.length) + (time.visits > 1 ? ' · ×' + time.visits : '') : '', starts);
  }));
}

const placeOf = item => item.path ? item.path + (item.line ? ':' + item.line : '') : '';
const FINDING_KINDS = { bug: 'Bug', 'test-gap': 'Test gap', security: 'Security', instruction: 'Instruction', docs: 'Docs', other: 'Other' };
const THREAD_OUTCOMES = { 'needs-owner': 'Needs you', 'to-build': 'Sent to build', fixed: 'Fixed', replied: 'Replied' };

function countsText({ kind, counts, notRun, earlier, reusedPass }) {
  if (reusedPass) return 'Mutation passed · unchanged since ' + reusedPass.slice(0, 12);
  const name = kind === 'tests' ? 'Tests' : 'Mutants';
  if (notRun) return name + ' · not run · ' + notRun;
  const survived = counts.total - counts.killed;
  return name + ' · ' + (kind === 'tests' ? counts.passed + ' passed · ' + counts.failed + ' failed'
    : counts.killed + ' of ' + counts.total + ' killed' + (survived ? ' · ' + survived + ' survived' : '')) + (earlier ? ' · from an earlier pass' : '');
}

const findingList = findings => el('ul', { class: 'findings' }, findings.map(item => el('li', { 'data-kind': item.kind }, el('span', { class: 'chip' }, FINDING_KINDS[item.kind] ?? item.kind), ' ',
  el('code', {}, placeOf(item)), ' ', el('span', { class: 'finding-summary' }, item.summary))));

function stageFindings(own) {
  let returned = 0;
  const rounds = oldestFirst(own).filter(event => ['return-to-build', 'handoff'].includes(event.type)).map(event => {
    const back = event.type === 'return-to-build';
    const round = returned + 1;
    if (back) returned++;
    return { event, title: 'Round ' + round + (back ? ' · sent back' : ' · passed') };
  }).reverse();
  return rounds.length > 0 && el('section', { class: 'stage-findings' }, el('h3', {}, 'Verdict'), rounds.flatMap(({ event, title }) => [
    el('h4', {}, title), event.findings?.length ? findingList(event.findings) : event.detail && cut(event.detail),
  ]));
}

function stageThreads(own, commits = true) {
  const rank = Object.keys(THREAD_OUTCOMES);
  const threads = own.flatMap(event => event.threads ?? []).map((item, index) => ({ item, index }))
    .sort((a, b) => rank.indexOf(a.item.outcome) - rank.indexOf(b.item.outcome) || a.index - b.index).map(entry => entry.item);
  return threads.length > 0 && el('section', { class: 'stage-threads' }, el('h3', {}, 'Review threads'),
    el('ul', {}, threads.map(item => el('li', { 'data-outcome': item.outcome }, el('span', { class: 'chip' }, THREAD_OUTCOMES[item.outcome] ?? item.outcome), ' ',
      el('span', { class: 'thread-author' }, item.author), ' ', item.path && el('code', {}, placeOf(item)), ' ',
      el('span', { class: 'thread-comment' }, item.comment), ' ', commits && item.commit && el('code', {}, item.commit.slice(0, 12))))));
}

function planVersions(events) {
  const versions = [];
  for (const event of oldestFirst(events)) {
    if (event.type === 'plan' && typeof event.plan === 'string') versions.push({ number: versions.length + 1, text: event.plan });
    else if (['approve', 'plan-feedback'].includes(event.type) && versions.length) versions.at(-1).outcome = event;
    else if (event.type === 'replan' && versions.length) versions.at(-1).reopened = event;
  }
  return versions.reverse();
}

const planOutcome = version => version.reopened ? 'approved, then reopened ' + new Date(version.reopened.at).toLocaleString()
  : version.outcome ? (version.outcome.type === 'approve' ? 'approved ' : 'sent back ') + new Date(version.outcome.at).toLocaleString() : 'not decided';

const planHistory = versions => versions.length > 0 && el('details', { class: 'plan-history' }, el('summary', {}, 'How the plan evolved · ' + plural(versions.length, 'earlier version', 'earlier versions')),
  versions.map(version => el('section', { class: 'plan-version' }, el('h4', {}, 'Version ' + version.number + ' · ' + planOutcome(version)),
    version.outcome?.type === 'plan-feedback' && el('p', { class: 'plan-feedback stage-note' }, version.outcome.detail),
    version.reopened?.detail && el('p', { class: 'stage-note' }, version.reopened.detail), cut(version.text))));

function planSections(story, events) {
  const versions = planVersions(events);
  if (story.phase === 'approval') return { body: [], history: planHistory(versions.slice(1)) };
  if (story.phase === 'planning') {
    const feedback = versions[0]?.outcome?.type === 'plan-feedback' && versions[0].outcome.detail;
    return {
      body: [
        feedback && el('section', { class: 'plan-asked' }, el('h3', {}, 'What you asked to change'), el('p', { class: 'stage-note' }, feedback)),
        story.draftPlan && el('section', {}, el('h3', {}, 'Working plan (draft)'), md(story.draftPlan.text)),
      ],
      history: versions.length ? planHistory(versions) : story.plan && el('details', { class: 'plan-history' }, el('summary', {}, 'Plan being replaced'), md(story.plan)),
    };
  }
  const approved = versions.find(version => version.outcome?.type === 'approve');
  const text = approved?.text ?? story.plan;
  return {
    body: text && el('section', { class: 'plan-approved' }, el('h3', {}, 'Approved plan'),
      approved && el('p', { class: 'plan-outcome' }, (versions.length > 1 ? 'Version ' + approved.number + ' · ' : '') + 'Approved ' + new Date(approved.outcome.at).toLocaleString()), planButton(story), md(text)),
    history: planHistory(versions.filter(version => version !== approved && version.text !== text)),
  };
}

function returnSection(story, stage, view) {
  const returns = returnsOf(view.spans, view.events, stage).filter(item => item.event.type !== 'plan-feedback');
  if (!returns.length) return null;
  const reason = ({ event, from }) => [el('p', { class: 'stage-origin' }, 'From ' + stageName(stageById(stageOf(from))) + ' · ' + new Date(event.at).toLocaleString()),
    cut(event.detail ?? ''), event.findings?.length > 0 && findingList(event.findings)];
  return el('section', { class: 'stage-return' }, el('h3', {}, 'Why it came back'), reason(returns[0]),
    returns.length > 1 && el('details', {}, el('summary', {}, plural(returns.length - 1, 'earlier return', 'earlier returns')), returns.slice(1).flatMap(reason)));
}

function questionSection(story, view, stage) {
  const questions = questionsOf(story, view.spans, view.events, stage);
  return questions.length > 0 && el('section', { class: 'stage-questions' }, el('h3', {}, 'Questions and answers'), questions.map(question => el('div', { class: 'qa' },
    cut(question.prompt ?? question.id), el('p', { class: 'answer' }, el('b', {}, question.withdrawn ? 'Withdrawn: ' : 'Answer: '), question.withdrawn ? question.withdrawn.reason : question.answer))));
}

const artifactLink = (story, artifact) => el('li', {}, el('a', { href: mediaUrl(story, artifact), target: '_blank', rel: 'noopener' }, artifact.kind + ' · ' + artifact.caption + ' (' + fileName(artifact) + ')'));
const isDiagram = artifact => artifact.kind === 'diagram';

function evidenceSection(story) {
  const { pairs, singles } = pairEvidence((story.artifacts ?? []).filter(artifact => !isDiagram(artifact)));
  return pairs.length + singles.length > 0 && el('section', { id: 'evidence', class: 'captures' }, el('h3', {}, 'Before and after'),
    pairs.map(pair => captureRow(story, pair)),
    singles.length > 0 && el('div', { class: 'singles' }, singles.map(artifact => singleFigure(story, artifact))));
}

function diagramSection(story) {
  const { singles, pairs } = pairEvidence((story.artifacts ?? []).filter(isDiagram).map(artifact => ({ ...artifact, caption: artifact.caption ?? '' })));
  const shown = [...pairs.flatMap(pair => [pair.before, pair.after]), ...singles];
  return shown.length > 0 && el('section', { class: 'captures stage-diagram' }, el('h3', {}, 'Architecture diagram'), shown.map(artifact => singleFigure(story, artifact)));
}

function documentSection(story, title, artifacts) {
  return artifacts.length > 0 && el('section', { class: 'stage-documents' }, el('h3', {}, title), el('ul', { class: 'evidence' }, artifacts.map(artifact => artifactLink(story, artifact))));
}
const documentsOf = story => pairEvidence(story.artifacts ?? []).documents;

function producedSection(story, stage, view) {
  const documents = documentsOf(story);
  const own = (story.artifacts ?? []).filter(artifact => artifact.at && stageOf(phaseAt(view.spans, artifact.at)) === stage);
  const captures = ['comparison', 'diagram'].includes(stage) ? [] : own.filter(artifact => !documents.includes(artifact) && !isDiagram(artifact));
  return [captures.length > 0 && el('section', { class: 'captures stage-captures' }, el('h3', {}, 'Captured here'), el('div', { class: 'singles' }, captures.map(artifact => singleFigure(story, artifact)))),
    documentSection(story, 'Produced', own.filter(artifact => documents.includes(artifact)))];
}

function retroSection(story, events, spans) {
  const lessons = endingOf(eventsOf(spans, events, ['retro']).filter(event => event.type === 'handoff'))?.detail;
  const list = lessonList(story);
  return [lessons && el('section', { class: 'stage-lessons' }, el('h3', {}, 'Lessons'), cut(lessons)),
    list && el('section', {}, el('h3', {}, 'Lesson pull requests'), list)];
}

const FILE_STATUS = { added: 'Added', deleted: 'Deleted', renamed: 'Renamed', mode: 'Mode changed' };
const countsOf = item => [el('span', { class: 'plus' }, '+' + item.added), ' ', el('span', { class: 'minus' }, '−' + item.removed)];
const totalOf = files => ({ added: files.reduce((sum, file) => sum + file.added, 0), removed: files.reduce((sum, file) => sum + file.removed, 0) });
const nameOf = file => file.from ? file.from + ' → ' + file.path : file.path;

async function loadDiff(story) {
  const response = await fetch('/api/diff?story=' + encodeURIComponent(story.id)).catch(() => null);
  const diff = response?.ok ? await response.json().catch(() => null) : null;
  return Array.isArray(diff?.files) ? diff : { files: [], reason: 'The changes could not be loaded.' };
}

function diffRow(row) {
  if (row.hunk) return el('tr', { class: 'hunk' }, el('td', { colspan: '4' }, row.hunk));
  const side = (cell, kind) => [el('td', { class: 'num' }, cell ? String(cell.line) : ''),
    el('td', { class: 'code ' + (cell ? (row.same ? 'same' : kind) : 'blank') }, cell ? cell.text : '', cell?.noNewline && el('small', {}, ' no newline at end'))];
  return el('tr', {}, side(row.left, 'removed'), side(row.right, 'added'));
}

function diffBody(file, listOnly) {
  if (file.binary) return el('p', { class: 'hint' }, 'Binary file changed.');
  if (listOnly) return el('p', { class: 'hint' }, 'The change is too large to show here.');
  if (!file.patch) return el('p', { class: 'hint' }, file.status === 'mode' ? 'Only the file mode changed.' : 'No lines changed.');
  return el('div', {}, el('table', { class: 'diff-table' }, el('colgroup', {}, ['num', 'code', 'num', 'code'].map(name => el('col', { class: name }))), el('tbody', {}, rowsOf(file.patch).map(diffRow))),
    file.cut && el('p', { class: 'hint' }, plural(file.cut, 'more line is', 'more lines are') + ' not shown.'));
}

function diffFile(file, listOnly, open) {
  const body = el('div', { class: 'diff-body' });
  const fill = () => { if (!body.children.length) body.append(diffBody(file, listOnly)); };
  const details = el('details', { class: 'diff-file', 'data-path': file.path, ontoggle: () => { if (details.open) fill(); } },
    el('summary', {}, el('code', {}, nameOf(file)), ' ', FILE_STATUS[file.status] && el('span', { class: 'hint' }, FILE_STATUS[file.status]), ' ', countsOf(file)), body);
  details.show = wanted => { if (wanted) fill(); details.open = wanted; };
  details.show(open);
  return details;
}

function openChanges(story, diff, path) {
  const files = diff.files.map(file => diffFile(file, diff.listOnly, file.path === path || (!path && diff.files.length <= 20 && file.added + file.removed <= 400)));
  const every = open => el('button', { type: 'button', onclick: () => files.forEach(file => file.show(open)) }, open ? 'Expand all' : 'Collapse all');
  $('viewer').replaceChildren(
    el('header', {}, el('span', { class: 'viewer-caption' }, story.id + ' · ' + plural(diff.files.length, 'file', 'files') + ' changed'), every(true), every(false),
      el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => $('viewer').close() }, '✕')),
    el('div', { class: 'viewer-diff' }, files));
  if (!$('viewer').open) $('viewer').showModal();
  files.find(file => file.getAttribute('data-path') === path)?.scrollIntoView();
}

function changesSection(story) {
  const holder = el('div', { class: 'changes' }, el('p', { class: 'hint' }, 'Loading the changes…'));
  loadDiff(story).then(diff => {
    if (diff.reason) return holder.replaceChildren(...[el('p', { class: 'hint' }, diff.reason), filesSection(story)].filter(Boolean));
    const view = path => () => loadDiff(story).then(fresh => openChanges(story, fresh.files.length ? fresh : diff, path));
    const from = diff.base.slice(0, 7) + ' to ' + diff.head.slice(0, 7);
    holder.replaceChildren(...[
      el('p', { class: 'changes-total' }, diff.files.length ? [plural(diff.files.length, 'file', 'files') + ' ', ...countsOf(totalOf(diff.files))] : 'No files changed yet', el('span', { class: 'hint' }, ' · ' + from + (diff.uncommitted ? ' and uncommitted work' : ''))),
      diff.files.length > 0 && el('p', {}, el('button', { type: 'button', class: 'link', onclick: view() }, 'View side by side')),
      diff.files.length > 0 && el('ul', { class: 'changed-files' }, diff.files.map(file => el('li', {}, el('button', { type: 'button', class: 'link', onclick: view(file.path) }, nameOf(file)), ' ', countsOf(file)))),
      diff.untracked?.length > 0 && el('p', { class: 'hint' }, 'New files git does not track yet: ' + diff.untracked.join(', ')),
    ].filter(Boolean));
  });
  return el('section', {}, el('h3', {}, 'Files changed'), holder);
}

function changesButton(story) {
  const note = el('span', { class: 'hint' });
  return el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => loadDiff(story).then(diff => {
    if (diff.files.length) openChanges(story, diff);
    else note.textContent = ' ' + (diff.reason ?? 'No files changed.');
  }) }, 'View the changes side by side'), note);
}

const prFiles = url => /\/pull\/\d+\/?$/.test(url) ? url.replace(/\/?$/, '/files') : /\/pullrequest\/\d+\/?$/i.test(url) ? url + '?_a=files' : url;
let observedRows = null;
function prRows(story, draw) {
  const content = item => [draw(item)].flat(Infinity).filter(Boolean);
  const holder = el('div', {}, ...content(story));
  observedRows = { holder, content, seen: JSON.stringify(story.prObservation ?? null) };
  return holder;
}
function redrawObserved(story) {
  const seen = JSON.stringify(story.prObservation ?? null);
  if (!observedRows || observedRows.seen === seen) return;
  observedRows.seen = seen;
  observedRows.holder.replaceChildren(...observedRows.content(story));
}

function pullRequestSection(story) {
  return [
    story.pr && el('p', {}, el('a', { href: story.pr, target: '_blank', rel: 'noopener' }, story.pr)),
    prRows(story, observedSection),
  ];
}

function observedSection(story) {
  const runs = requiredRuns(story);
  const seen = story.prObservation;
  return [
    seen && el('p', { class: 'stage-checks' }, 'Last seen ', el('time', { 'data-at': seen.at }, ago(seen.at)), ' · ' + (seen.status === 'merged' ? 'merged' : seen.status === 'closed' ? 'closed without merge' : 'checks ' + seen.status) + ' · ' + seen.head.slice(0, 7)
      + (seen.failures?.length ? ' · ' + seen.failures.join(', ') : '')),
    checkList(seen),
    reviewState(story),
    hasSidedCapture(story) && el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id, false, 'comparison') }, 'View before and after')),
    runs && el('div', { class: 'stage-runs' }, runs),
  ];
}

const messages = new Map();
let liveMessage = null;
async function loadMessage(story, worker) {
  const key = story.id + ':' + worker.id;
  if (messages.has(key)) return messages.get(key);
  const response = await fetch('/api/message?' + new URLSearchParams({ story: story.id, worker: worker.id })).catch(() => null);
  const body = response?.ok ? await response.json().catch(() => null) : null;
  const turns = Array.isArray(body?.turns) ? body.turns.filter(turn => turn.text) : [];
  if (turns.length && !body.running) messages.set(key, { turns, running: false });
  return { turns, running: Boolean(body?.running) };
}

function showMessage(holder, { turns, running }) {
  const last = turns.at(-1);
  holder.replaceChildren(...[
    running && el('p', { class: 'hint' }, 'Still working. Latest message, ' + new Date(last.at).toLocaleTimeString() + ':'),
    cut(last.text),
    turns.length > 1 && el('details', {}, el('summary', {}, plural(turns.length - 1, 'earlier message', 'earlier messages')), turns.slice(0, -1).reverse().flatMap(turn => [
      el('p', { class: 'stage-origin' }, new Date(turn.at).toLocaleString()), cut(turn.text)])),
  ].filter(Boolean));
}

function refreshMessage() {
  if (!liveMessage || Date.now() - liveMessage.at < 15000) return;
  const { story, worker, holder } = liveMessage;
  if (!$('detail').open || detailFor !== story.id || !holder.isConnected) { liveMessage = null; return; }
  liveMessage.at = Date.now();
  loadMessage(story, worker).then(found => {
    if (!holder.isConnected) return;
    const text = found.turns.map(turn => turn.text).join('\n') + found.running;
    if (found.turns.length && text !== holder.shown) { holder.shown = text; showMessage(holder, found); }
    if (!found.running && liveMessage?.holder === holder) liveMessage = null;
  });
}

function messageSection(story, stage, own, view, noted, logged) {
  const ending = noted ? null : endingOf(own);
  const last = visitsOf(view.spans, stage).at(-1);
  const workers = workersOf(own);
  const note = title => ending?.detail && el('section', { class: 'stage-closing' }, el('h3', {}, title), cut(ending.detail));
  if (!workers.length) return note("Jarvis's note");
  const unattended = last && !workers.some(worker => Date.parse(worker.at) >= last.from);
  const section = el('section', { class: 'stage-said' });
  const fallback = () => section.replaceChildren(...(unattended ? [] : [note('Closing note')]).filter(Boolean));
  const [newest, ...earlier] = workers;
  const holder = el('div', { class: 'said' }, el('p', { class: 'hint' }, 'Loading…'));
  const failed = story.worker?.id === newest.id && Boolean(failureOf(story));
  section.append(el('h3', {}, failed ? 'Last output before it stopped' : 'What the agent said'), el('p', { class: 'stage-origin' }, alias(newest.role) + ' · started ' + new Date(newest.at).toLocaleString()), holder);
  const running = story.worker?.id === newest.id && Boolean(story.worker.turn);
  if (running) liveMessage = { story, worker: newest, holder, at: Date.now() };
  loadMessage(story, newest).then(found => {
    if (found.turns.length) showMessage(holder, found);
    else if (running) holder.replaceChildren(el('p', { class: 'hint' }, 'Nothing said yet.'));
    else if (earlier.length) holder.replaceChildren(...(ending?.detail && !unattended ? [logged && el('h4', {}, 'Closing note'), cut(ending.detail)].filter(Boolean) : [el('p', { class: 'hint' }, 'No message was kept.')]));
    else fallback();
  });
  if (earlier.length) section.append(el('details', { class: 'earlier-agents' }, el('summary', {}, plural(earlier.length, 'earlier agent', 'earlier agents')), earlier.map(worker => {
    const body = el('div', { class: 'said' });
    let asked = false;
    return el('details', { ontoggle: event => {
      event.stopPropagation?.();
      if (asked) return;
      asked = true;
      body.replaceChildren(el('p', { class: 'hint' }, 'Loading…'));
      loadMessage(story, worker).then(found => found.turns.length ? showMessage(body, found) : body.replaceChildren(el('p', { class: 'hint' }, 'No message was kept.')));
    } }, el('summary', {}, alias(worker.role) + ' · ' + new Date(worker.at).toLocaleString()), body);
  })));
  return [unattended && note("Jarvis's note"), section];
}

function stepNote(view, phase) {
  const ending = endingOf(eventsOf(view.spans, view.events, [phase]));
  return ending?.detail && el('section', { class: 'stage-step-note' }, el('h3', {}, meta.phases[phase][1]), cut(ending.detail));
}

const VERDICTS = { CLEAN: 'Clean', APPROVE: 'Approved', ACCEPTED: 'Accepted', CONCERNS: 'Concerns', BLOCK: 'Block' };
const CHECK_RESULTS = { passed: 'passed', failed: 'failed', 'not-run': 'not run' };
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'unrated'];
const TEST_TYPES = [['unit', 'unit'], ['integration', 'integration'], ['e2e', 'end-to-end'], ['docs', 'documentation']];

const checkList = seen => seen?.checks?.length > 0 && el('ul', { class: 'summary-rows' },
  seen.checks.map(check => el('li', {}, check.name, ' · ', check.result)),
  seen.moreChecks > 0 && el('li', {}, plural(seen.moreChecks, 'more check', 'more checks')));

const endedIn = (view, events) => {
  const ordered = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.seq - b.seq);
  return ordered.map((event, index) => ({ ...event, before: index ? ordered[index - 1].phase : phaseAt(view.spans, event.at) }));
};

function latestVisit(events, stage) {
  let visit = [];
  for (const event of events) {
    if (stageOf(event.phase) === stage && stageOf(event.before) !== stage) visit = [];
    if (stageOf(event.before) === stage) visit.push(event);
  }
  return visit;
}

function recordedOf(stage, events) {
  if (stage === 'publishing') {
    const opened = events.findLast(event => ['pr-opened', 'return-to-build', 'replan'].includes(event.type));
    return opened?.type === 'pr-opened' && opened.summary ? [opened] : [];
  }
  const visit = latestVisit(events, stage);
  if (stage === 'planning') {
    const plan = visit.findLast(event => ['plan', 'plan-feedback', 'replan'].includes(event.type));
    return plan ? [plan] : [];
  }
  return stageById(stage).phases.flatMap(phase => visit.findLast(event => event.before === phase && event.summary) ?? []);
}

const rows = (...items) => {
  const shown = items.flat().filter(Boolean);
  return shown.length > 0 && el('ul', { class: 'summary-rows' }, shown.map(item => el('li', {}, item)));
};
const labelled = (label, text) => text && el('span', {}, el('b', {}, label + ': '), text);

function gateRows(events) {
  const visit = latestVisit(events, 'gates');
  const checks = visit.findLast(event => event.before === 'gates' && event.summary)?.summary.checks ?? [];
  const ran = phase => visit.findLast(event => event.before === phase && (event.counts || event.notRun || event.reusedPass));
  const counted = (kind, event) => event && (event.reusedPass ? 'Mutation passed · unchanged since the last pass' : countsText({ kind, ...event }));
  return rows(counted('tests', ran('gates')), counted('mutants', ran('mutation')),
    checks.map(check => check.name + ' · ' + CHECK_RESULTS[check.result] + (check.note ? ' · ' + check.note : '')));
}

function reviewRows(events, { verdict }) {
  const rounds = events.filter(event => event.before === 'review' && ['handoff', 'return-to-build'].includes(event.type));
  const found = new Map();
  rounds.forEach((round, index) => {
    for (const item of round.findings ?? []) {
      const key = JSON.stringify([item.path, item.summary]);
      found.set(key, { ...item, severity: item.severity ?? found.get(key)?.severity, index });
    }
  });
  const passedAfter = index => rounds.slice(index + 1).some(round => round.type === 'handoff');
  const status = ({ index }) => index === rounds.length - 1 && rounds[index].type === 'handoff' ? 'Left open (accepted)' : passedAfter(index) ? 'Fixed' : 'Open';
  const findings = [...found.values()];
  const bySeverity = SEVERITIES.map(severity => [severity, findings.filter(item => (item.severity ?? 'unrated') === severity).length]).filter(([, n]) => n);
  return [
    rows(labelled('Verdict', VERDICTS[verdict]), plural(findings.length, 'finding', 'findings') + (bySeverity.length ? ': ' + bySeverity.map(([severity, n]) => n + ' ' + severity).join(', ') : '')),
    findings.length > 0 && el('ul', { class: 'findings' }, findings.map(item => el('li', { 'data-kind': item.kind },
      el('span', { class: 'chip' }, FINDING_KINDS[item.kind] ?? item.kind), ' ', el('span', { class: 'chip' }, item.severity ?? 'unrated'), ' ',
      el('code', {}, placeOf(item)), ' ', el('span', { class: 'finding-summary' }, item.summary), ' ', el('span', { class: 'chip' }, status(item))))),
  ];
}

function pullRequestRows(story, events, opened) {
  return [
    story.pr && el('p', {}, el('a', { href: story.pr, target: '_blank', rel: 'noopener' }, story.pr)),
    prRows(story, item => observedSummary(item, events, opened)),
    hasSidedCapture(story) && el('p', {}, el('button', { type: 'button', class: 'link', onclick: () => openDetail(story.id, false, 'comparison') }, 'View before and after')),
    changesButton(story),
  ];
}

function observedSummary(story, events, opened) {
  const seen = story.prObservation;
  const merged = story.retro?.mergedAt || seen?.status === 'merged' || events.some(event => event.type === 'merged');
  const ready = !opened.summary.draft || events.some(event => event.type === 'pr-ready' && event.seq > opened.seq);
  const closed = seen?.status === 'closed';
  const ended = merged || closed;
  const state = merged ? 'Merged' : closed ? 'Closed without merge' : ready ? 'Ready' : 'Draft';
  const waiting = [
    openQuestions(story).length > 0 && 'answer ' + plural(openQuestions(story).length, 'question', 'questions'),
    !ended && seen?.review?.changesRequested.length > 0 && 'changes requested by ' + seen.review.changesRequested.join(', '),
    !ended && story.phase === 'merge' && 'review and merge the pull request',
  ].filter(Boolean);
  const unlisted = !seen?.checks?.length && ['failed', 'running'].includes(seen?.status);
  return [
    rows(labelled('State', state), labelled('Waiting on you', waiting.join('; ') || 'Nothing'),
      unlisted && labelled('Checks', [seen.status, seen.failures?.join(', ')].filter(Boolean).join(' · '))),
    checkList(seen),
    story.requiredPipelines?.length > 0 && el('div', { class: 'stage-runs' }, story.requiredPipelines.map(name => {
      const run = runOnHead(story, name);
      return el('div', {}, name + ': ' + (run ? run.result + ' · ' : 'no run yet'), run && el('a', { href: run.url, target: '_blank', rel: 'noopener' }, 'link'));
    })),
    reviewState(story),
  ];
}

function summaryRows(story, stage, events, recorded) {
  const of = phase => recorded.find(event => event.before === phase)?.summary;
  const first = recorded[0]?.summary;
  if (stage === 'scout') return rows(labelled('Touches', first.touches), labelled('Main finding', first.finding), labelled('Risks', first.risks));
  if (stage === 'testing') {
    const tests = of('testing');
    const red = of('red');
    return rows(
      tests && [plural(tests.new + tests.updated, 'test', 'tests') + ' · ' + tests.new + ' new, ' + tests.updated + ' updated',
        TEST_TYPES.filter(([key]) => tests.types[key]).map(([key, name]) => tests.types[key] + ' ' + name).join(', '),
        labelled('Covers', tests.covers), labelled('Not covered', tests.notCovered)],
      red && labelled(red.asExpected ? 'Red run failed as expected' : 'Red run did not fail as expected', red.reason));
  }
  if (stage === 'building') return [rows(first.changed), changesSection(story),
    story.pr && el('p', {}, el('a', { href: prFiles(story.pr), target: '_blank', rel: 'noopener' }, 'Files changed in the pull request'))];
  if (stage === 'gates') return gateRows(events);
  if (stage === 'review') return [reviewRows(events, first), changesButton(story)];
  if (stage === 'comparison') return [rows(first.differs), evidenceSection(story)];
  if (stage === 'diagram') return [rows(first.shows), diagramSection(story)];
  if (stage === 'publishing') return pullRequestRows(story, events, recorded[0]);
  if (stage === 'pr-review') {
    const threads = latestVisit(events, stage).flatMap(event => event.threads ?? []);
    const counted = Object.entries(THREAD_OUTCOMES).map(([outcome, name]) => [threads.filter(item => item.outcome === outcome).length, name.toLowerCase()]).filter(([n]) => n);
    return [story.pr && el('p', {}, el('a', { href: story.pr, target: '_blank', rel: 'noopener' }, story.pr)),
      rows(first.feedback, counted.map(([n, name]) => n + ' ' + name).join(' · ')), stageThreads([{ threads }], false)];
  }
  const lessonPrs = story.retro?.lessonPrs ?? [];
  return [
    first.lessons.length > 0 && [el('h4', {}, 'Lessons'), rows(first.lessons)],
    lessonPrs.length > 0 && [el('h4', {}, 'Lesson pull requests'), rows(lessonPrs.map(item => [el('a', { href: item.url, target: '_blank', rel: 'noopener' }, item.url), ' · ' + lessonState(item)]))],
    first.followups.length > 0 && [el('h4', {}, 'Follow-ups not filed'), rows(first.followups)],
    first.lessons.length + first.followups.length + lessonPrs.length === 0 && el('p', {}, 'No lessons or follow-ups.'),
  ];
}

function notesSection(recorded) {
  const notes = recorded.flatMap(event => event.notes ?? []);
  return notes.length > 0 && el('section', { class: 'stage-notes' }, el('h3', {}, 'Notes'), rows(notes));
}

function fullLog(events, message, kept) {
  const holder = el('div', {});
  let loaded = false;
  const log = el('details', { class: 'stage-log', ontoggle: () => {
    if (!log.open || loaded) return;
    loaded = true;
    holder.append(...[message()].flat(Infinity).filter(Boolean));
  } }, el('summary', {}, 'Stage log · ' + plural(events.length, 'event', 'events')), holder, ...kept.flat(Infinity).filter(Boolean), eventList(events, 'stage-events'));
  return log;
}

function stagePane(story, stage, view) {
  const entry = stageById(stage);
  const current = currentStage(story) === stage;
  const own = eventsOf(view.spans, view.events, entry.phases);
  const time = view.times.get(stage);
  const outcome = outcomeOf(story, stage, view.spans, view.events);
  const failure = current && failureOf(story);
  const results = stage === 'gates' ? gateResult(own) : [];
  const review = stage === 'review' && stageFindings(own);
  const lessons = stage === 'retro' ? retroSection(story, view.events, view.spans) : [];
  const log = own.filter(event => !isPlumbing(event));
  const events = endedIn(view, view.events);
  const recorded = recordedOf(stage, events);
  const plan = stage === 'planning' && planSections(story, view.events);
  const summarised = stage === 'planning' || recorded.some(event => event.summary);
  const stopped = failure && el('p', { class: 'stage-stopped' }, 'This stage stopped. ' + failureNote(failure));
  const head = [
    el('header', { class: 'stage-head' }, el('strong', {}, stageName(entry)),
      current && entry.phases.length > 1 && meta.phases[story.phase]?.[1] !== stageName(entry) && el('span', { class: 'stage-step' }, phaseLabel(story)),
      el('span', { class: 'stage-state' }, current ? stageStatus(story) : outcome.label),
      time && el('span', { class: 'stage-spent' }, stepText('', time).trim())),
    current && story.blocked && el('p', { class: 'stage-alert' }, story.blocked),
    failure && el('div', { class: 'stage-alert' }, el('p', {}, failure.head), failure.tail.map(line => el('div', {}, line))),
    current && windowDecisions(story),
    (stage !== 'planning' || current) && returnSection(story, stage, view),
    stopped,
  ];
  if (summarised) {
    const [captures, documents] = producedSection(story, stage, view);
    return [
      head,
      plan ? [plan.body, captures] : [el('section', { class: 'stage-summary' }, el('h3', {}, 'Summary'), [summaryRows(story, stage, events, recorded)].flat(Infinity).filter(Boolean)), captures],
      notesSection(recorded),
      fullLog(log, () => messageSection(story, stage, own, view, false, true), [
        stage === 'testing' && workersOf(own).length > 0 && stepNote(view, 'red'),
        stage === 'gates' && workersOf(own).length > 0 && stepNote(view, 'mutation'),
        stageThreads(own),
        questionSection(story, view, stage), documents, plan && plan.history,
      ]),
    ];
  }
  return [
    head,
    results.map(result => el('p', { class: 'stage-counts' }, countsText(result))),
    stage === 'review' && current && story.reviewRounds > 0 && el('p', {}, 'Review round ' + (story.reviewRounds + 1)),
    review,
    stage === 'comparison' && evidenceSection(story),
    stage === 'diagram' && [current && stageNote('Diagram scope', story.diagram?.detail), diagramSection(story)],
    stage === 'publishing' && pullRequestSection(story),
    ['review', 'publishing'].includes(stage) && (current || time) && changesButton(story),
    stage === 'pr-review' && [story.pr && el('p', {}, el('a', { href: story.pr, target: '_blank', rel: 'noopener' }, story.pr)), stageThreads(own), current && stageNote('New feedback', story.prReview?.detail)],
    lessons,
    messageSection(story, stage, own, view, Boolean(review) || lessons.some(Boolean)),
    stage === 'testing' && workersOf(own).length > 0 && stepNote(view, 'red'),
    stage === 'gates' && workersOf(own).length > 0 && stepNote(view, 'mutation'),
    questionSection(story, view, stage),
    stage === 'building' && [changesSection(story), story.pr && el('p', {}, el('a', { href: prFiles(story.pr), target: '_blank', rel: 'noopener' }, 'Files changed in the pull request'))],
    producedSection(story, stage, view),
    logOf('Stage log', log, 'stage-events'),
  ];
}

function wholeStory(story, view) {
  return [
    windowDecisions(story),
    el('p', { class: 'story-state' }, story.phase === 'closed' ? (story.retro?.mergedAt ? 'Merged ' + new Date(story.retro.mergedAt).toLocaleString() : 'Closed') : phaseLabel(story) + ' · ' + stageStatus(story)),
    story.pr && el('p', {}, el('a', { href: story.pr, target: '_blank', rel: 'noopener' }, story.pr)),
    retroSection(story, view.events, view.spans),
    story.phase !== 'approval' && [planButton(story), story.plan && el('details', { class: 'story-plan' }, el('summary', {}, story.phase === 'planning' ? 'Plan being replaced' : 'Approved plan'), md(story.plan))],
    questionSection(story, view),
    evidenceSection(story),
    diagramSection(story),
    documentSection(story, 'Documents', documentsOf(story)),
    filesSection(story),
    logOf('All events', view.events),
  ];
}

const windowDecisions = story => el('div', { class: 'stage-decisions' }, decisionCards(story, false, true));
function refreshWindowDecisions() {
  const host = $('detail-body').querySelector('.stage-decisions');
  const story = stories.find(item => item.id === detailFor);
  if (host && story) host.replaceChildren(...decisionCards(story, false, true));
}
const decisionKey = story => JSON.stringify([story.workerHealth, story.phase, story.planSeq ?? null, openQuestions(story).map(question => question.id), story.blocked ?? null, story.mergedChecks ?? null]);
function syncDetail() {
  const story = stories.find(item => item.id === detailFor);
  if (!story || !$('detail').open) return;
  if (decisionKey(story) === detailKey) return redrawObserved(story);
  openDetail(story.id, false, detailStage === detailPhase ? currentStage(story) : detailStage);
}

async function loadHistory(story, toEvidence) {
  const asked = { id: story.id, revision: story.revision, events: null };
  detailHistory = asked;
  const response = await fetch('/api/history?story=' + encodeURIComponent(story.id)).catch(() => null);
  const history = response?.ok ? await response.json().catch(() => null) : null;
  if (detailHistory !== asked || !Array.isArray(history) || !history.length) return;
  asked.events = history;
  if (!$('detail').open || detailFor !== story.id || !$('detail-body').querySelector('.stages')) return;
  const kept = $('detail-body').querySelector('.stage-decisions');
  const active = document.activeElement;
  const inside = Boolean(active) && Boolean(kept) && Boolean(active.closest?.('.stage-decisions'));
  const onRail = Boolean(active?.closest?.('.stage-rail'));
  const bar = noteFocus(true);
  openDetail(story.id, toEvidence, detailStage);
  const drawn = $('detail-body').querySelector('.stage-decisions');
  if (kept && drawn && inside) { drawn.replaceWith(kept); active.focus({ preventScroll: true }); }
  if (onRail) $('detail-body').querySelector('.stage[aria-current]')?.focus({ preventScroll: true });
  restoreFocus(bar, $('detail-body'));
}

function openDetail(id, toEvidence, stage) {
  const story = stories.find(item => item.id === id);
  if (!story) return;
  if (stage === undefined) detailHistory = null;
  if (stage !== undefined) detailStage = stage;
  else if (toEvidence) detailStage = 'comparison';
  else if (detailFor !== id || !$('detail').open) detailStage = currentStage(story);
  detailFor = id;
  detailPhase = currentStage(story);
  detailKey = decisionKey(story);
  detailTimeKey = JSON.stringify(story.timeline ?? null);
  const events = (detailHistory?.id === id && detailHistory.events) || (story.events ?? []);
  const view = { events, spans: spansOf(story.timeline, events), times: stageTimes(story) };
  const pick = chosen => {
    openDetail(id, false, chosen);
    $('detail-body').querySelector('.stage[aria-current]')?.focus();
  };
  const row = (label, value) => value ? el('div', { class: 'row' }, el('dt', {}, label), el('dd', {}, value)) : null;
  liveMessage = null;
  observedRows = null;
  const pane = detailStage ? stagePane(story, detailStage, view) : wholeStory(story, view);
  $('detail-body').replaceChildren(...[
    el('small', {}, story.id + ' · ' + (phaseLabel(story))),
    el('h2', {}, story.title),
    el('p', {}, story.brief),
    story.workerHealth && el('p', { class: 'failure', role: 'status' }, story.workerHealth),
    mergedChecksSection(story),
    story.timeline && el('section', { class: 'time-section' }, ...timeParts(story)),
    el('div', { class: 'stages' }, stageRail(story, view, pick), el('div', { class: 'stage-pane' }, ...pane.flat(Infinity).filter(Boolean))),
    el('details', { class: 'session', open: Boolean(story.blocked || failureOf(story)) }, el('summary', {}, 'Session, repository and pull request'), el('dl', {},
      row('Owner', alias(ownerOf(story)) + ' · ' + (meta.roles[ownerOf(story)]?.job ?? '')),
      row('Worker session', story.worker?.session),
      row('Worker turn', turnOf(story.worker, failureOf(story))),
      row('Failure', failureOf(story)?.tail.length > 0 && failureOf(story).tail.map(line => el('div', {}, line))),
      row('Worker log', failureOf(story)?.log),
      row('Jarvis', jarvisStatus(story)),
      row('Jarvis turn', turnOf(story.jarvis)),
      row('Repository', story.repo), row('Harness', story.harness), row('Model', modelOf(story)), row('Branch', story.branch), row('Worktree', story.worktree),
      row('Required pipelines', requiredRuns(story)),
      row('Pipeline run', story.pipeline && el('a', { href: story.pipeline, target: '_blank', rel: 'noopener' }, story.pipeline)),
      row('Pull request', story.pr && el('a', { href: story.pr, target: '_blank', rel: 'noopener' }, story.pr)),
      row('Review round', story.reviewRounds ? String(story.reviewRounds + 1) : null),
      row('Blocked', story.blocked))),
  ].filter(Boolean));
  showWindow($('detail'), story.id + ' · ' + (phaseLabel(story)), () => openDetail(id));
  if (toEvidence) $('evidence')?.scrollIntoView({ block: 'start' });
  if (detailHistory?.id !== id || detailHistory.revision !== story.revision) loadHistory(story, toEvidence);
}

function toast(message, error = false) {
  const node = $('toast');
  node.textContent = message;
  node.className = 'toast show' + (error ? ' error' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.className = 'toast'; }, 3000);
}

const signatures = {};
const changed = (name, value) => {
  const next = JSON.stringify(value);
  if (signatures[name] === next) return false;
  signatures[name] = next;
  return true;
};
const seenCards = new Set();

function render() {
  renderStats();
  const busyKey = stories.map(story => [story.id, isBusy(story)]);
  if (changed('crew', [stories, busyKey, filterRole])) renderCrew();
  if (filterRepo && !repos().includes(filterRepo)) filterRepo = '';
  if (changed('toolbar', [view, filterRole, filterRepo, repos(), stories.length, visible().length])) renderToolbar();
  const decisionKey = [filterRole === 'approver', stories.map(story => [story.id, story.repo, story.branch, captureCount(story), story.phase, openQuestions(story).map(question => question.id), story.plan, story.planSeq, story.draftPlan?.text, waitingOnYou(story), story.phase === 'comparison-choice' && !jarvisHold(story), story.phase === 'comparison' && hasSidedCapture(story), unseenFailures(story)])];
  if (changed('decisions', decisionKey)) renderDecisions();
  if (changed('board', [stories, busyKey, stories.map(stalled), view, filterRole, filterRepo, [...clearing]])) renderBoard();
  if (changed('feed', [lastFrameAt > 0, stories.map(story => story.events?.[0]?.seq), filterRole, filterRepo, feedKeyword, feedStory])) renderFeed();
}

function tick() {
  $('clock').textContent = new Date().toLocaleTimeString();
  for (const node of document.querySelectorAll('time[data-at]')) node.textContent = ago(node.dataset.at);
  for (const node of document.querySelectorAll('time[data-since]')) node.textContent = elapsed(node.dataset.since, node.dataset.until);
  for (const group of document.querySelectorAll('.time-bar[data-live]')) refreshBar(group);
  while (eventTimes.length && Date.now() - eventTimes[0] > 60000) eventTimes.shift();
  $('feed-rate').textContent = eventTimes.length ? eventTimes.length + ' events/min' : '';
  const stale = Date.now() - lastFrameAt > 5000;
  $('live').classList.toggle('down', stale);
  refreshMessage();
  $('live-label').textContent = !lastFrameAt ? 'WAIT' : stale ? 'LOST' : 'LIVE';
  render();
}

function showProfileProblem() {
  const banner = $('profile-problem');
  banner.textContent = meta.profileProblem ?? '';
  banner.hidden = !meta.profileProblem;
  const notice = $('code-notice');
  notice.textContent = meta.codeNotice ?? '';
  notice.hidden = !meta.codeNotice;
}

let metaReadAt = 0;

async function refreshMeta() {
  metaReadAt = Date.now();
  try {
    const next = await (await fetch('/api/meta')).json();
    if (!next.columns) return;
    meta = next;
    columns = next.columns;
    showProfileProblem();
  } catch {}
}

function connect() {
  const source = new EventSource('/events');
  source.addEventListener('stories', message => {
    const frame = JSON.parse(message.data);
    stories = frame.stories;
    if (!lastFrameAt && !localStorage.getItem('aisdlc-view') && stories.some(needsYou)) filterRole = 'approver';
    lastFrameAt = Date.now();
    render();
    syncDetail();
    refreshDetailTime();
    refreshMeta();
  });
  source.addEventListener('beat', () => {
    lastFrameAt = Date.now();
    if (Date.now() - metaReadAt >= 30000) refreshMeta();
  });
}

meta = await (await fetch('/api/meta')).json();
columns = meta.columns;
showProfileProblem();
if (!['lanes', 'agents', 'track', 'archive'].includes(view)) view = 'lanes';
for (const button of document.querySelectorAll('.views button')) button.addEventListener('click', () => setView(button.dataset.view));
$('stat-waiting-button').addEventListener('click', () => setFilter('approver'));
$('stat-shipped-button').addEventListener('click', () => { filterRole = null; setView('archive'); });
$('repo-filter').addEventListener('change', event => { filterRepo = event.target.value; render(); });
$('notify').hidden = globalThis.Notification?.permission !== 'default';
$('notify').addEventListener('click', async () => {
  await Notification.requestPermission();
  $('notify').hidden = true;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && filterRole && !$('detail').open) setFilter(filterRole);
});
connect();
tick();
setInterval(tick, 1000);
