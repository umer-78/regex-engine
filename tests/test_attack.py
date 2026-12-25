"""The attack finder: that it finds what is there, and that what it says is true."""

import itertools
import json
import random
import re as stdlib
import sys
from pathlib import Path

import pytest

from regexengine import Backtracking, RegexError, StepLimit, Thompson, find_attack
from regexengine.attack import root
from regexengine.cli import main

WEB = Path(__file__).parent / "web"

EXPLODING = [
    ("(a+)+b", 2.0), ("(a|a)*b", 2.0), ("(x+x+)+y", 2.0), ("(.*)*b", 2.0), (r"(\w+\s?)*!", 2.0),
    (r"^(\s*\w+)+$", 2.0), ("(a|aa)+$", 1.618), (r"^(([a-z])+.)+[A-Z]([a-z])+$", 1.618),
]


@pytest.mark.parametrize("pattern, growth", EXPLODING)
def test_finds_the_input_that_makes_a_known_pattern_explode(pattern, growth):
    found = find_attack(pattern)
    assert found.kind == "exponential"
    # Two routes per character double the work. One route of one and one of two
    # characters count like the Fibonacci numbers, so it grows by the golden ratio.
    assert found.growth == pytest.approx(growth, abs=0.03)


@pytest.mark.parametrize("pattern, power", [(r"\s+$", 2), ("a+b", 2), ("a+a+b", 3), ("^a+a+b", 2)])
def test_tells_a_power_of_the_length_from_an_explosion(pattern, power):
    found = find_attack(pattern)
    assert found.kind == "polynomial"
    assert found.degree == pytest.approx(power, abs=0.25)


@pytest.mark.parametrize("pattern", [
    "abc", r"^\d{4}-\d\d-\d\d$", r"^\w+@\w+\.\w+$", r"^(\w+\.)*\w+@\w+$", "^(ab|a)(bc|c)*d",
    "(a|a)*",       # as ambiguous as it gets, and it cannot fail, so it never backtracks
    "^(a?){20}a{20}$",      # 2^20 routes, but the number does not grow with the input
])
def test_stays_quiet_when_there_is_nothing_to_find(pattern):
    assert find_attack(pattern) is None


@pytest.mark.parametrize("pattern, _", EXPLODING)
def test_the_input_does_not_match_and_costs_the_automaton_nothing(pattern, _):
    found = find_attack(pattern)
    text = found.text(200)
    engine = Thompson(pattern)
    assert not engine.matches(text)
    assert engine.trace.steps < 50 * len(text)
    with pytest.raises((StepLimit, RecursionError)):
        Backtracking(pattern, limit=100_000).search(text)


def test_agrees_with_pythons_re_that_the_input_fails():
    for pattern, _ in EXPLODING:
        assert stdlib.search(pattern, find_attack(pattern).text(6)) is None


def test_no_explosion_gets_past_it():
    """Every text over {a, b} up to eight characters against random patterns: whenever
    the worst case multiplies per character, the finder must have said so."""
    rng = random.Random(3)
    atoms = ["a", "b", "a|b", "a|a", "ab|a", "a+", "a*b", "b?a"]
    exploding = 0
    for _ in range(50):
        body = "".join(f"({rng.choice(atoms)}){rng.choice(['', '+', '+', '?'])}" for _ in range(rng.randint(1, 2)))
        pattern = f"^({body})+" + rng.choice(["c", "$"])
        worst = []
        for length in (6, 7, 8):
            engine, cost = Backtracking(pattern), 0
            for letters in itertools.product("ab", repeat=length):
                engine.search("".join(letters))
                cost = max(cost, engine.steps)
            worst.append(cost)
        if min(worst[1] / worst[0], worst[2] / worst[1]) > 1.55:
            exploding += 1
            found = find_attack(pattern)
            assert found and found.kind == "exponential", pattern
    assert exploding >= 10


def test_shortens_a_repeated_word():
    assert [root(w) for w in ("aaaa", "abab", "aba", "a")] == ["a", "ab", "aba", "a"]


def test_refuses_a_pattern_too_big_to_search():
    with pytest.raises(RegexError, match="too many"):
        find_attack("a{200}b")


def test_command_prints_the_input_and_exits_1_only_for_an_explosion(capsys):
    assert main(["attack", "(a+)+b", "abc"]) == 1
    out = capsys.readouterr().out
    assert "JAMS  (a+)+b" in out and "by 2.00" in out and "input  'a' + 'a' * n" in out
    assert "safe  abc" in out
    assert main(["attack", r"\s+$"]) == 0
    assert "SLOW" in capsys.readouterr().out


def test_the_pages_answers_come_from_this_engine():
    """tests/web/engine.json is what the JavaScript port is tested against; it must not go stale."""
    sys.path.insert(0, str(WEB))
    from make_fixture import build
    assert build() == json.loads((WEB / "engine.json").read_text())
