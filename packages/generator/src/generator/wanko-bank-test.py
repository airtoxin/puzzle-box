"""Recheck the prebuilt Wanko-soba puzzles against the current Web solver."""
import importlib
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(ROOT / "examples"))
    bank_tools = importlib.import_module("generate_wanko_bank")
    shared = importlib.import_module("web_restore")
    catalog = importlib.import_module("web_catalog")

BANK = json.loads((ROOT / "apps/web/wanko-bank.json").read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def examples_on_path(monkeypatch):
    # web_restore imports the family modules lazily.
    monkeypatch.syspath_prepend(str(ROOT / "examples"))


PUZZLES = [(g, i) for g, group in enumerate(BANK["groups"]) for i in range(len(group))]


def test_bank_covers_several_rule_sets_and_sizes():
    assert BANK["format"] == bank_tools.BANK_FORMAT
    families = {group[0]["request"]["family"] for group in BANK["groups"]}
    assert families == {"shading", "regions"}
    for group in BANK["groups"]:
        assert len(group) >= 2
        template = {k: v for k, v in group[0]["request"].items() if k != "seed"}
        answers = set()
        for puzzle in group:
            assert {k: v for k, v in puzzle["request"].items() if k != "seed"} == template
            answers.add(json.dumps(puzzle["record"]["solution"]))
        assert len(answers) == len(group)
        if template["family"] == "shading":
            assert template["rows"] == template["cols"] and len(template["rules"]) == 2
            # The browser rebuilds the request through its form, in catalog order.
            order = list(catalog.CATALOG)
            ids = [rule["id"] for rule in template["rules"]]
            assert ids == sorted(ids, key=order.index)


@pytest.mark.parametrize(("group", "index"), PUZZLES)
def test_every_wanko_puzzle_restores_uniquely_and_needs_each_rule(group, index):
    puzzle = BANK["groups"][group][index]
    request = puzzle["request"]
    assert bank_tools.is_usable(request, puzzle)
    restored = shared.restore({"format": shared.FORMAT, "request": request, "clues": puzzle["clues"]})
    assert restored["status"] == "ok"
    assert restored["clues"] == puzzle["clues"] and json.loads(json.dumps(restored["plan"])) == puzzle["plan"]
    assert restored["record"]["solution"] == puzzle["record"]["solution"]
