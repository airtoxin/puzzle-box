"""Web slice for one piece per region, row and column: the region layout is the clue."""

from typing import Any, cast

from generator.regions import generate_region_layout, placements
from puzzle import unique
from puzzle_defs import RegionLayoutClue, RegionPlacementRecipe
from puzzle_defs.puzzles.region_placement import placement_ok
from generate_shading import encode_record
from web_catalog import Request

METHOD = "region-search"


def clue_record(clue: RegionLayoutClue) -> dict[str, Any]:
    return {"type": "regions", "rooms": [list(row) for row in clue.rooms]}


def read_clue(data: Any) -> RegionLayoutClue:
    if type(data) is not dict or data.get("type") != "regions" or set(data) != {"type", "rooms"}:
        raise ValueError("A region clue needs exactly type and rooms")
    rooms = data["rooms"]
    if type(rooms) is not list or any(type(row) is not list for row in rooms):
        raise ValueError("Region rooms must be an array of arrays")
    return RegionLayoutClue(cast(Any, rooms))  # validated and frozen by the clue


def read_clues(recipe: RegionPlacementRecipe, clue_data: Any) -> list[RegionLayoutClue]:
    if type(clue_data) is not list or len(clue_data) != 1:
        raise ValueError("A placement puzzle has exactly one region layout clue")
    clues = [read_clue(clue_data[0])]
    rooms = recipe.layout(clues)
    if [list(row) for row in rooms] != clue_data[0]["rooms"]:
        raise ValueError("Region labels must be numbered in first-cell order")
    return clues


def generate_regions(request: Request, data: Any) -> dict[str, Any]:
    recipe = request.recipe
    assert isinstance(recipe, RegionPlacementRecipe)
    # Leave part of the budget for the solver confirmation below.
    result = generate_region_layout(recipe.size, seed=request.seed, budget=max(0.5, request.budget * 0.6))
    if result.status != "ok":
        return {"status": "search_exhausted", "evidence": {"method": METHOD, "attempts": result.attempts}}
    assert result.rooms is not None and result.placement is not None
    clues = [RegionLayoutClue(result.rooms)]
    answer = [[int(result.placement[r] == c) for c in range(recipe.cols)] for r in range(recipe.rows)]
    # Confirm with the DSL model, independently of the backtracking search.
    puzzle = recipe.build_from_clues(clues); puzzle.add(unique())
    solution = puzzle.solve(seed=request.seed)
    if solution is None or puzzle.result(solution) != answer or not placement_ok(result.rooms, answer):
        raise RuntimeError("Region search and DSL uniqueness disagree")
    record = encode_record(recipe.shading(result.rooms), [], answer, seed=request.seed)
    return {"status": "ok", "plan": request.plan, "record": record, "clues": [clue_record(c) for c in clues],
            "evidence": {"method": METHOD, "attempts": result.attempts, "unique": True, "irreducible": True},
            "request": data}


def record_ok(response: dict[str, Any], request: Request) -> bool:
    """Bound and cross-check a worker record without a solver model."""
    from generate_shading import _read_record
    from shading_recipe import rule_record
    recipe = request.recipe
    assert isinstance(recipe, RegionPlacementRecipe)
    record = response.get("record")
    if type(record) is not dict: return False
    clues = read_clues(recipe, response.get("clues"))
    rooms = recipe.layout(clues)
    shading = recipe.shading(rooms)
    if record.get("format") != "puzzle-box/shading-v1" or record.get("clues") != [] or record.get("seed") != request.seed:
        return False
    if record.get("rules") != [rule_record(rule) for rule in shading.rules]: return False
    parsed, stored, answer = _read_record(record)
    return (parsed == shading and stored == [] and placement_ok(rooms, answer)
            and len(placements(rooms, 2)) == 1)


def check_answer(request: Request, clue_data: Any, answer: list[int]) -> dict[str, Any]:
    recipe = request.recipe
    assert isinstance(recipe, RegionPlacementRecipe)
    rooms = recipe.layout(read_clues(recipe, clue_data))
    n = recipe.size
    grid = [answer[r*n:(r+1)*n] for r in range(n)]
    return {"status": "ok", "correct": placement_ok(rooms, grid)}


def restore(request: Request, data: Any) -> dict[str, Any]:
    recipe = request.recipe
    assert isinstance(recipe, RegionPlacementRecipe)
    clues = read_clues(recipe, data["clues"])
    rooms = recipe.layout(clues)
    found = placements(rooms, 2)
    puzzle = recipe.build_from_clues(clues)
    result = puzzle.solve_result(seed=request.seed, time_limit=request.budget, check_unique=True)
    if result.status == "unknown" or result.uniqueness == "unknown": return {"status": "unconfirmed"}
    if result.status != "sat" or result.uniqueness != "unique" or result.solution is None or len(found) != 1:
        return {"status": "invalid_puzzle"}
    answer = puzzle.result(result.solution)
    if answer != [[int(found[0][r] == c) for c in range(recipe.cols)] for r in range(recipe.rows)]:
        raise RuntimeError("Region search and DSL restore disagree")
    return {"status": "ok", "request": data["request"], "plan": request.plan, "clues": data["clues"],
            "record": encode_record(recipe.shading(rooms), [], answer, seed=request.seed)}
