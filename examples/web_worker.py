"""One trusted Web generation job; parent enforces its wall-time budget."""

import json
import sys
from typing import Any
from puzzle import Cell, Var
from puzzle_defs import RegionPlacementRecipe, ShadingPuzzle, SlitherlinkRecipe, YajilinRecipe

from generator.search import generate_bounded
from generate_shading import clue_record, encode_record
from web_catalog import read_request
from auto_shading import AutoShadingRecipe, fill_request, generate_auto
from web_limits import MAX_BODY


def _shading_answer_variables(puzzle: ShadingPuzzle) -> dict[Cell, Var]:
    # Coordinates are stable across models; auxiliary rule witnesses are not
    # part of the shading answer. The generator verifies the full projection.
    return {cell: puzzle.black[cell] for cell in puzzle.board.cells}


def generate_request(data: Any) -> dict[str, Any]:
    request = read_request(data)
    recipe = request.recipe
    if isinstance(recipe, YajilinRecipe):
        from web_coupled import generate_coupled
        return generate_coupled(request, data)
    if isinstance(recipe, RegionPlacementRecipe):
        from web_regions import generate_regions
        return generate_regions(request, data)
    if isinstance(recipe, SlitherlinkRecipe):
        from web_loop import generate_loop
        return generate_loop(request, data)
    if isinstance(recipe, AutoShadingRecipe):
        return generate_automatic(recipe, request.seed, request.budget, data)
    result = generate_bounded(recipe, seed=request.seed, budget=request.budget,
                              answer_variables=_shading_answer_variables)
    evidence = {"method": "cp-sat", "candidates": result.candidates,
                "unique": result.unique, "irreducible": result.irreducible}
    if result.status != "ok":
        return {"status": result.status, "evidence": evidence}
    clues = list(result.clues)
    assert result.puzzle is not None and result.solution is not None
    record = encode_record(recipe, clues, result.puzzle.result(result.solution), seed=request.seed)
    return {"status": "ok", "plan": request.plan, "record": record,
            "clues": [clue_record(clue) for clue in clues],
            "evidence": evidence, "request": data}


def generate_automatic(recipe: AutoShadingRecipe, seed: int, budget: int, data: Any) -> dict[str, Any]:
    """Make the automatic grids, then answer as for the request with them filled in."""
    result = generate_auto(recipe, seed=seed, budget=budget)
    evidence = {"method": "cp-sat", "candidates": result.attempts,
                "unique": True if result.status == "ok" else None,
                "irreducible": True if result.status == "ok" else None}
    if result.status != "ok":
        return {"status": result.status, "evidence": evidence}
    assert result.recipe is not None and result.grids is not None and result.answer is not None
    filled = fill_request(data, result.grids)
    concrete = read_request(filled)
    if concrete.recipe != result.recipe:
        raise RuntimeError("The filled-in request does not describe the generated recipe")
    clues = list(result.clues)
    return {"status": "ok", "plan": concrete.plan, "request": filled,
            "record": encode_record(result.recipe, clues, result.answer, seed=seed),
            "clues": [clue_record(clue) for clue in clues], "evidence": evidence}


if __name__ == "__main__":
    try:
        # The parent re-encodes JSON with ASCII escapes, which can expand a
        # single UTF-8 byte into at most six characters. Keep stdin bounded.
        data = json.loads(sys.stdin.read(6 * MAX_BODY + 1))
        if sys.argv[1:] == ["--restore"]:
            from web_restore import restore
            result = restore(data)
        elif sys.argv[1:] == ["--check"]:
            from web_answers import check_answer
            result = check_answer(data)
        else:
            result = generate_request(data)
    except Exception:
        # Preserve uncertainty without exposing internal tracebacks/paths or
        # interpreting an implementation/solver error as a mathematical result.
        result = {"status": "unconfirmed"}
    print(json.dumps(result, allow_nan=False))
