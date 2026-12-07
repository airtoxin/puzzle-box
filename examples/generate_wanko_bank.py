"""Build the Wanko prototype's verified problem pool (not run at request time)."""

import argparse
import itertools
import json
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
import random
from typing import Any

from puzzle_defs import ShadingPuzzle, ShadingRecipe
from generator.search import generate_bounded
from generate_shading import clue_record, encode_record
from web_answers import read_clues
from web_catalog import CATALOG, read_request


TARGET_GROUPS = 4
TARGET_PUZZLES = 5
KEY = 920261207

# Scalar-only rules can use the declared defaults. These overrides keep
# count-based rules useful on bigger boards instead of taking 2×3 defaults.
def parameters(identifier: str, size: int) -> dict[str, Any]:
    values = {p.name: p.default for p in CATALOG[identifier].ui.parameters}
    if identifier == "count":
        values["count"] = size + 2
    if identifier == "line-black-count":
        values["count"] = 2
    return values


def is_usable(request: dict[str, Any], result: dict[str, Any]) -> bool:
    if result["status"] != "ok" or result["evidence"]["unique"] is not True:
        return False
    # Leave a nontrivial amount of the little board for the player.
    clues = result["clues"]
    if sum(c["type"] == "cell" for c in clues) > request["rows"] * request["cols"] // 2:
        return False
    recipe = read_request(request).recipe
    assert isinstance(recipe, ShadingRecipe)
    typed_clues = read_clues(recipe, clues, request["rows"] * request["cols"])
    for rule in recipe.rules:
        relaxed = replace(recipe, rules=tuple(r for r in recipe.rules if r is not rule))
        alternate = relaxed.build_from_clues(typed_clues).solve_result(
            seed=request["seed"], time_limit=0.5, check_unique=True,
        )
        if alternate.uniqueness != "multiple":
            return False
    return True


@dataclass(frozen=True)
class VariedShadingRecipe(ShadingRecipe):
    """Mix the source grid only. None of these throwaway cells are rules."""
    candidate_seed: int = 0

    def create_empty(self) -> ShadingPuzzle:
        puzzle = super().create_empty()
        rng = random.Random(self.candidate_seed)
        cells = rng.sample(list(puzzle.board.cells), 6)
        for cell, black in zip(cells, (0, 0, 0, 1, 1, 1), strict=True):
            puzzle.add(puzzle.black[cell] == black)
        return puzzle


def generate_varied(data: dict[str, Any]) -> dict[str, Any]:
    request = read_request(data)
    recipe = request.recipe
    assert isinstance(recipe, ShadingRecipe)
    varied = VariedShadingRecipe(recipe.rows, recipe.cols, recipe.rules, recipe.clue_kinds, request.seed)
    generated = generate_bounded(
        varied, seed=request.seed, budget=request.budget,
        answer_variables=lambda puzzle: {cell: puzzle.black[cell] for cell in puzzle.board.cells},
    )
    if generated.status != "ok":
        return {"status": generated.status}
    assert generated.puzzle is not None and generated.solution is not None
    clues = list(generated.clues)
    return {"status": "ok", "plan": request.plan, "request": data,
            "clues": [clue_record(c) for c in clues],
            "record": encode_record(recipe, clues, generated.puzzle.result(generated.solution), seed=request.seed),
            "evidence": {"method": "cp-sat", "candidates": generated.candidates,
                         "unique": generated.unique, "irreducible": generated.irreducible}}


def build_group(candidate: tuple[int, tuple[str, str], int]) -> list[dict[str, Any]]:
    size, identifiers, group_seed = candidate
    rng = random.Random(group_seed)
    collection = []
    seen_answers = set()
    for _ in range(18):
        request = {
            "format": "puzzle-box/web-request-v2", "family": "shading",
            "rows": size, "cols": size, "seed": rng.randrange(2**31), "budget_seconds": 2,
            "rules": [{"id": i, "parameters": parameters(i, size)} for i in identifiers],
            "clue_kinds": ["cell", "row-count", "column-count"],
        }
        result = generate_varied(request)
        if not is_usable(request, result):
            continue
        fingerprint = json.dumps(result["record"]["solution"], separators=(",", ":"))
        if fingerprint in seen_answers:
            continue
        seen_answers.add(fingerprint)
        collection.append(result)
        if len(collection) == TARGET_PUZZLES:
            return collection
    return []


def candidate_groups(size: int) -> list[tuple[int, tuple[str, str], int]]:
    rules = [
        i for i, rule in CATALOG.items()
        if rule.ui.requirements.max_cells >= size * size
        and all(p.kind in ("boolean", "integer") for p in rule.ui.parameters)
        and (i != "balanced-lines" or size % 2 == 0)
    ]
    rng = random.Random(KEY + size)
    candidates = list(itertools.combinations(rules, 2))
    rng.shuffle(candidates)
    return [(size, pair, rng.randrange(2**31)) for pair in candidates]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("apps/web/wanko-bank.json"))
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    groups = []
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        for size in (5, 6):
            candidates = candidate_groups(size)
            found = 0
            for at in range(0, len(candidates), args.workers):
                for group in pool.map(build_group, candidates[at:at + args.workers]):
                    if group:
                        groups.append(group)
                        found += 1
                        print(size, found, [r["id"] for r in group[0]["request"]["rules"]], flush=True)
                    if found == TARGET_GROUPS:
                        break
                if found == TARGET_GROUPS:
                    break
            if found < TARGET_GROUPS:
                raise RuntimeError(f"Only {found} verified groups for size {size}")
    payload = {"format": "puzzle-box/wanko-bank-v1", "groups": groups}
    args.output.write_text(json.dumps(payload, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
