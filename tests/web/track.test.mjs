// The page's own parts: laying track, driving along it, and saying a pattern in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { backtrack, compile, parse } from '../../docs/rex.js';
import { along, label, lay, rail, route } from '../../docs/track.js';
import { stages, tries } from '../../docs/runs.js';
import { explain } from '../../docs/words.js';

const PATTERNS = ['a', '(a+)+b', '^(\\w+\\s?)*$', 'a(b|c)*d', '(foo|bar|)baz{2,3}?', '^\\w+@\\w+\\.\\w+$', '((a|b)|c)*(d?e)+', '^\\d{4}-\\d\\d-\\d\\d$', '[^a-c]{0,2}x', ''];
const setup = (p) => { const parsed = parse(p); return { parsed, program: compile(parsed), track: lay(parsed.tree) }; };

test('every piece of track joins up, and stays on the board', () => {
  for (const p of PATTERNS) {
    const { track } = setup(p), { x0, x1, z0, z1 } = track.bounds;
    for (const s of track.segs) {
      const [a, b] = [s.pts[0], s.pts.at(-1)];
      assert.ok(Math.hypot(a[0] - s.from.x, a[1] - s.from.z) < 1e-6 && Math.hypot(b[0] - s.to.x, b[1] - s.to.z) < 1e-6, p);
      for (const [x, z] of s.pts) assert.ok(x > x0 && x < x1 && z > z0 && z < z1, `${p}: ${x},${z}`);
    }
  }
});

test('no two signals share a spot', () => {
  for (const p of PATTERNS) { const g = setup(p).track.gates; g.forEach((a, i) => g.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) > 1.9 || Math.abs(a.z - b.z) > 1.2, p))); }
});

test('there is a way for every try the engine makes, and for the last leg home', () => {
  for (const p of PATTERNS) for (const text of ['', 'aaab', 'all aboard!', 'foobazz', 'me@home.org', '2026-12-25', 'abcde']) {
    const { parsed, track } = setup(p), run = tries(parsed, track, text, { limit: 20_000 });
    for (const e of run.events) if (e.gate) assert.ok(route(track, e.from, track.gates.find((g) => g.node === e.gate).from, e.loops), `${p} on ${text}`);
    if (run.end) assert.ok(route(track, run.end.from, track.station, run.end.loops), `${p} on ${text}: home`);
    assert.equal(run.steps, backtrack(parsed, text, { limit: 20_000 }).steps);
  }
});

test('counts how often the one train backs up', () => {
  const { parsed, track } = setup('ab|ac');
  assert.equal(tries(parsed, track, 'ac').reversals, 1);
  assert.equal(tries(parsed, track, 'ab').reversals, 0);
});

test('the many trains go where the engine goes, and stop at a match', () => {
  for (const p of PATTERNS) {
    const { program, track } = setup(p), run = stages(program, 'me@home.org ab');
    for (const s of run.list) for (const m of s.moves) {
      const from = m.gate ? track.gates.find((g) => g.node === m.gate).to : track.shed, to = m.end ? track.station : track.gates.find((g) => g.node === m.to).from;
      assert.ok(route(track, from, to), p);
    }
    assert.equal(run.list.at(-1).done, run.matched, p);
    assert.equal(run.list.at(-1).steps, run.steps);
  }
});

test('driving along a rail keeps its distance', () => {
  const r = rail([{ pts: [[0, 0], [3, 0]] }, { pts: [[3, 0], [3, 4]] }]);
  assert.equal(r.length, 7);
  assert.deepEqual(along(r, 5), { x: 3, z: 2, a: -Math.PI / 2 });
  assert.equal(along(r, 99).z, 4);
});

test('says a pattern in words', () => {
  const say = (p) => explain(parse(p)).map((r) => `${p.slice(r.from, r.to)}: ${r.text}`);
  assert.deepEqual(say('^colou?r\\d{4}'), ['^: The start of the text', 'colo: "colo"', 'u?: "u", or nothing', 'r: "r"', '\\d{4}: A digit, exactly 4 times']);
  assert.deepEqual(say('(b|[^x-z]*?)'), ['(b|[^x-z]*?): Remember this as part 1', 'b|[^x-z]*?: One of these, tried in order', 'b: "b"', '[^x-z]*?: Anything but x to z, any number of times, even none, as few as will do']);
  assert.equal(label(parse('\\S').tree), '\\S');
});
