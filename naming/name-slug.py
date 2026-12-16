#!/usr/bin/env python3
"""Prompt → kebab slug via YAKE, with deterministic slugify fallback. Never fails."""

from __future__ import annotations

import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

STOPWORDS = frozenset(
    """
    a about above after again against all am an and any are aren't as at be because
    been before being below between both but by can can't cannot could couldn't did
    didn't do does doesn't doing don't down during each few for from further had
    hadn't has hasn't have haven't having he he'd he'll he's her here here's hers
    herself him himself his how how's i i'd i'll i'm i've if in into is isn't it
    it's its itself let's me more most mustn't my myself no nor not of off on once
    only or other ought our ours ourselves out over own same shan't she she'd
    she'll she's should shouldn't so some such than that that's the their theirs
    them themselves then there there's these they they'd they'll they're they've
    this those through to too under until up very was wasn't we we'd we'll we're
    we've were weren't what what's when when's where where's which while who who's
    whom why why's with won't would wouldn't you you'd you'll you're you've your
    yours yourself yourselves please just like make want need look looking help
    fix add update change get set use using via
    """.split()
)

WORD_RE = re.compile(r"[^\W_]+(?:[''][^\W_]+)?", re.UNICODE)


def load_config(here: Path) -> dict:
    path = here / "config.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def log_error(here: Path, config: dict, message: str) -> None:
    name = config.get("logFile") or "last-error.log"
    path = here / name if not str(name).startswith("/") else Path(name)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"{message.rstrip()}\n", encoding="utf-8")
    except Exception:
        pass


def slugify(text: str, max_len: int) -> str:
    normalized = unicodedata.normalize("NFC", text or "")
    name = re.sub(r"[^\w.-]+", "-", normalized, flags=re.UNICODE)
    name = re.sub(r"-+", "-", name).strip("-._").lower()
    if name:
        return name[:max_len].strip("-._") or name[:max_len]
    digest = 2166136261
    for ch in normalized:
        digest = ((digest ^ ord(ch)) * 16777619) & 0xFFFFFFFF
    return f"branch-{digest:08x}"[:max_len]


def tokenize(text: str) -> list[str]:
    return [m.group(0).lower() for m in WORD_RE.finditer(text or "")]


def yake_keywords(text: str, top_n: int = 3) -> list[str]:
    tokens = tokenize(text)
    if not tokens:
        return []
    filtered = [(i, t) for i, t in enumerate(tokens) if t not in STOPWORDS and len(t) > 1]
    if not filtered:
        filtered = list(enumerate(tokens))

    tf: dict[str, int] = defaultdict(int)
    positions: dict[str, list[int]] = defaultdict(list)
    for i, tok in filtered:
        tf[tok] += 1
        positions[tok].append(i)

    n = max(len(tokens), 1)
    scores: dict[str, float] = {}
    for tok, count in tf.items():
        pos = positions[tok]
        mean_pos = sum(pos) / len(pos)
        first = pos[0] / n
        spread = (max(pos) - min(pos) + 1) / n if len(pos) > 1 else 1 / n
        # YAKE-like cost: earlier + rarer + tighter wins (lower is better).
        scores[tok] = (first + 0.1) * (1.0 / (count + 0.5)) / (spread + 0.05)

    singles = sorted(scores, key=lambda t: scores[t])[: max(top_n * 3, 6)]
    candidates: dict[str, float] = {t: scores[t] for t in singles}

    words = [t for _, t in filtered]
    for size in (2, 3):
        for i in range(len(words) - size + 1):
            gram_words = words[i : i + size]
            if any(w not in scores for w in gram_words):
                continue
            phrase = " ".join(gram_words)
            cost = sum(scores[w] for w in gram_words) / (size ** 0.7)
            prev = candidates.get(phrase)
            if prev is None or cost < prev:
                candidates[phrase] = cost

    ranked = sorted(candidates, key=lambda p: candidates[p])
    return ranked[:top_n]


def pick_phrase(keywords: list[str]) -> str:
    for kw in keywords:
        if " " in kw:
            return kw
    singles = [k for k in keywords if " " not in k][:3]
    if singles:
        return " ".join(singles)
    return keywords[0] if keywords else ""


def keyword_to_slug(keyword: str, max_len: int) -> str:
    return slugify(keyword.replace(" ", "-"), max_len)


def main(argv: list[str]) -> int:
    here = Path(__file__).resolve().parent
    config = load_config(here)
    max_len = int(config.get("maxLen") or 48)
    prompt = " ".join(argv[1:]).strip() if len(argv) > 1 else sys.stdin.read().strip()
    if not prompt:
        print(slugify("work", max_len))
        return 0
    try:
        keywords = yake_keywords(prompt)
        phrase = pick_phrase(keywords)
        out = keyword_to_slug(phrase, max_len) if phrase else ""
        if out:
            print(out)
            return 0
        raise RuntimeError("YAKE produced no usable keyword")
    except Exception as exc:
        log_error(here, config, f"yake-failed: {exc!s}; prompt={prompt!r}")
        print(slugify(prompt, max_len))
        return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
