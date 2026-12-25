// The engine from src/regexengine, in JavaScript, so the page runs the real thing.
// tests/web/rex.test.mjs holds it to the Python one: same programs, same answers, same step counts.

export class RegexError extends Error {
  constructor(message, position = 0) { super(message); this.position = position; }
}

// ---- syntax: pattern text to a tree. Every node knows which characters of the pattern it came from.
const ESCAPES = { d: [['0', '9']], w: [['a', 'z'], ['A', 'Z'], ['0', '9'], ['_', '_']], s: [...' \t\n\r\f\v'].map((c) => [c, c]) };
const CONTROL = { n: '\n', t: '\t', r: '\r', f: '\f', v: '\v', 0: '\0' };
const inside = (ranges, c) => ranges.some(([lo, hi]) => lo <= c && c <= hi);

export function parse(source) {
  const src = [...source];
  let at = 0, groups = 0, ids = 0;
  const peek = () => src[at] ?? '';
  const fail = (message, where = at) => { throw new RegexError(message, where); };
  const node = (type, from, more) => ({ type, id: ids++, from, to: at, ...more });

  function alternation() {
    const from = at, options = [concatenation()];
    while (peek() === '|') { at++; options.push(concatenation()); }
    return options.length === 1 ? options[0] : node('alt', from, { options });
  }
  function concatenation() {
    const from = at, parts = [];
    while (at < src.length && !'|)'.includes(peek())) parts.push(repetition());
    if (!parts.length) return node('empty', from);
    return parts.length === 1 ? parts[0] : node('concat', from, { parts });
  }
  function repetition() {
    const from = at;
    let body = atom();
    while (at < src.length && '*+?{'.includes(peek())) {
      const start = at;
      let min, max;
      if (peek() === '{') {
        const bounds = counted();
        if (!bounds) break;                       // a lone { is a literal brace
        [min, max] = bounds;
      } else [min, max] = { '*': [0, null], '+': [1, null], '?': [0, 1] }[src[at++]];
      if (body.type === 'repeat' && body.min === 0) fail('nothing to repeat', start);
      let greedy = true;
      if (peek() === '?') { at++; greedy = false; }
      body = node('repeat', from, { body, min, max, greedy });
    }
    return body;
  }
  function counted() {
    const start = at++;
    const number = () => { let d = ''; while (/^[0-9]$/.test(peek())) d += src[at++]; return d; };
    const low = number();
    if (!low) { at = start; return null; }
    let max = +low;
    if (peek() === ',') { at++; const high = number(); max = high ? +high : null; }
    if (peek() !== '}') { at = start; return null; }
    at++;
    if (max !== null && max < +low) fail(`{${+low},${max}} counts backwards`, start);
    return [+low, max];
  }
  function atom() {
    const from = at;
    if (at >= src.length) fail('pattern ends where an expression was expected');
    const c = src[at];
    if (c === '(') {
      at++;
      let index = null;
      if (src[at] === '?' && src[at + 1] === ':') at += 2; else index = ++groups;
      const body = alternation();
      if (peek() !== ')') fail("expected ')'");
      at++;
      return node('group', from, { body, index });
    }
    if (c === '[') return charClass();
    if (c === '\\') return escape();
    if (c === '^' || c === '$') { at++; return node('anchor', from, { char: c }); }
    if (c === '.') { at++; return node('any', from); }
    if ('*+?'.includes(c)) fail('nothing to repeat');
    at++;
    return node('char', from, { char: c });
  }
  function escape() {
    const from = at++;
    if (at >= src.length) fail('pattern ends with a backslash', from);
    const c = src[at++], kind = ESCAPES[c.toLowerCase()];
    if (kind) return node('class', from, { ranges: kind, negated: c !== c.toLowerCase() });
    return node('char', from, { char: CONTROL[c] ?? c });
  }
  function charClass() {
    const from = at++, ranges = [];
    let negated = false, first = true;
    if (peek() === '^') { at++; negated = true; }
    const one = () => {
      const c = src[at++];
      if (c !== '\\') return c;
      if (at >= src.length) fail('character class ends with a backslash');
      const e = src[at++];
      return CONTROL[e] ?? e;
    };
    for (;;) {
      if (at >= src.length) fail('unterminated character class', from);
      if (peek() === ']' && !first) { at++; break; }
      first = false;
      const low = one();
      if (peek() === '-' && at + 1 < src.length && src[at + 1] !== ']') {
        at++;
        const high = one();
        if (high < low) fail(`[${low}-${high}] counts backwards`, from);
        ranges.push([low, high]);
      } else ranges.push([low, low]);
    }
    return node('class', from, { ranges, negated });
  }

  const tree = alternation();
  if (at < src.length) fail(`unexpected '${peek()}'`);
  return { tree, groups, source };
}

export const accepts = (n, c) => c !== undefined && (n.type === 'char' ? c === n.char : n.type === 'any' ? c !== '\n' : inside(n.ranges, c) !== n.negated);
const holds = (kind, position, length) => (kind === '^' && position === 0) || (kind === '$' && position === length);

// ---- program: Thompson's construction. Each instruction keeps the tree node it came from.
export function compile({ tree }) {
  const program = [], emit = (op, more) => program.push({ op, ...more }) - 1;
  const star = (n) => {
    const split = emit('split', { node: n }), body = program.length;
    walk(n.body);
    emit('jump', { x: split, node: n });
    [program[split].x, program[split].y] = n.greedy ? [body, program.length] : [program.length, body];
  };
  function walk(n) {
    if (n.type === 'char' || n.type === 'any' || n.type === 'class') emit('read', { node: n });
    else if (n.type === 'anchor') emit('assert', { node: n });
    else if (n.type === 'group') {
      if (n.index === null) return walk(n.body);
      emit('save', { slot: 2 * n.index, node: n }); walk(n.body); emit('save', { slot: 2 * n.index + 1, node: n });
    } else if (n.type === 'concat') n.parts.forEach(walk);
    else if (n.type === 'alt') {
      const jumps = [];
      n.options.slice(0, -1).forEach((option) => {
        const split = emit('split', { node: n });
        program[split].x = program.length; walk(option); jumps.push(emit('jump', { node: n })); program[split].y = program.length;
      });
      walk(n.options.at(-1));
      for (const j of jumps) program[j].x = program.length;
    } else if (n.type === 'repeat') {
      for (let i = 0; i < n.min; i++) walk(n.body);
      if (n.max === null) return star(n);
      if (n.max > 1000) throw new RegexError(`repetition count ${n.max} is above the limit of 1000`, n.from);
      const splits = [];
      for (let i = n.min; i < n.max; i++) { const s = emit('split', { node: n }); program[s].x = program.length; splits.push(s); walk(n.body); }
      for (const s of splits) program[s].y = program.length;
    }
  }
  walk(tree);
  emit('match');
  return program;
}

const show = (c) => ({ ' ': "' '", '\n': '\\n', '\t': '\\t', '\r': '\\r', '\f': '\\f', '\v': '\\v', '\0': '\\0' }[c] ?? c);
export function listing(program) {
  return program.map((i) => i.op === 'read' ? (i.node.type === 'char' ? `char ${show(i.node.char)}` : i.node.type === 'any' ? 'any' : `class ${i.node.negated ? '^' : ''}[${i.node.ranges.map(([a, b]) => (a === b ? show(a) : `${show(a)}-${show(b)}`)).join('')}]`)
    : i.op === 'split' ? `split ${i.x}, ${i.y}` : i.op === 'jump' ? `jump ${i.x}` : i.op === 'save' ? `save ${i.slot}` : i.op === 'assert' ? `assert ${i.node.char}` : i.op);
}

// ---- one train: the backtracking engine, with the same count of steps as backtrack.py.
// `watch` hears about every gate it tries: (gate, position, passed, the gates and loops behind it, steps so far).
export class StepLimit extends Error { constructor(steps) { super('step limit'); this.steps = steps; } }
export function backtrack(parsed, text, { limit = Infinity, watch = null } = {}) {
  const chars = [...text], size = chars.length;
  let steps = 0;
  const trail = [];
  const tick = () => { if (++steps > limit) throw new StepLimit(steps); };
  const gate = (n, at, passed) => watch?.(n, at, passed, trail, steps);

  function go(n, at, groups, then) {
    tick();
    switch (n.type) {
      case 'empty': return then(at, groups);
      case 'char': case 'any': case 'class': case 'anchor': {
        const reads = n.type !== 'anchor', passed = reads ? accepts(n, chars[at]) : holds(n.char, at, size);
        gate(n, at, passed);
        if (!passed) return null;
        trail.push({ gate: n });
        const end = then(at + (reads ? 1 : 0), groups);
        if (end === null) trail.pop();
        return end;
      }
      case 'group': return go(n.body, at, groups, (end, inner) => { if (n.index !== null) inner[n.index] = [at, end]; return then(end, inner); });
      case 'concat': return sequence(n.parts, 0, at, groups, then);
      case 'alt':
        for (const option of n.options) { const end = go(option, at, groups, then); if (end !== null) return end; }
        return null;
      default: return repeat(n, at, groups, then, 0);
    }
  }
  function sequence(parts, i, at, groups, then) {
    return i === parts.length ? then(at, groups) : go(parts[i], at, groups, (next, inner) => sequence(parts, i + 1, next, inner, then));
  }
  function repeat(n, at, groups, then, done) {
    tick();
    if (n.max !== null && done >= n.max) return then(at, groups);
    const again = () => {
      if (done) trail.push({ loop: n });
      const end = go(n.body, at, groups, (next, inner) => (next === at && done >= n.min ? null : repeat(n, next, inner, then, done + 1)));
      if (end === null && done) trail.pop();
      return end;
    };
    if (done < n.min) return again();
    if (n.greedy) { const end = again(); return end !== null ? end : then(at, groups); }
    const end = then(at, groups);
    return end !== null ? end : again();
  }

  try {
    for (let start = 0; start <= size; start++) {
      const groups = {};
      watch?.(null, start, true, trail, steps);
      const end = go(parsed.tree, start, groups, (at) => at);
      if (end !== null) return { match: { start, end, groups }, steps, gaveUp: false, trail };
    }
    return { match: null, steps, gaveUp: false, trail };
  } catch (error) {
    if (error instanceof StepLimit || error instanceof RangeError) return { match: null, steps, gaveUp: true, trail };
    throw error;
  }
}

// ---- a train on every branch: Thompson's simulation, with the same count of steps as thompson.py.
// `stages` holds, for every character, the gates that have a train waiting.
export function thompson(program, text) {
  const chars = [...text], stages = [], marks = [];     // marks: the step count when each stage was reached
  let steps = 0, peak = 0;
  const add = (live, i, at) => {
    if (live.has(i)) return;
    live.add(i); steps++;
    const op = program[i];
    if (op.op === 'jump') add(live, op.x, at);
    else if (op.op === 'split') { add(live, op.x, at); add(live, op.y, at); }
    else if (op.op === 'save' || (op.op === 'assert' && holds(op.node.char, at, chars.length))) add(live, i + 1, at);
  };
  const waiting = (live) => [...live].filter((i) => program[i].op === 'read' || program[i].op === 'match');
  let live = new Set();
  add(live, 0, 0);
  stages.push(waiting(live)); marks.push(steps);
  for (let at = 0; at < chars.length; at++) {
    peak = Math.max(peak, live.size);
    const next = new Set();
    for (const i of [...live].sort((a, b) => a - b)) {
      steps++;
      if (program[i].op === 'match') return { matched: true, steps, peak, stages, marks, end: at };
      if (program[i].op === 'read' && accepts(program[i].node, chars[at])) add(next, i + 1, at + 1);
    }
    add(next, 0, at + 1);
    live = next;
    stages.push(waiting(live)); marks.push(steps);
  }
  return { matched: [...live].some((i) => program[i].op === 'match'), steps, peak, stages, marks, end: chars.length };
}

// ---- attack: the input that makes the one train struggle. The method is explained in attack.py.
const SEARCH = -1;
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function letters(program) {
  const edges = new Set([...'!a0 '].map((c) => c.codePointAt(0)));
  for (const { op, node } of program) if (op === 'read') {
    const ranges = node.type === 'char' ? [[node.char, node.char]] : node.type === 'class' ? node.ranges : [];
    for (const [lo, hi] of ranges) { const a = lo.codePointAt(0), b = hi.codePointAt(0); [a, b, Math.max(0, a - 1), b + 1].forEach((e) => edges.add(e)); }
  }
  const rank = (c) => (/[\p{L}\p{N}]/u.test(c) ? 0 : /[\p{C}\p{Z}]/u.test(c) && c !== ' ' ? 2 : 1);
  const order = [...edges].filter((e) => e !== 10).map((e) => String.fromCodePoint(e)).sort((a, b) => rank(a) - rank(b) || byCode(a, b));
  const kinds = new Map(), reading = program.filter((i) => i.op === 'read');
  for (const c of order) { const key = reading.map((i) => +accepts(i.node, c)).join(''); if (!kinds.has(key)) kinds.set(key, c); }
  return [...kinds.values()];
}

function automaton(program) {
  const follow = (address, first = false) => {
    const found = new Map();
    (function walk(at, route) {
      if (route.filter((x) => x === at).length > 1 || (found.get(at) ?? 0) > 1) return;
      const i = program[at]; route = [...route, at];
      if (i.op === 'jump') walk(i.x, route);
      else if (i.op === 'split') { walk(i.x, route); walk(i.y, route); }
      else if (i.op === 'save' || (i.op === 'assert' && i.node.char === '^' && first)) walk(at + 1, route);
      else if (i.op === 'read') found.set(at, Math.min(2, (found.get(at) ?? 0) + 1));
    })(address, []);
    return found;
  };
  const reading = program.flatMap((i, n) => (i.op === 'read' ? [n] : [])), alphabet = letters(program);
  const after = new Map(reading.map((i) => [i, follow(i + 1)])), reads = new Map(reading.map((i) => [i, alphabet.filter((c) => accepts(program[i].node, c))]));
  reads.set(SEARCH, alphabet); after.set(SEARCH, new Map([[SEARCH, 1], ...follow(0)]));
  return { reading, alphabet, after, reads, start: follow(0, true) };
}

function shortest(first, isGoal, next) {
  const queue = [first], seen = new Set([first[0].join()]);
  for (let head = 0; head < queue.length; head++) {
    const [state, word] = queue[head];
    for (const [to, c] of next(state)) {
      if (isGoal(to)) return word + c;
      const key = to.join();
      if (!seen.has(key)) { seen.add(key); queue.push([to, word + c]); }
    }
  }
  return null;
}
const doubled = (a, home) => shortest([[home, home, 0], ''], (s) => s[0] === home && s[1] === home && s[2], function* ([p, q, split]) {
  for (const c of a.reads.get(p)) if (a.reads.get(q).includes(c)) for (const [x, ways] of a.after.get(p)) for (const y of a.after.get(q).keys())
    yield [[Math.min(x, y), Math.max(x, y), +(split || x !== y || (p === q && x === y && ways > 1))], c];
});
const leaking = (a, one, two) => shortest([[one, one, two], ''], (s) => s[0] === one && s[1] === two && s[2] === two, function* ([p, q, r]) {
  for (const c of a.reads.get(p)) if (a.reads.get(q).includes(c) && a.reads.get(r).includes(c))
    for (const x of a.after.get(p).keys()) for (const y of a.after.get(q).keys()) for (const z of a.after.get(r).keys()) yield [[x, y, z], c];
});
function wayTo(a, home) {
  const queue = [...a.start.keys()].map((i) => [i, '']), seen = new Set(a.start.keys());
  for (let head = 0; head < queue.length; head++) {
    const [at, word] = queue[head];
    if (at === home) return word;
    for (const c of a.reads.get(at)) for (const x of a.after.get(at).keys()) if (!seen.has(x)) { seen.add(x); queue.push([x, word + c]); }
  }
  return null;
}
export const root = (word) => { for (let n = 1; ; n++) if (word.slice(0, n).repeat(Math.floor(word.length / n)) === word) return word.slice(0, n); };

export function findAttack(parsed, { budget = 200_000 } = {}) {
  const program = compile(parsed), a = automaton(program);
  if (a.reading.length > 90) return null;
  const byLength = (list) => list.map((x, i) => [x, i]).sort((p, q) => p[0][0].length - q[0][0].length || p[1] - q[1]).map(([x]) => x);
  function* candidates() {
    for (const [word, home] of byLength(a.reading.flatMap((home) => { const w = doubled(a, home); return w ? [[w, home]] : []; }))) yield ['exponential', home, word];
    if (a.reading.length > 34) return;
    const pairs = [];
    for (const p of a.reading) for (const q of a.reading) if (p !== q) { const w = leaking(a, p, q); if (w) pairs.push([w, p]); }
    const restarts = a.reading.flatMap((q) => { const w = leaking(a, SEARCH, q); return w ? [[w, SEARCH]] : []; }).sort((p, q) => byCode(p[0], q[0]));
    for (const [word, home] of [...byLength(pairs).slice(0, 12), ...restarts.slice(0, 6)]) yield ['polynomial', home, word];
  }
  for (const [kind, home, word] of candidates()) {
    const prefix = home === SEARCH ? '' : wayTo(a, home);
    if (prefix === null) continue;
    for (const pump of new Set([root(word), word])) {
      const suffix = ['', ...a.alphabet, ...a.alphabet.flatMap((x) => a.alphabet.map((y) => x + y))]
        .find((s) => ![1, 2, 5, 9].some((k) => thompson(program, prefix + pump.repeat(k) + s).matched));
      if (suffix === undefined) continue;
      const lengths = [], steps = [];
      for (let k = 2; k < 200; k = kind === 'exponential' ? k + 1 : Math.floor((k * 3) / 2) + 1) {
        const text = prefix + pump.repeat(k) + suffix, run = backtrack(parsed, text, { limit: budget });
        if (run.gaveUp) break;
        lengths.push([...text].length); steps.push(run.steps);
      }
      if (steps.length < 3) continue;
      const by = steps.at(-1) / steps.at(-2);
      const growth = by ** (1 / (lengths.at(-1) - lengths.at(-2))), degree = Math.log(by) / Math.log(lengths.at(-1) / lengths.at(-2));
      if (kind === 'exponential' ? growth > 1.15 : degree > 1.6) return { kind, prefix, pump, suffix, lengths, steps, growth, degree };
    }
  }
  return null;
}
