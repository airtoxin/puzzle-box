"""One piece per region, row and column: generated layouts and the Web slice."""

from copy import deepcopy
import importlib
from itertools import permutations
from pathlib import Path

import pytest
from generator.regions import generate_region_layout, placements
from puzzle_defs import RegionLayoutClue, RegionPlacementRecipe
from puzzle_defs.puzzles.region_placement import placement_ok

with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(Path(__file__).resolve().parents[4] / "examples"))
    api = importlib.import_module("web_catalog")
    worker = importlib.import_module("web_worker")
    regions = importlib.import_module("web_regions")
    checks = importlib.import_module("web_answers")
    restoring = importlib.import_module("web_restore")
    results = importlib.import_module("web_result")


def request(n=6, seed=0):
    return {"format": api.PROFILE_FORMAT, "family": "regions", "rows": n, "cols": n,
            "rules": [{"id": r.identifier, "parameters": {}} for r in RegionPlacementRecipe.rule_ui],
            "clue_kinds": ["regions"], "seed": seed, "budget_seconds": 10}


def brute_force(rooms):
    # Independent of the generator's pruned search: all permutations.
    n = len(rooms)
    return [p for p in permutations(range(n))
            if len({rooms[r][c] for r, c in enumerate(p)}) == n and all(abs(p[r] - p[r+1]) > 1 for r in range(n - 1))]


@pytest.mark.parametrize("n", [4, 5, 6, 7])
def test_generated_layouts_have_exactly_the_planted_placement(n):
    for seed in range(3):
        result = generate_region_layout(n, seed=seed)
        assert result.status == "ok" and result.rooms is not None
        assert len({v for row in result.rooms for v in row}) == n
        assert RegionLayoutClue(result.rooms).rooms == result.rooms  # connected and canonical
        assert brute_force(result.rooms) == [result.placement] == placements(result.rooms, 5)
        assert generate_region_layout(n, seed=seed) == result


def test_independent_checker_rejects_each_broken_rule():
    rooms = ((0, 0, 1, 1), (0, 0, 1, 1), (2, 2, 3, 3), (2, 2, 3, 3))
    assert placements(rooms, 5) == brute_force(rooms) == [(1, 3, 0, 2), (2, 0, 3, 1)]  # ambiguous quadrants
    good = ((0, 1, 1, 1), (0, 0, 0, 1), (2, 2, 3, 3), (2, 2, 3, 3))
    assert brute_force(good) == [(2, 0, 3, 1)]
    for columns in brute_force(good):
        grid = [[int(columns[r] == c) for c in range(4)] for r in range(4)]
        assert placement_ok(good, grid)
    same_line = [[1, 0, 0, 0], [0, 0, 1, 0], [1, 0, 0, 0], [0, 0, 0, 1]]
    touching = [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 0, 0], [0, 0, 0, 1]]
    too_few = [[0, 1, 0, 0], [0, 0, 0, 1], [1, 0, 0, 0], [0, 0, 0, 0]]
    assert not any(placement_ok(good, g) for g in (same_line, touching, too_few))


@pytest.mark.parametrize("field,value", [
    ("rows", 3), ("rows", 10), ("cols", 5), ("rows", True), ("rules", []),
    ("rules", [{"id": "one-per-region", "parameters": {}}] * 3),
    ("rules", [{"id": r.identifier, "parameters": {"count": 2}} for r in RegionPlacementRecipe.rule_ui]),
    ("clue_kinds", []), ("clue_kinds", ["cell"]), ("clue_kinds", ["regions", "regions"]), ("rooms", [[0]]),
])
def test_requests_need_a_square_board_all_rules_and_only_the_layout_hint(field, value):
    with pytest.raises(ValueError):
        api.read_request({**request(), field: value})


def test_plan_declares_cells_and_a_generated_region_channel():
    plan = api.read_request(request()).plan
    assert plan["family"] == "regions" and "rooms" not in plan
    assert {c["name"]: c["kind"] for c in plan["requirements"]["channels"]} == api.REGION_RENDERERS
    assert any(p["id"] == "regions" for p in api.catalog()["profiles"])


def test_generation_check_and_restore_round_trip():
    data = request(seed=4)
    response = worker.generate_request(data)
    parsed = api.read_request(data)
    assert response["status"] == "ok"
    assert results.worker_response(deepcopy(response), parsed, data, check=False) == response
    rooms = response["clues"][0]["rooms"]
    answer = response["record"]["solution"]
    assert response["record"]["clues"] == [] and placement_ok(rooms, answer)
    flat = [v for row in answer for v in row]
    check = {"format": checks.FORMAT, "request": data, "clues": response["clues"], "answer": flat}
    assert checks.check_answer(check) == {"status": "ok", "correct": True}
    wrong = flat[:]; wrong[flat.index(1)] = 0
    assert checks.check_answer({**check, "answer": wrong}) == {"status": "ok", "correct": False}
    puzzle = {"format": restoring.FORMAT, "request": data, "clues": response["clues"]}
    restored = restoring.restore(puzzle)
    assert restored["status"] == "ok" and restored["record"]["solution"] == answer
    assert results.worker_response(deepcopy(restored), parsed, puzzle, check=False, restore=True) == restored


def test_tampered_records_and_layouts_are_not_admitted():
    data = request(seed=1)
    response = worker.generate_request(data)
    parsed = api.read_request(data)
    forged = deepcopy(response)
    forged["record"]["solution"] = [row[::-1] for row in forged["record"]["solution"]]
    assert results.worker_response(forged, parsed, data, check=False) == {"status": "unconfirmed"}
    relabelled = deepcopy(response)
    relabelled["clues"][0]["rooms"] = [[5 - v for v in row] for row in relabelled["clues"][0]["rooms"]]
    assert results.worker_response(relabelled, parsed, data, check=False) == {"status": "unconfirmed"}
    ambiguous = {"format": restoring.FORMAT, "request": request(4),
                 "clues": [{"type": "regions", "rooms": [[0, 0, 0, 0], [1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3]]}]}
    assert restoring.restore(ambiguous) == {"status": "invalid_puzzle"}
    for clues in ([], [{"type": "regions", "rooms": [[0] * 4] * 4}],
                  [{"type": "regions", "rooms": [[0, 1, 0, 1], [1, 0, 1, 0], [2, 2, 3, 3], [2, 2, 3, 3]]}]):
        with pytest.raises(ValueError):
            restoring.read_restore({**ambiguous, "clues": clues})
