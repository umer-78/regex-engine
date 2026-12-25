// The page's engine against the Python one, by way of engine.json. Run with: node --test "tests/web/*.test.mjs"
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RegexError, backtrack, compile, findAttack, listing, parse, thompson } from '../../docs/rex.js';

const rows = JSON.parse(readFileSync(new URL('./engine.json', import.meta.url)));

test('both engines give the Python answers with the Python step counts', () => {
  let runs = 0;
  for (const { pattern, program, runs: list } of rows) {
    const parsed = parse(pattern), code = compile(parsed);
    assert.equal(code.length, program, pattern);
    for (const { text, match, steps, nfa } of list) {
      const slow = backtrack(parsed, text), fast = thompson(code, text), where = `${pattern} on ${JSON.stringify(text)}`;
      assert.deepEqual(slow.match && [slow.match.start, slow.match.end], match, where);
      assert.equal(slow.steps, steps, where);
      assert.equal(fast.matched, match !== null, where);
      // a run that matches stops at the first match it meets, and a Python set has no order to compare with
      if (!match) assert.equal(fast.steps, nfa, where);
      runs++;
    }
  }
  assert.ok(runs > 400);
});

test('finds the same attacks', () => {
  for (const { pattern, attack } of rows) {
    const found = findAttack(parse(pattern), { budget: 20_000 });
    assert.deepEqual(found && { kind: found.kind, prefix: found.prefix, pump: found.pump, suffix: found.suffix, steps: found.steps }, attack, pattern);
  }
});

test('says where a pattern is broken', () => {
  for (const [pattern, position] of [['(a', 2], ['a**', 2], ['a)', 1], ['[a', 0], ['a\\', 1], ['a{3,1}', 1]])
    assert.throws(() => parse(pattern), (e) => e instanceof RegexError && e.position === position, pattern);
});

test('watching a run sees every gate, and does not change the count', () => {
  const parsed = parse('(a+)+b'), seen = [];
  const run = backtrack(parsed, 'aaaa', { watch: (gate, at, passed) => gate && seen.push([gate.char, at, passed]) });
  assert.equal(run.steps, backtrack(parsed, 'aaaa').steps);
  assert.deepEqual(seen.slice(0, 5), [['a', 0, true], ['a', 1, true], ['a', 2, true], ['a', 3, true], ['a', 4, false]]);
  assert.ok(seen.filter(([c, , ok]) => c === 'b' && !ok).length >= 15);     // 1 + 2 + 4 + 8 dead ends
});

test('stops at its limit instead of hanging the page', () => {
  const run = backtrack(parse('(a+)+b'), 'a'.repeat(40), { limit: 5000 });
  assert.ok(run.gaveUp && run.steps === 5001);
});

test('lists a program the way the command line does', () => {
  assert.deepEqual(listing(compile(parse('a(b|c)*d'))), ["char a", "split 2, 9", "save 2", "split 4, 6", "char b", "jump 7", "char c", "save 3", "jump 1", "char d", "match"]);
});
