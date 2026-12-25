"""Write engine.json: what the Python engines answer, for the page's JavaScript port to be held to.

    python tests/web/make_fixture.py
"""

import json
import random
from pathlib import Path

from regexengine import Backtracking, Thompson, find_attack

HERE = Path(__file__).parent
PATTERNS = [
    "", "a", "abc", "a|b", "cat|dog", "a*", "a+b", "a?b", "a{2,3}", "a{2,}b", ".", "[a-z]+", "[^a-z]", "^abc", "abc$",
    "^$", "(a)(b)", "(a|b)*c", "(?:ab)+", r"\d+", r"\w+@\w+", r"\D\S", "a+?b", "(a*?)b", "a(b|c)*d", "(|a)b", "x{0}y",
    r"^\d{4}-\d\d-\d\d$", r"colou?r", r"^\w+@\w+\.\w+$", "(a+)+b", "(a|a)*b", "(a|aa)+$", r"^(\s*\w+)+$", r"\s+$",
    "a+a+b", "(x+x+)+y", r"^(([a-z])+.)+[A-Z]([a-z])+$", r"^(\w+\.)*\w+@\w+$",
]
TEXTS = ["", "a", "abc", "aaaaaa", "xaab", "cat hotdog", "2026-01-31", "mail me@example.com", "a b  ", "accbd", "colour"]


def build() -> list[dict]:
    rng = random.Random(11)
    atoms = ["a", "b", "c", ".", "[ab]", "[^a]", r"\d", r"\w"]
    random_ones = []
    for _ in range(80):
        body = ""
        for _ in range(rng.randint(1, 4)):
            piece = rng.choice(atoms)
            if rng.random() < 0.4:
                piece = "(" + piece + rng.choice(["", "|b", "|c"]) + ")"
            body += piece + rng.choice(["", "", "*", "+", "?", "{1,2}", "*?"])
        random_ones.append(rng.choice(["", "", "^"]) + body + rng.choice(["", "", "$"]))

    rows = []
    for pattern in PATTERNS + random_ones:
        texts = TEXTS if pattern in PATTERNS else ["".join(rng.choice("abc12 ") for _ in range(rng.randint(0, 9)))]
        runs = []
        for text in texts:
            slow, fast = Backtracking(pattern), Thompson(pattern)
            match = slow.search(text)
            fast.matches(text)
            runs.append({"text": text, "match": [match.start, match.end] if match else None,
                         "steps": slow.steps, "nfa": fast.trace.steps})
        found = find_attack(pattern, budget=20_000)
        rows.append({
            "pattern": pattern,
            "program": len(Thompson(pattern).program),
            "runs": runs,
            "attack": found and {"kind": found.kind, "prefix": found.prefix, "pump": found.pump,
                                 "suffix": found.suffix, "steps": found.steps},
        })
    return rows


if __name__ == "__main__":
    (HERE / "engine.json").write_text(json.dumps(build(), indent=0) + "\n")
