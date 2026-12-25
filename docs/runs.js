// Turns what the engines did into something to watch: tries in order for the one train, stages for the many.
import { accepts, backtrack, thompson } from './rex.js';

/** The backtracking engine's tries, in order, up to `keep` of them, with where each one starts on the track. */
export function tries(parsed, track, text, { limit, keep = 1500 } = {}) {
  const events = [], gateOf = new Map(track.gates.map((g) => [g.node, g]));
  let seen = 0, reversals = 0, depthBefore = 0, stuck = false;
  const place = (trail) => {
    const loops = []; let i = trail.length;
    while (i && trail[i - 1].loop) loops.unshift(trail[--i].loop);
    return { from: i ? gateOf.get(trail[i - 1].gate).to : track.shed, loops, depth: trail.reduce((n, t) => n + (t.gate ? 1 : 0), 0) };
  };
  const run = backtrack(parsed, text, { limit, watch(gate, at, passed, trail, steps) {
    if (!gate) { if (events.length < keep) events.push({ start: at, steps }); depthBefore = 0; stuck = false; return; }
    const here = place(trail);
    if (stuck || here.depth < depthBefore) reversals++;
    depthBefore = here.depth + (passed ? 1 : 0); stuck = !passed; seen++;
    if (events.length < keep) events.push({ gate, at, passed, steps, ...here });
  } });
  events.back = reversals;
  const end = run.match && { ...place(run.trail), end: run.match.end, start: run.match.start };
  return { events, end, steps: run.steps, gaveUp: run.gaveUp, matched: !!run.match, reversals, more: seen + 0 > events.filter((e) => e.gate).length ? seen - events.filter((e) => e.gate).length : 0 };
}

/** Thompson's run as stages: for each character, which gates opened, which stayed shut, and where every train goes next. */
export function stages(program, text) {
  const run = thompson(program, text), chars = [...text], list = [];
  const ahead = (i, first, at) => {                      // gates reachable from an instruction without reading
    const out = new Set(), seen = new Set();
    (function walk(p) {
      if (seen.has(p)) return; seen.add(p); const op = program[p];
      if (op.op === 'jump') walk(op.x); else if (op.op === 'split') { walk(op.x); walk(op.y); }
      else if (op.op === 'save') walk(p + 1);
      else if (op.op === 'assert') { if ((op.node.char === '^' && at === 0) || (op.node.char === '$' && at === chars.length)) walk(p + 1); }
      else out.add(op.op === 'match' ? null : op.node);
    })(i);
    return [...out];
  };
  const nodes = (live) => [...new Set(live.filter((i) => program[i].op === 'read').map((i) => program[i].node))];
  const go = (gate, i, at) => ahead(i, at === 0, at).map((to) => ({ gate, to, end: to === null }));
  const unique = (moves) => { const seen = new Set(); return moves.filter((m) => { const k = `${m.gate?.id}:${m.to?.id}`; if (seen.has(k)) return false; seen.add(k); return true; }); };
  list.push({ moves: unique(go(null, 0, 0)), at: 0, trains: nodes(run.stages[0]).length, done: run.stages[0].some((i) => program[i].op === 'match') });
  for (let at = 0; at < run.stages.length - 1 && !list.at(-1).done; at++) {
    const live = run.stages[at].filter((i) => program[i].op === 'read'), pass = live.filter((i) => accepts(program[i].node, chars[at]));
    const open = [...new Set(pass.map((i) => program[i].node))], shut = nodes(live).filter((n) => !open.includes(n));
    const moves = unique([...pass.flatMap((i) => go(program[i].node, i + 1, at + 1)), ...go(null, 0, at + 1)]);
    list.push({ moves, open, shut, at: at + 1, trains: nodes(run.stages[at + 1]).length, done: moves.some((m) => m.end) });
  }
  list.forEach((s, i) => { s.steps = run.marks[i]; });
  list.at(-1).steps = run.steps;
  return { list, steps: run.steps, matched: run.matched, peak: Math.max(...list.map((s) => s.trains)) };
}
