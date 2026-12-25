// A pattern's tree laid out as railway track: no drawing here, only points, so it can be tested without a screen.
// x runs along the line, z towards the reader. A train drives left to right, and right to left only on a repeat's return loop.

const smooth = (t) => t * t * (3 - 2 * t);
const line = (x0, z0, x1, z1) => {                       // a straight, or an S-bend when it changes level
  const n = z0 === z1 ? 1 : Math.max(8, Math.ceil(Math.abs(z1 - z0) * 6));
  return Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, z0 + (z1 - z0) * smooth(i / n)]);
};
const turn = (x, z0, z1, rx) => Array.from({ length: 17 }, (_, i) => {   // half a turn from level z0 to z1, bulging by rx
  const a = (Math.PI * i) / 16;
  return [x + rx * Math.sin(a), (z0 + z1) / 2 - ((z1 - z0) / 2) * Math.cos(a)];
});

export const SHORT = { '[0-9]': '\\d', '[^0-9]': '\\D', '[a-zA-Z0-9_]': '\\w', '[^a-zA-Z0-9_]': '\\W' };
export function label(n) {
  if (n.type === 'any') return 'any';
  if (n.type === 'anchor') return n.char === '^' ? 'start' : 'end';
  if (n.type === 'char') return n.char === ' ' ? 'space' : n.char === '\n' ? '\\n' : n.char === '\t' ? '\\t' : n.char;
  if (n.ranges.length === 6 && n.ranges[0][0] === ' ') return n.negated ? '\\S' : '\\s';
  const s = `[${n.negated ? '^' : ''}${n.ranges.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join('')}]`;
  return SHORT[s] ?? s;
}
export const count = (n) => (n.max === null ? (n.min > 1 ? `${n.min} or more` : '') : n.max === 1 ? '' : n.min === n.max ? `${n.min} times` : `${n.min} to ${n.max}`);

export function lay(tree) {
  const segs = [], gates = [], pads = [], signs = [];
  let points = 0;
  const point = (x, z) => ({ id: points++, x, z });
  const seg = (from, to, pts, more = {}) => segs.push({ from, to, pts, ...more });
  const straight = (from, to, more) => seg(from, to, line(from.x, from.z, to.x, to.z), more);

  // measure(n) says how much room a part needs; place(from) lays it starting at a point and returns where it ends
  function measure(n) {
    if (n.type === 'empty') return { w: 1.2, up: 0.5, down: 0.5, place: (a) => { const b = point(a.x + 1.2, a.z); straight(a, b); return b; } };
    if (n.type === 'group') {
      const inner = measure(n.body);
      if (n.index === null) return inner;
      return { w: inner.w + 0.8, up: inner.up + 0.45, down: inner.down + 0.45, place: (a) => {
        const b = point(a.x + 0.4, a.z), pad = { x0: a.x + 0.05, x1: a.x + inner.w + 0.75, z0: a.z - inner.up - 0.3, z1: a.z + inner.down + 0.3, index: n.index };
        pads.push(pad); straight(a, b);
        const c = inner.place(b), d = point(c.x + 0.4, a.z); straight(c, d); return d;
      } };
    }
    if (n.type === 'concat') {
      const parts = n.parts.map(measure);
      return { w: parts.reduce((s, p) => s + p.w, 0), up: Math.max(...parts.map((p) => p.up)), down: Math.max(...parts.map((p) => p.down)), place: (a) => parts.reduce((at, p) => p.place(at), a) };
    }
    if (n.type === 'alt') {
      const options = n.options.map(measure), bend = 1.9, wide = Math.max(...options.map((o) => o.w)), z = [0];
      for (let i = 1; i < options.length; i++) z.push(z[i - 1] + options[i - 1].down + 0.35 + options[i].up);
      const mid = z.at(-1) / 2;
      return { w: wide + 2 * bend, up: options[0].up + mid, down: options.at(-1).down + z.at(-1) - mid, place: (a) => {
        const end = point(a.x + wide + 2 * bend, a.z);
        options.forEach((o, i) => {
          const level = a.z + z[i] - mid, b = point(a.x + bend, level); straight(a, b);
          const from = o.w < wide ? point(b.x + (wide - o.w) / 2, level) : b; if (from !== b) straight(b, from);
          const c = o.place(from), d = c.x < a.x + bend + wide - 1e-6 ? point(a.x + bend + wide, level) : c; if (d !== c) straight(c, d);
          straight(d, end);
        });
        return end;
      } };
    }
    if (n.type === 'repeat') {
      const body = measure(n.body), loop = n.max === null || n.max > 1, skip = n.min === 0 && n.max !== 0;
      const below = body.down + 0.95, above = body.up + 0.75, rx = Math.min(1.5, below / 2), bend = Math.max(loop ? rx + 0.55 : 0, skip ? 1.7 : 0, 0.4);
      return { w: body.w + 2 * bend, up: skip ? above + 0.5 : body.up, down: loop ? below + 0.5 : body.down, place: (a) => {
        const b = point(a.x + bend, a.z); straight(a, b);
        const c = body.place(b), d = point(c.x + bend, a.z); straight(c, d);
        if (loop) {
          const z = a.z + below;
          seg(c, b, [...turn(c.x, a.z, z, rx), ...turn(b.x, z, a.z, -rx)], { loop: n });
          if (count(n)) signs.push({ x: (b.x + c.x) / 2, z, text: count(n) });
        }
        if (skip) { const z = a.z - above; seg(a, d, [...line(a.x, a.z, b.x, z), ...line(b.x, z, c.x, z).slice(1), ...line(c.x, z, d.x, a.z).slice(1)], { skip: n }); }
        return d;
      } };
    }
    const text = label(n), w = Math.max(2.1, 1.35 + text.length * 0.42);
    return { w, up: 1.5, down: 0.6, place: (a) => {
      const b = point(a.x + w, a.z); straight(a, b, { gate: n });
      gates.push({ node: n, from: a, to: b, x: a.x + w / 2, z: a.z, text }); return b;
    } };
  }

  const all = measure(tree), shed = point(0, 0), first = point(1.6, 0);
  straight(shed, first);
  const last = all.place(first), station = point(last.x + 1.6, 0);
  straight(last, station);
  return { segs, gates, pads, signs, shed, station, bounds: { x0: -1.2, x1: station.x + 1.2, z0: -all.up - 0.5, z1: all.down + 0.7 } };
}

/** The way from one point to another without passing a gate. `loops` lists the return loops to take, in order.
    Leave it out to allow any, and to run through start and end signs, which read nothing. */
export function route(track, from, to, loops = null) {
  const goal = loops?.length ?? 0, queue = [{ at: from, used: 0, path: [] }], seen = new Set([`${from.id}:0`]);
  while (queue.length) {
    const { at, used, path } = queue.shift();
    if (at === to && used === goal) return path;
    for (const s of track.segs) {
      if (s.from !== at || (s.gate && (loops || s.gate.type !== 'anchor'))) continue;
      let now = used;
      if (s.loop && loops) { if (loops[used] !== s.loop) continue; now++; }
      const key = `${s.to.id}:${now}`;
      if (seen.has(key)) continue;
      seen.add(key); queue.push({ at: s.to, used: now, path: [...path, s] });
    }
  }
  return null;
}

/** Points and running lengths of several pieces of track end to end, for driving along. */
export function rail(segs) {
  const pts = [];
  for (const s of segs) for (const p of s.pts) { const q = pts.at(-1); if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) pts.push(p); }
  const far = [0];
  for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, far, length: far.at(-1) ?? 0 };
}
/** Where you are after `d` along a rail, and which way it points. */
export function along({ pts, far, length }, d) {
  if (pts.length < 2) return { x: pts[0]?.[0] ?? 0, z: pts[0]?.[1] ?? 0, a: 0 };
  d = Math.min(length, Math.max(0, d));
  let lo = 0, hi = far.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (far[m] <= d) lo = m; else hi = m; }
  const t = (d - far[lo]) / (far[hi] - far[lo] || 1), [ax, az] = pts[lo], [bx, bz] = pts[hi];
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, a: Math.atan2(-(bz - az), bx - ax) };
}
