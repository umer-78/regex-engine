// What each piece of a pattern asks for, in words.
import { label } from './track.js';

const KNOWN = { '\\d': 'a digit', '\\D': 'anything but a digit', '\\w': 'a letter, a digit or _', '\\W': 'anything but a letter, a digit or _', '\\s': 'a space, tab or line break', '\\S': 'anything but a space, tab or line break' };
const quote = (c) => ({ ' ': 'a space', '\n': 'a line break', '\t': 'a tab', '.': 'a full stop', ',': 'a comma' }[c] ?? `"${c}"`);
const list = (items, word) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`);

function one(n) {
  if (n.type === 'char') return quote(n.char);
  if (n.type === 'any') return 'any character';
  const known = KNOWN[label(n)];
  if (known) return known;
  const items = n.ranges.map(([a, b]) => (a === b ? quote(a) : `${a} to ${b}`));
  return n.negated ? `anything but ${list(items, 'or')}` : list(items, 'or');
}
const times = (n) => {
  const few = n.greedy ? '' : ', as few as will do';
  if (n.max === null) return (n.min === 0 ? 'any number of times, even none' : n.min === 1 ? 'one or more times' : `${n.min} or more times`) + few;
  if (n.min === 0 && n.max === 1) return `or nothing${few}`;
  return (n.min === n.max ? `exactly ${n.min} times` : `${n.min} to ${n.max} times`) + few;
};

/** One row for each piece: { from, to, depth, text }. `from` and `to` are places in the pattern. */
export function explain({ tree }) {
  const rows = [];
  (function walk(n, depth, more = '') {
    const row = (text) => rows.push({ from: n.from, to: n.to, depth, text: text + (more && `, ${more}`) });
    if (n.type === 'concat') {
      // plain letters in a row read better as one word
      for (let i = 0; i < n.parts.length; i++) {
        let j = i;
        while (n.parts[j]?.type === 'char' && /[\p{L}\p{N}]/u.test(n.parts[j].char)) j++;
        if (j - i > 1) { rows.push({ from: n.parts[i].from, to: n.parts[j - 1].to, depth, text: `"${n.parts.slice(i, j).map((p) => p.char).join('')}"` }); i = j - 1; } else walk(n.parts[i], depth);
      }
    } else if (n.type === 'repeat') {
      let body = n.body;
      if (body.type === 'group' || body.type === 'repeat') { rows.push({ from: n.from, to: n.to, depth, text: `The next part, ${times(n)}` }); walk(body, depth + 1); } else walk({ ...body, from: n.from, to: n.to }, depth, times(n));
    } else if (n.type === 'group') {
      if (n.index !== null) row(`Remember this as part ${n.index}`);
      walk(n.body, n.index === null ? depth : depth + 1);
    } else if (n.type === 'alt') {
      row('One of these, tried in order');
      n.options.forEach((o) => walk(o, depth + 1));
    } else if (n.type === 'anchor') row(n.char === '^' ? 'The start of the text' : 'The end of the text');
    else if (n.type === 'empty') row('Nothing at all');
    else { const t = one(n); row(t[0].toUpperCase() + t.slice(1)); }
  })(tree, 0);
  return rows;
}
