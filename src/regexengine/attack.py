r"""Finding the input that makes a pattern explode.

`safety.analyse` looks at the shape of a pattern and says it *can* go wrong. This
module answers the next question: with what? It returns three strings, a prefix,
a pump and a suffix, so that `prefix + pump * k + suffix` costs a backtracking
engine more for every k, and it runs the engine on them before it says so.

The search is over the automaton, not the text. A pattern is exponential when
some position can be left and reached again on the same word in two different
ways: every repeat of that word doubles the number of routes. It is polynomial
when two different positions can each go round on a word that also leads from the
first to the second. Both are reachability questions on pairs and triples of
positions, so breadth-first search answers them and hands back the shortest word.
An unanchored search counts as a position of its own, one that reads anything and
goes round for ever: that is what makes `\s+$` quadratic although it has one repeat.

A slow route only hurts when the match fails, because success stops at the first
route that works. So the last step looks for a suffix that makes it fail, and a
pattern that cannot be made to fail, such as `(a|a)*`, is not reported.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Iterator
from dataclasses import dataclass
from math import log

from .backtrack import Backtracking, StepLimit
from .program import Instruction, compile_pattern
from .syntax import RegexError
from .thompson import Thompson

MAX_POSITIONS = 90          # beyond this the pair search gets slow; say so instead of hanging
MAX_TRIPLES = 34
SEARCH = -1                 # the search itself, which starts again at every character


@dataclass
class Attack:
    kind: str               # "exponential" or "polynomial"
    prefix: str
    pump: str
    suffix: str
    lengths: list[int]      # input lengths that were measured
    steps: list[int]        # what each one cost the backtracking engine

    def text(self, times: int) -> str:
        return self.prefix + self.pump * times + self.suffix

    @property
    def growth(self) -> float:
        """How much one more character multiplies the work, on the last pair measured."""
        return (self.steps[-1] / self.steps[-2]) ** (1 / (self.lengths[-1] - self.lengths[-2]))

    @property
    def degree(self) -> float:
        """The power of the length that the work grows with, from the last pair measured."""
        return log(self.steps[-1] / self.steps[-2]) / log(self.lengths[-1] / self.lengths[-2])


class Automaton:
    """The program without its bookkeeping: positions that read a character, and
    how many ways lead from one to the next."""

    def __init__(self, pattern: str):
        self.program, _ = compile_pattern(pattern)
        self.reading = [i for i, instruction in enumerate(self.program) if instruction.consumes()]
        self.start = self.follow(0, first=True)
        self.after = {i: self.follow(i + 1) for i in self.reading}
        self.alphabet = letters(self.program)
        self.reads = {i: [c for c in self.alphabet if self.program[i].accepts(c)] for i in self.reading}
        self.reads[SEARCH] = self.alphabet
        self.after[SEARCH] = {SEARCH: 1, **self.follow(0)}

    def follow(self, address: int, first: bool = False) -> dict[int, int]:
        """Reading positions reachable without reading, with the number of routes (2 means several).

        A route may pass the same instruction twice: leaving an inner repeat, going
        round the outer one and entering the inner one again is how `(.*)*` explodes.
        """
        found: dict[int, int] = {}

        def walk(at: int, on_route: tuple[int, ...]) -> None:
            if on_route.count(at) > 1 or found.get(at, 0) > 1:
                return
            instruction, on_route = self.program[at], (*on_route, at)
            if instruction.op == "jump":
                walk(instruction.x, on_route)
            elif instruction.op == "split":
                walk(instruction.x, on_route)
                walk(instruction.y, on_route)
            elif instruction.op == "save" or (instruction.op == "assert" and instruction.char == "^" and first):
                walk(at + 1, on_route)
            elif instruction.consumes():
                found[at] = min(2, found.get(at, 0) + 1)

        walk(address, ())
        return found


def letters(program: list[Instruction]) -> list[str]:
    """One character for every way the pattern can tell characters apart."""
    edges = {ord("!"), ord("a"), ord("0"), ord(" ")}
    for instruction in program:
        ranges = instruction.ranges if instruction.op == "class" else ()
        if instruction.op == "char":
            ranges = ((instruction.char, instruction.char),)
        for low, high in ranges:
            edges |= {ord(low), ord(high), max(0, ord(low) - 1), ord(high) + 1}
    # Readable characters first, so an answer looks like something you would type.
    order = sorted((chr(e) for e in edges if e != 0x0A), key=lambda c: (not c.isalnum(), not c.isprintable(), c))
    kinds: dict[tuple[bool, ...], str] = {}
    for char in order:
        kinds.setdefault(tuple(i.accepts(char) for i in program if i.consumes()), char)
    return list(kinds.values())


def doubled(auto: Automaton, home: int) -> str | None:
    """The shortest word that leads from `home` back to it along two different routes."""
    queue: deque[tuple[tuple[int, int, bool], str]] = deque([((home, home, False), "")])
    seen = {(home, home, False)}
    while queue:
        (a, b, split), word = queue.popleft()
        for char in auto.reads[a]:
            if char not in auto.reads[b]:
                continue
            for x, ways in auto.after[a].items():
                for y in auto.after[b]:
                    state = (min(x, y), max(x, y), split or x != y or (a == b and x == y and ways > 1))
                    if state == (home, home, True):
                        return word + char
                    if state not in seen:
                        seen.add(state)
                        queue.append((state, word + char))
    return None


def leaking(auto: Automaton, first: int, second: int) -> str | None:
    """The shortest word that goes round at `first`, round at `second`, and from one to the other."""
    goal = (first, second, second)
    queue: deque[tuple[tuple[int, int, int], str]] = deque([((first, first, second), "")])
    seen = {(first, first, second)}
    while queue:
        (a, b, c), word = queue.popleft()
        for char in auto.reads[a]:
            if char not in auto.reads[b] or char not in auto.reads[c]:
                continue
            for x in auto.after[a]:
                for y in auto.after[b]:
                    for z in auto.after[c]:
                        if (x, y, z) == goal:
                            return word + char
                        if (x, y, z) not in seen:
                            seen.add((x, y, z))
                            queue.append(((x, y, z), word + char))
    return None


def way_to(auto: Automaton, home: int) -> str | None:
    """The shortest word that brings a match from the start to `home`."""
    queue = deque((at, "") for at in auto.start)
    seen = set(auto.start)
    while queue:
        at, word = queue.popleft()
        if at == home:
            return word
        for char in auto.reads[at]:
            for x in auto.after[at]:
                if x not in seen:
                    seen.add(x)
                    queue.append((x, word + char))
    return None


def failing_suffix(auto: Automaton, pattern: str, prefix: str, pump: str) -> str | None:
    """Something to put after the pumps so that nothing matches anywhere."""
    engine = Thompson(pattern)
    for suffix in ["", *auto.alphabet, *(a + b for a in auto.alphabet for b in auto.alphabet)]:
        if not any(engine.matches(prefix + pump * k + suffix) for k in (1, 2, 5, 9)):
            return suffix
    return None


def root(word: str) -> str:
    """The shortest word that `word` is made of: "aa" is "a" twice."""
    return next(word[:n] for n in range(1, len(word) + 1) if word[:n] * (len(word) // n) == word)


def measure(pattern: str, prefix: str, pump: str, suffix: str, kind: str, budget: int) -> tuple[list[int], list[int]]:
    """Run the backtracking engine on longer and longer inputs until the budget is spent."""
    engine = Backtracking(pattern, limit=budget)
    lengths, steps = [], []
    times = 2
    while times < 200:
        text = prefix + pump * times + suffix
        try:
            engine.search(text)
        except (StepLimit, RecursionError):
            break
        lengths.append(len(text))
        steps.append(engine.steps)
        times = times + 1 if kind == "exponential" else times * 3 // 2 + 1
    return lengths, steps


def candidates(auto: Automaton) -> Iterator[tuple[str, int, str]]:
    """Every (kind, position, word) worth trying, the worst kind first and the shortest word first."""
    words = [(word, home) for home in auto.reading if (word := doubled(auto, home))]
    for word, home in sorted(words, key=lambda pair: len(pair[0])):
        yield "exponential", home, word
    if len(auto.reading) > MAX_TRIPLES:
        return
    inside = [(word, a) for a in auto.reading for b in auto.reading if a != b and (word := leaking(auto, a, b))]
    restarts = [(word, SEARCH) for b in auto.reading if (word := leaking(auto, SEARCH, b))]
    for word, home in sorted(inside, key=lambda pair: len(pair[0]))[:12] + sorted(restarts)[:6]:
        yield "polynomial", home, word


def find_attack(pattern: str, *, budget: int = 200_000) -> Attack | None:
    """The input that makes a backtracking engine struggle on `pattern`, or None.

    Everything returned has been measured. An answer the engine does not confirm
    is thrown away.
    """
    auto = Automaton(pattern)
    if len(auto.reading) > MAX_POSITIONS:
        raise RegexError(f"{len(auto.reading)} positions is too many to search; the limit is {MAX_POSITIONS}")
    for kind, home, word in candidates(auto):
        prefix = "" if home == SEARCH else way_to(auto, home)
        if prefix is None:
            continue
        for pump in dict.fromkeys((root(word), word)):
            suffix = failing_suffix(auto, pattern, prefix, pump)
            if suffix is None:
                continue
            lengths, steps = measure(pattern, prefix, pump, suffix, kind, budget)
            if len(steps) < 3:
                continue
            found = Attack(kind, prefix, pump, suffix, lengths, steps)
            if found.growth > 1.15 if kind == "exponential" else found.degree > 1.6:
                return found
    return None
