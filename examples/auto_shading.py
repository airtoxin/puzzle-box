"""Generate shading puzzles whose rooms and numbers are made, not typed in.

A rule's room map or number grid may be "auto". Rooms are then decided together
with a shading in one solver model. Numbers are read off that shading, offered
as candidate clues next to the ordinary cell and line clues, and removed while
the answer stays unique. The result is an ordinary ShadingRecipe with concrete
grids, so saving, sharing, restoring and checking work as for typed-in grids.
"""

from dataclasses import dataclass
import math
import random
import time
from typing import Any

from puzzle import Cell, at_least_one, sum_expr
from puzzle_defs import ColumnCountClue, RowCountClue, ShadingPuzzle, ShadingRecipe
from puzzle_defs.derived_clues import DERIVERS, DerivedGrid, Position
from puzzle_defs.puzzles.shading import Clue, ClueKind
from puzzle_defs.room_layout import RoomMap, room_map
from puzzle_defs.room_search import DEFERRED_ROOM_RULES, JOINT_ROOM_RULES, RoomVars, add_room_rule, plan_rooms

AUTO = "auto"
GRID_KINDS = ("region-map", "number-grid", "clue-grid", "marker-grid", "run-clue-grid")
ROOMS = "rooms"
MAX_ATTEMPTS = 12
# Average cells per room tried in turn, before any rule-specific bounds.
ROOM_SIZES = (4.5, 5.5, 3.5, 6.5, 3.0, 8.0)


@dataclass(frozen=True)
class AutoRule:
    kind: Any  # A built-in rule class with a ui declaration.
    parameters: dict[str, Any]

    @property
    def identifier(self) -> str:
        return self.kind.ui.identifier

    def auto_names(self) -> list[str]:
        return [name for name, value in self.parameters.items() if type(value) is str and value == AUTO]

    def scalars(self) -> dict[str, Any]:
        kinds = {p.name: p.kind for p in self.kind.ui.parameters}
        return {name: value for name, value in self.parameters.items() if kinds[name] not in GRID_KINDS}

    def build(self, grids: dict[str, Any]) -> Any:
        return self.kind(**{name: grids[name] if name in self.auto_names() else value
                            for name, value in self.parameters.items()})


@dataclass(frozen=True)
class AutoShadingRecipe:
    """A shading recipe with at least one grid left for the generator to make."""
    rows: int
    cols: int
    rules: tuple[AutoRule, ...]
    clue_kinds: tuple[ClueKind, ...]

    def __post_init__(self) -> None:
        names = self.auto_names()
        if not names:
            raise ValueError("An automatic recipe needs at least one automatic grid")
        for rule in self.rules:
            for name in rule.auto_names():
                if name == ROOMS:
                    if rule.identifier not in JOINT_ROOM_RULES and rule.identifier not in DEFERRED_ROOM_RULES:
                        raise ValueError(f"Rooms cannot be generated for {rule.identifier}")
                elif DERIVERS.get(rule.identifier, ("", None))[0] != name:
                    raise ValueError(f"{name} cannot be generated for {rule.identifier}")
            if (rule.identifier == "one-false-adjacent-count-per-room" and ROOMS in rule.auto_names()
                    and "neighbor_counts" not in rule.auto_names()):
                raise ValueError("Generated rooms need generated counts for the one-false rule")
        for name in names:
            users = [rule for rule in self.rules if name in rule.parameters]
            if any(name not in rule.auto_names() for rule in users):
                raise ValueError(f"Rules sharing {name} must all use the generated grid")
            if name != ROOMS and len(users) > 1:
                raise ValueError(f"Only one rule can read the generated {name}")

    def auto_names(self) -> list[str]:
        return sorted({name for rule in self.rules for name in rule.auto_names()})

    def concrete(self, grids: dict[str, Any]) -> ShadingRecipe:
        return ShadingRecipe(self.rows, self.cols, tuple(rule.build(grids) for rule in self.rules), self.clue_kinds)


@dataclass(frozen=True)
class AutoResult:
    status: str  # ok, unsatisfiable, insufficient_hints, search_exhausted or unconfirmed
    recipe: ShadingRecipe | None = None
    clues: tuple[Clue, ...] = ()
    answer: list[list[int]] | None = None
    grids: dict[str, Any] | None = None
    attempts: int = 0


class _OutOfTime(Exception):
    pass


def _room_bounds(recipe: AutoShadingRecipe, target: float) -> tuple[int, int, int]:
    """Room count and size bounds that the selected room rules can satisfy."""
    area = recipe.rows * recipe.cols
    low, high = 1, area
    for rule in recipe.rules:
        if ROOMS not in rule.auto_names():
            continue
        count: int = rule.parameters.get("count", 0)
        if rule.identifier == "room-black-count":
            low, target = max(low, count), max(target, count + 2)
        elif rule.identifier == "room-majority-count":
            low, high = max(low, count), min(high, 2 * count)
            target = min(max(target, count + 1), 2 * count)
        elif rule.identifier == "room-component-count":
            low, target = max(low, 2 * count - 1), max(target, 2 * count + 1)
        elif rule.identifier == "room-connected-black" and rule.parameters.get("nonempty"):
            target = max(target, 3)
    low = max(1, min(low, area))
    count = max(1, round(area / target))
    if area >= 4:
        count = max(2, count)
    count = max(math.ceil(area / max(high, 1)), min(count, area // low))
    average = area / count
    if low == 1 and average >= 3:
        low = min(2, high)
    return count, low, max(low, min(high, math.ceil(2 * average)))


def _suggest(puzzle: ShadingPuzzle, rng: random.Random) -> None:
    density = rng.uniform(0.25, 0.5)
    for cell in puzzle.board.cells:
        puzzle.suggest(puzzle.black[cell], int(rng.random() < density))


def _white_in_rooms(puzzle: ShadingPuzzle, rooms: RoomMap) -> None:
    for label in sorted({n for row in rooms for n in row}):
        puzzle.add(at_least_one(~puzzle.black[c] for c in puzzle.board.cells if rooms[c.row][c.col] == label))


def _answer(puzzle: ShadingPuzzle, rng: random.Random, remaining: float, mixed: bool):
    _suggest(puzzle, rng)
    if mixed:
        # A search preference, not a rule: avoid boards of nearly one color.
        cells = puzzle.board.cells
        few = max(1, len(cells) // 6)
        puzzle.add(sum_expr(puzzle.black[c] for c in cells) >= few)
        puzzle.add(sum_expr(puzzle.black[c] for c in cells) <= len(cells) - few)
    return puzzle.solve_result(seed=rng.randrange(2**31), time_limit=remaining)


def _sample(recipe: AutoShadingRecipe, rng: random.Random, attempt: int, deadline: float,
            mixed: bool) -> tuple[str, RoomMap | None, list[list[int]] | None]:
    """One shading, with a room layout if rooms are automatic. Status is ok, unsat or unknown.

    mixed asks for both colors in fair numbers. Only a search without it is
    the complete model, so only that one can show that no answer exists.
    """
    def remaining() -> float:
        left = deadline - time.monotonic()
        if left <= 0:
            raise _OutOfTime
        return left

    fixed = [rule.build({}) for rule in recipe.rules if not rule.auto_names()]
    liar_rules = [rule for rule in recipe.rules if rule.identifier == "one-false-adjacent-count-per-room" and rule.auto_names()]
    puzzle = ShadingPuzzle(recipe.rows, recipe.cols, fixed)
    if ROOMS not in recipe.auto_names():
        for rule in liar_rules:
            _white_in_rooms(puzzle, room_map(rule.parameters[ROOMS], rows=recipe.rows, cols=recipe.cols))
        result = _answer(puzzle, rng, remaining(), mixed)
        if result.solution is None:
            return ("unsat" if result.status == "unsat" else "unknown"), None, None
        return "ok", None, puzzle.result(result.solution)

    count, low, high = _room_bounds(recipe, ROOM_SIZES[attempt % len(ROOM_SIZES)])
    plan = plan_rooms(puzzle.board, count, rng, min_size=low, max_size=high)
    rooms = RoomVars(puzzle, puzzle.board, puzzle.black, plan)
    deferred = []
    for rule in recipe.rules:
        if ROOMS in rule.auto_names():
            if rule.identifier in JOINT_ROOM_RULES:
                add_room_rule(rooms, rule.identifier, rule.scalars())
            else:
                deferred.append(rule)
    # Leave time for other layouts: one stubborn plan must not use the whole budget.
    result = _answer(puzzle, rng, min(remaining(), max(1.0, (deadline - time.monotonic()) / 3)), mixed)
    if result.solution is None:
        return ("unsat" if result.status == "unsat" else "unknown"), None, None
    layout = rooms.layout(result.solution)
    if not deferred:
        return "ok", layout, puzzle.result(result.solution)
    # Rules without a joint encoding: keep the layout and solve the shading
    # again with every room rule in its fixed-room form.
    with_rooms = [rule.build({ROOMS: layout}) for rule in recipe.rules
                  if rule.auto_names() in ([], [ROOMS])]
    second = ShadingPuzzle(recipe.rows, recipe.cols, with_rooms)
    if liar_rules:
        _white_in_rooms(second, layout)
    result = _answer(second, rng, remaining(), mixed)
    if result.solution is None:
        return ("unsat" if result.status == "unsat" else "unknown"), None, None
    return "ok", layout, second.result(result.solution)


def _derive(recipe: AutoShadingRecipe, answer: list[list[int]], rooms: RoomMap | None,
            rng: random.Random) -> dict[str, DerivedGrid]:
    derived = {}
    for rule in recipe.rules:
        for name in rule.auto_names():
            if name == ROOMS:
                continue
            layout = rooms if ROOMS in rule.auto_names() else rule.parameters.get(ROOMS)
            derived[name] = DERIVERS[rule.identifier][1](answer, rng=rng, rooms=layout, **rule.scalars())
    return derived


def _prune(items: list[Any], kept: set[Any], still_unique) -> None:
    """Remove items from kept, in halves, while the answer stays unique.

    Every item that stays was tested on its own and found necessary. Removing
    other clues afterwards cannot make it unnecessary, because each removal
    only relaxes the puzzle.
    """
    if not items:
        return
    trial = kept - set(items)
    if still_unique(trial):
        kept.difference_update(items)
    elif len(items) > 1:
        half = len(items) // 2
        _prune(items[:half], kept, still_unique)
        _prune(items[half:], kept, still_unique)


def generate_auto(recipe: AutoShadingRecipe, *, seed: int, budget: float) -> AutoResult:
    """Find a unique puzzle whose cell, line and number clues are all needed.

    Unsatisfiable is reported only when the first model is complete: with
    automatic rooms a failed layout plan says nothing about other layouts.
    """
    deadline = time.monotonic() + budget
    rng = random.Random(seed)
    area = recipe.rows * recipe.cols
    attempts = min(MAX_ATTEMPTS, 2 ** min(area, 10))
    complete = ROOMS not in recipe.auto_names()
    rejected = 0
    try:
        for attempt in range(attempts):
            status, rooms, answer = _sample(recipe, rng, attempt, deadline, True)
            if status != "ok" and area > 1:
                status, rooms, answer = _sample(recipe, rng, attempt, deadline, False)
            if status == "unsat" and complete:
                return AutoResult("insufficient_hints" if rejected else "unsatisfiable", attempts=rejected)
            if status != "ok" or answer is None:
                if complete:
                    return AutoResult("unconfirmed", attempts=rejected)
                continue
            try:
                derived = _derive(recipe, answer, rooms, rng)
            except ValueError:
                continue  # This answer cannot carry the clues; try another.
            result = _reduce(recipe, answer, rooms, derived, rng, deadline)
            if result is not None:
                return AutoResult("ok", result[0], result[1], answer, result[2], rejected + 1)
            rejected += 1
    except _OutOfTime:
        return AutoResult("unconfirmed", attempts=rejected)
    return AutoResult("search_exhausted", attempts=rejected)


def _reduce(recipe: AutoShadingRecipe, answer: list[list[int]], rooms: RoomMap | None,
            derived: dict[str, DerivedGrid], rng: random.Random,
            deadline: float) -> tuple[ShadingRecipe, tuple[Clue, ...], dict[str, Any]] | None:
    cells = [Cell(r, c) for r in range(recipe.rows) for c in range(recipe.cols)]
    cell_clues: list[Clue] = [(c, answer[c.row][c.col]) for c in cells] if "cell" in recipe.clue_kinds else []
    line_clues: list[Clue] = []
    if "row-count" in recipe.clue_kinds:
        line_clues += [RowCountClue(r, sum(answer[r])) for r in range(recipe.rows)]
    if "column-count" in recipe.clue_kinds:
        line_clues += [ColumnCountClue(c, sum(row[c] for row in answer)) for c in range(recipe.cols)]
    entries: list[tuple[str, Position]] = [(name, p) for name, grid in sorted(derived.items()) for p in grid.entries()]
    flat = [answer[c.row][c.col] for c in cells]

    def build(kept: set[Any]) -> tuple[ShadingRecipe, list[Clue], dict[str, Any]]:
        grids: dict[str, Any] = {name: grid.keep({p for n, p in entries if n == name and (n, p) in kept})
                                 for name, grid in derived.items()}
        if rooms is not None:
            grids[ROOMS] = rooms
        clues = [clue for clue in cell_clues + line_clues if clue in kept]
        return recipe.concrete(grids), clues, grids

    def still_unique(kept: set[Any]) -> bool:
        left = deadline - time.monotonic()
        if left <= 0:
            raise _OutOfTime
        concrete, clues, _ = build(kept)
        puzzle = concrete.build_from_clues(clues)
        puzzle.exclude_projected_assignment([puzzle.black[c] for c in cells], flat)
        result = puzzle.solve_result(seed=0, time_limit=left)
        if result.status == "unknown":
            raise _OutOfTime
        return result.status == "unsat"

    kept: set[Any] = set(cell_clues) | set(line_clues) | set(entries)
    if not still_unique(kept):
        return None
    # Cell givens go first, so that numbers carry the puzzle where they can.
    for group in (cell_clues, line_clues, entries):
        order = list(group)
        rng.shuffle(order)
        _prune(order, kept, still_unique)
    concrete, clues, grids = build(kept)
    # The trials above only looked for a second answer. Confirm with the plain
    # model that the planted answer is the one and only solution.
    final = concrete.build_from_clues(clues)
    left = deadline - time.monotonic()
    if left <= 0:
        raise _OutOfTime
    check = final.solve_result(seed=0, time_limit=left, check_unique=True)
    if check.status == "unknown" or check.uniqueness == "unknown":
        raise _OutOfTime
    if check.solution is None or check.uniqueness != "unique" or final.result(check.solution) != answer:
        raise RuntimeError("Derived clues do not describe their source answer")
    return concrete, tuple(clues), grids


def grid_json(value: Any) -> Any:
    """Tuples of a concrete grid as JSON arrays."""
    return [grid_json(v) for v in value] if isinstance(value, tuple) else value


def fill_request(data: dict[str, Any], grids: dict[str, Any]) -> dict[str, Any]:
    """The same request with every automatic grid replaced by the generated one."""
    rules = [{"id": rule["id"], "parameters": {
        name: grid_json(grids[name]) if type(value) is str and value == AUTO else value
        for name, value in rule["parameters"].items()}} for rule in data["rules"]]
    return {**data, "rules": rules}


def is_filling(original: Any, filled: Any) -> bool:
    """Whether filled equals original except for arrays in place of "auto"."""
    if type(original) is not dict or type(filled) is not dict or set(original) != set(filled):
        return False
    if any(original[key] != filled[key] or type(original[key]) is not type(filled[key])
           for key in original if key != "rules"):
        return False
    first, second = original["rules"], filled.get("rules")
    if type(first) is not list or type(second) is not list or len(first) != len(second):
        return False
    for a, b in zip(first, second):
        if (type(b) is not dict or set(b) != {"id", "parameters"} or a["id"] != b["id"]
                or type(b["parameters"]) is not dict or set(a["parameters"]) != set(b["parameters"])):
            return False
        for name, value in a["parameters"].items():
            other = b["parameters"][name]
            if type(value) is str and value == AUTO:
                if type(other) is not list:
                    return False
            elif value != other or type(value) is not type(other):
                return False
    return True
