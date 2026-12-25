import { RegexError, backtrack, compile, findAttack, listing, parse, thompson } from './rex.js';
import { lay } from './track.js';
import { explain } from './words.js';
import { stages, tries } from './runs.js';
import { createDrawing } from './flat.js';

const $ = (id) => document.getElementById(id), num = (n) => Math.round(n).toLocaleString('en-US');
const READY = [
  ['Words in a row', '^(\\w+\\s?)*$', 'all aboard!'], ['Repeat in a repeat', '(a+)+b', 'aaaaaaa'], ['An address', '^\\w+@\\w+\\.\\w+$', 'me@home.org'],
  ['Two branches', 'a(b|c)*d', 'abccbd'], ['A date', '^\\d{4}-\\d\\d-\\d\\d$', '2026-12-25'], ['Two spellings', 'colou?r', 'my colour'],
];
const LIMIT = 2_000_000;                                  // steps the one train may take before the page calls it off
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let state = { pattern: READY[0][1], text: READY[0][2] }, parsed, program, track, rail, busy = null, attack = null, answers = {};

const code = (s) => { const c = document.createElement('code'); c.textContent = s; return c; };
const visible = (c) => ({ ' ': '␣', '\t': '⇥', '\n': '⏎' }[c] ?? c);

// ---- the text above the track
function tape(at = -1, start = 0, many = false) {
  const chars = [...state.text];
  $('tape').className = many ? 'tape many' : 'tape';
  $('tape').replaceChildren(...chars.map((c, i) => { const el = document.createElement('i'); el.textContent = visible(c); if (at >= 0) el.className = i === at ? 'now' : i >= start && i < at ? 'past' : ''; return el; }));
}

// ---- laying the track again whenever the pattern changes
function broken(error) {
  $('wrong').replaceChildren(`${error.message[0].toUpperCase()}${error.message.slice(1)}, at character ${error.position + 1}.`, code(`${state.pattern}\n${' '.repeat(error.position)}^`));
  $('pattern').setAttribute('aria-invalid', 'true');
}
function relay({ from = null } = {}) {
  for (const id of ['pattern', 'pattern2']) if (id !== from) $(id).value = state.pattern;
  if (from !== 'text') $('text').value = state.text;
  for (const [i, b] of [...$('ready').children].entries()) b.setAttribute('aria-pressed', READY[i][1] === state.pattern);
  halt();
  try { parsed = parse(state.pattern); program = compile(parsed); if (program.length > 260) throw new RegexError('That is more track than fits on this board', 0); } catch (error) { if (!(error instanceof RegexError)) throw error; broken(error); return false; }
  $('wrong').replaceChildren(); $('pattern').removeAttribute('aria-invalid');
  track = lay(parsed.tree); rail.build(track); answers = {};
  $('nOne').textContent = $('nMany').textContent = '0'; $('verdict').textContent = ''; tape();
  const loops = track.segs.filter((s) => s.loop).length;
  $('board').setAttribute('aria-label', `The pattern ${state.pattern} as railway track, with ${track.gates.length} ${track.gates.length === 1 ? 'signal' : 'signals'}${loops ? ` and ${loops} ${loops === 1 ? 'loop' : 'loops'} back` : ''}. What each part means is listed further down.`);
  $('words').replaceChildren(...explain(parsed).map((r) => { const li = document.createElement('li'); li.style.setProperty('--d', r.depth); li.append(code([...state.pattern].slice(r.from, r.to).join('') || '(nothing)'), r.text); return li; }));
  $('program').textContent = listing(program).map((l, i) => `${String(i).padStart(3)}  ${l}`).join('\n');
  history.replaceState(null, '', `#p=${encodeURIComponent(state.pattern)}&t=${encodeURIComponent(state.text)}`);
  return true;
}

// ---- the trains
function halt({ keep = false } = {}) { if (!keep) rail?.stop(); for (const id of ['goOne', 'goMany']) { delete $(id).dataset.on; } $('goOne').textContent = 'Send one train'; $('goMany').textContent = 'Send a train down every branch'; busy = null; }
function verdict() {
  const { one, many } = answers, parts = [];
  if (one) parts.push(one.gaveUp ? `One train was called off after ${num(one.steps)} steps and still had no answer.` : `One train: ${one.matched ? 'a match' : 'no match'} after ${num(one.steps)} steps, backing up ${one.reversals === 1 ? 'once' : `${num(one.reversals)} times`}.`);
  if (many) parts.push(`A train on every branch: ${many.matched ? 'a match' : 'no match'} after ${num(many.steps)} steps, never more than ${many.peak} ${many.peak === 1 ? 'train' : 'trains'}.`);
  if (one && many && one.steps > many.steps * 1.5) parts.push(one.gaveUp ? `That is over ${num(one.steps / many.steps)} times the work so far.` : `The same answer for ${num(one.steps / many.steps)} times the work.`);
  $('verdict').textContent = parts.join(' ');
}
async function send(kind) {
  if (!track || $('wrong').textContent) return;
  const again = busy === kind; halt(); if (again) { tape(); return; }
  busy = kind; const button = $(kind === 'one' ? 'goOne' : 'goMany'), counter = $(kind === 'one' ? 'nOne' : 'nMany'); button.style.minWidth = `${button.offsetWidth}px`; button.dataset.on = ''; button.textContent = 'Stop';
  if (kind === 'one') {
    const run = tries(parsed, track, state.text, { limit: LIMIT }); let start = 0;
    await rail.one(run.events, { matched: run.end, more: run.more, say: (s) => { if (busy !== kind) return; if (s.start !== undefined) start = s.start; if (s.steps) counter.textContent = num(s.steps); if (s.at !== undefined) tape(s.at, start); } });
    if (busy !== kind) return; answers.one = run; if (run.end) tape(run.end.end, run.end.start);
  } else {
    const run = stages(program, state.text);
    await rail.many(run.list, { say: (s) => { if (busy !== kind) return; counter.textContent = num(s.steps); tape(s.at, 0, true); } });
    if (busy !== kind) return; answers.many = run;
  }
  counter.textContent = num(answers[kind].steps); verdict(); halt({ keep: true });
}

// ---- the text that jams it
const spell = (s) => { const u = [['second', 60], ['minute', 60], ['hour', 24], ['day', 365], ['year', Infinity]]; if (s < 1) return s < 0.0005 ? 'under 1 ms' : `${num(s * 1000)} ms`; for (const [name, size] of u) { if (s < size) { const n = s < 10 && name !== 'second' ? Math.round(s * 10) / 10 : Math.round(s); return n > 1e6 ? 'over a million years' : `${n.toLocaleString('en-US')} ${name}${n === 1 ? '' : 's'}`; } s /= size; } return ''; };
const join = (a, k) => a.prefix + a.pump.repeat(k) + a.suffix;
function jam() {
  attack = parsed && !$('wrong').textContent ? findAttack(parsed, { budget: 60_000 }) : null;
  const say = $('jamSay'), rows = $('jamRows'); $('jamTry').hidden = !attack;
  const row = (length, one, many, time, guess) => { const tr = document.createElement('tr'); if (guess) tr.className = 'guess'; const th = document.createElement('th'); th.scope = 'row'; th.textContent = length; tr.append(th, ...[one, many, time].map((t) => { const td = document.createElement('td'); td.textContent = t; return td; })); return tr; };
  const cost = (text) => { const t = performance.now(), run = backtrack(parsed, text, { limit: 3_000_000 }), ms = performance.now() - t; return { ...run, seconds: ms / 1000, many: thompson(program, text).steps }; };
  if (!attack) {
    say.replaceChildren(code(state.pattern), ' does not jam. No text costs it much more than the length of the text suggests.');
    rows.replaceChildren(...[5, 10, 20, 40].map((n) => { const text = [...state.text.repeat(Math.ceil(n / Math.max(1, state.text.length)))].slice(0, n).join('') || 'a'.repeat(n), r = cost(text); return row(n, num(r.steps), num(r.many), spell(r.seconds)); }));
    $('jamCap').textContent = 'Your text repeated to each length, run just now in your browser'; return;
  }
  const fast = attack.kind === 'exponential';
  const pieces = [attack.prefix && ['start with ', code(attack.prefix.replaceAll(' ', '␣')), ', '], ['repeat ', code(attack.pump.replaceAll(' ', '␣'))], attack.suffix && [', end with ', code(attack.suffix.replaceAll(' ', '␣'))]].filter(Boolean).flat();
  if (typeof pieces[0] === 'string') pieces[0] = pieces[0][0].toUpperCase() + pieces[0].slice(1);
  say.replaceChildren(...pieces, fast ? `. Every extra character multiplies the work by ${attack.growth.toFixed(attack.growth > 1.97 ? 0 : 2)}.` : `. Slow, but no jam: the work grows with the length to the power ${attack.degree.toFixed(1)}.`);
  const size = [...join(attack, 1)].length - [...join(attack, 0)].length, base = [...join(attack, 0)].length, out = [];
  let last = null;
  for (const n of fast ? [6, 10, 14, 18] : [10, 40, 120, 300]) { const k = Math.max(1, Math.round((n - base) / size)), text = join(attack, k), r = cost(text); if (r.gaveUp) break; last = { n: [...text].length, ...r }; out.push(row(last.n, num(r.steps), num(r.many), spell(r.seconds))); }
  if (last) for (const n of fast ? [30, 50] : [10_000]) {
    const steps = fast ? last.steps * attack.growth ** (n - last.n) : last.steps * (n / last.n) ** attack.degree;
    out.push(row(num(n), steps > 1e15 ? steps.toExponential(1).replace('e+', ' × 10^') : num(steps), num((last.many * n) / last.n), spell((Math.max(last.seconds, 1e-4) * steps) / last.steps), true));
  }
  rows.replaceChildren(...out); $('jamCap').textContent = `Yellow rows ran just now in your browser. White rows are worked out from them, because nobody has the time.`.replace(', because nobody has the time', fast ? ', because nobody has the time' : '');
}

// ---- wiring
let later; const soon = () => { clearTimeout(later); later = setTimeout(jam, 350); };
function change(next, from) { state = { ...state, ...next }; if (relay({ from })) { if ('pattern' in next) soon(); } }
for (const [name, pattern, text] of READY) { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.addEventListener('click', () => { change({ pattern, text }); }); $('ready').append(b); }
$('pattern').addEventListener('input', (e) => change({ pattern: e.target.value }, 'pattern'));
$('pattern2').addEventListener('input', (e) => change({ pattern: e.target.value }, 'pattern2'));
$('text').addEventListener('input', (e) => change({ text: e.target.value }, 'text'));
$('form').addEventListener('submit', (e) => { e.preventDefault(); send('one'); });
$('goOne').addEventListener('click', () => send('one')); $('goMany').addEventListener('click', () => send('many'));
$('jamTry').addEventListener('click', () => { if (!attack) return; const size = [...attack.pump].length; change({ text: join(attack, Math.max(1, Math.round(9 / size))) }); $('board').scrollIntoView({ block: 'center' }); send('one'); });
const fromLink = () => { const q = new URLSearchParams(location.hash.slice(1)); if (q.has('p')) return { pattern: q.get('p').slice(0, 80), text: (q.get('t') ?? '').slice(0, 40) }; return null; };
addEventListener('hashchange', () => { const l = fromLink(); if (l && (l.pattern !== state.pattern || l.text !== state.text)) change(l); });

async function start() {
  state = { ...state, ...fromLink() };
  rail = createDrawing($('board')); relay(); soon();
  const c = document.createElement('canvas'); let gl = null; try { gl = c.getContext('webgl2'); } catch { /* no 3D here */ }
  if (!gl) return;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  try {
    await document.fonts.load('700 84px "Sometype Mono"').catch(() => {});
    const { createRailway } = await import('./railway.js'); const old = [...$('board').children], next = createRailway($('board'), { calm });
    old.forEach((n) => n.remove()); halt(); rail = next; if (track) rail.build(track);
  } catch (error) { console.info('The drawing stays, 3D could not start:', error.message); }
}
start();
window.rex = { state: () => ({ ...state, busy, answers, attack }) };
