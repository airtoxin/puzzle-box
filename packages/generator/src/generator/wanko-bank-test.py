"""Recheck pre-generated challenges against the current Web solver."""
import importlib
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(ROOT / "examples"))
    bank_tools = importlib.import_module("generate_wanko_bank")
    shared = importlib.import_module("web_restore")


def test_every_wanko_problem_is_unique_with_both_rules_needed():
    bank = json.loads((ROOT / "apps/web/wanko-bank.json").read_text(encoding="utf-8"))
    assert bank["format"] == "puzzle-box/wanko-bank-v1"
    sizes = set()
    pair_ids = set()
    for group in bank["groups"]:
        assert len(group) >= 2
        seen = set()
        template = {k:v for k, v in group[0]["request"].items() if k != "seed"}
        sizes.add(template["rows"])
        pair_ids.add(tuple(sorted(rule["id"] for rule in template["rules"])))
        assert template["rows"] == template["cols"] and len(template["rules"]) == 2
        for puzzle in group:
            request = puzzle["request"]
            assert {k:v for k, v in request.items() if k != "seed"} == template
            assert bank_tools.is_usable(request, puzzle)
            restored = shared.restore({"format": shared.FORMAT, "request": request, "clues": puzzle["clues"]})
            assert restored["status"] == "ok" and restored["clues"] == puzzle["clues"]
            solution = restored["record"]["solution"]
            assert solution == puzzle["record"]["solution"]
            fingerprint = json.dumps(solution)
            assert fingerprint not in seen
            seen.add(fingerprint)
    assert sizes == {5, 6} and len(pair_ids) >= 2
