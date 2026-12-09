"""Read number and marker clues off a finished shading, without a solver.

A hand-typed number grid is a rule parameter. Here the same grids are derived
from an answer, so a generator can offer every entry as a candidate clue and
remove the ones that are not needed. Each function returns the full grid for
one rule parameter and the cells whose entry may be removed: removing such an
entry only relaxes the rule. Entries outside that set are structural: the rule
needs them for the answer to stay valid.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
import random
from typing import Any

from puzzle_defs.puzzles.adjacent_black_runs import OFFSETS
from puzzle_defs.room_layout import RoomMap

Answer = Sequence[Sequence[int]]  # 1 = black, 0 = white
Position = tuple[int, int]


@dataclass(frozen=True)
class DerivedGrid:
    """A full clue grid, its empty value, and which entries may be dropped."""
    grid: tuple[tuple[Any, ...], ...]
    blank: int | None
    removable: frozenset[Position]

    def keep(self, kept: frozenset[Position] | set[Position]) -> tuple[tuple[Any, ...], ...]:
        """The grid with every removable entry outside kept blanked out."""
        return tuple(tuple(value if (r, c) in kept or (r, c) not in self.removable else self.blank
                           for c, value in enumerate(row)) for r, row in enumerate(self.grid))

    def entries(self) -> list[Position]:
        return sorted(self.removable)


def _cells(answer: Answer) -> list[Position]:
    return [(r, c) for r in range(len(answer)) for c in range(len(answer[0]))]


def _neighbors(answer: Answer, r: int, c: int, diagonal: bool = False) -> list[Position]:
    steps = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    if diagonal:
        steps += [(-1, -1), (-1, 1), (1, -1), (1, 1)]
    return [(r + dr, c + dc) for dr, dc in steps if 0 <= r + dr < len(answer) and 0 <= c + dc < len(answer[0])]


def components(answer: Answer, color: int) -> list[set[Position]]:
    """Orthogonal components of one color, in first-cell order."""
    remaining = {p for p in _cells(answer) if answer[p[0]][p[1]] == color}
    groups = []
    for start in _cells(answer):
        if start not in remaining:
            continue
        group, todo = set(), [start]
        while todo:
            p = todo.pop()
            if p in remaining:
                remaining.remove(p); group.add(p)
                todo.extend(_neighbors(answer, *p))
        groups.append(group)
    return groups


def _grid(answer: Answer, values: dict[Position, Any], blank: int | None,
          removable: bool = True) -> DerivedGrid:
    grid = tuple(tuple(values.get((r, c), blank) for c in range(len(answer[0]))) for r in range(len(answer)))
    return DerivedGrid(grid, blank, frozenset(values) if removable else frozenset())


def sight_counts(answer: Answer, **_: Any) -> DerivedGrid:
    """White cells seen from each white cell in four straight lines, itself included."""
    values = {}
    for r, c in _cells(answer):
        if answer[r][c]:
            continue
        seen = 1
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            a, b = r + dr, c + dc
            while 0 <= a < len(answer) and 0 <= b < len(answer[0]) and not answer[a][b]:
                seen += 1; a += dr; b += dc
        values[r, c] = seen
    return _grid(answer, values, 0)


def _island_numbers(answer: Answer, rng: random.Random) -> dict[Position, int]:
    return {rng.choice(sorted(group)): len(group) for group in components(answer, 0)}


def island_areas(answer: Answer, *, rng: random.Random, **_: Any) -> DerivedGrid:
    """One area number in every white island. Each island needs its number."""
    return _grid(answer, _island_numbers(answer, rng), 0, removable=False)


def white_area_clues(answer: Answer, *, rng: random.Random, **_: Any) -> DerivedGrid:
    """At most one area number per white component; unnumbered ones are allowed."""
    return _grid(answer, _island_numbers(answer, rng), 0)


def neighbor_counts(answer: Answer, *, diagonal: bool = True, **_: Any) -> DerivedGrid:
    """Black cells around each white cell (eight neighbours, or four)."""
    return _grid(answer, {(r, c): sum(answer[a][b] for a, b in _neighbors(answer, r, c, diagonal))
                          for r, c in _cells(answer) if not answer[r][c]}, None)


def orthogonal_counts(answer: Answer, **_: Any) -> DerivedGrid:
    """Black cells on the four sides of every cell, whatever its own color."""
    return _grid(answer, {(r, c): sum(answer[a][b] for a, b in _neighbors(answer, r, c))
                          for r, c in _cells(answer)}, None)


def component_counts(answer: Answer, **_: Any) -> DerivedGrid:
    """Total area of the distinct black components touching each white cell."""
    owner = {p: i for i, group in enumerate(components(answer, 1)) for p in group}
    sizes = [len(group) for group in components(answer, 1)]
    values = {}
    for r, c in _cells(answer):
        if not answer[r][c]:
            total = sum(sizes[i] for i in {owner[p] for p in _neighbors(answer, r, c) if p in owner})
            if total <= 99:
                values[r, c] = total
    return _grid(answer, values, None)


def component_areas(answer: Answer, **_: Any) -> DerivedGrid:
    """Area of the same-color component that contains each cell."""
    values = {p: len(group) for color in (0, 1) for group in components(answer, color) for p in group}
    return _grid(answer, {p: n for p, n in values.items() if n <= 99}, 0)


def run_clues(answer: Answer, **_: Any) -> DerivedGrid:
    """Lengths of the black runs in the ring of eight cells around each white cell."""
    values = {}
    for r, c in _cells(answer):
        if answer[r][c]:
            continue
        ring = [int(0 <= r + dr < len(answer) and 0 <= c + dc < len(answer[0]) and answer[r + dr][c + dc] == 1)
                for dr, dc in OFFSETS]
        if all(ring):
            runs = [8]
        elif not any(ring):
            runs = [0]
        else:
            runs = []
            for i in range(8):
                if ring[i] and not ring[i - 1]:
                    length = 1
                    while ring[(i + length) % 8]:
                        length += 1
                    runs.append(length)
        values[r, c] = tuple(sorted(runs))
    return _grid(answer, values, None)


def endpoint_markers(answer: Answer, **_: Any) -> DerivedGrid:
    """A circle on every white cell with exactly one white neighbour."""
    values = {(r, c): int(not answer[r][c] and sum(not answer[a][b] for a, b in _neighbors(answer, r, c)) == 1)
              for r, c in _cells(answer)}
    return _grid(answer, values, 0, removable=False)


def distinct_numbers(answer: Answer, *, rng: random.Random, **_: Any) -> DerivedGrid:
    """A number in every cell: white cells differ along rows and columns.

    Each black cell repeats a white number from its row or column when one
    exists, so that the numbers alone give a reason to shade it.
    """
    rows, cols = len(answer), len(answer[0])
    size = max(rows, cols)
    if size > 99:
        raise ValueError("Numbers for this board do not fit in 1..99")
    row_order, col_order, symbols = (rng.sample(range(size), size) for _ in range(3))
    grid = [[symbols[(row_order[r] + col_order[c]) % size] + 1 for c in range(cols)] for r in range(rows)]
    for r, c in _cells(answer):
        if answer[r][c]:
            line = [grid[r][b] for b in range(cols) if not answer[r][b]] + [grid[a][c] for a in range(rows) if not answer[a][c]]
            if line:
                grid[r][c] = rng.choice(line)
    return DerivedGrid(tuple(map(tuple, grid)), 0, frozenset())


def one_false_counts(answer: Answer, *, rooms: RoomMap, rng: random.Random, **_: Any) -> DerivedGrid:
    """Four-neighbour black counts on white cells, with one wrong count per room.

    The wrong count is structural: without it the room has no false clue.
    Every room needs a white cell to carry it.
    """
    true_counts = neighbor_counts(answer, diagonal=False)
    values = {p: true_counts.grid[p[0]][p[1]] for p in true_counts.removable}
    liars = set()
    for label in sorted({n for row in rooms for n in row}):
        members = sorted(p for p in values if rooms[p[0]][p[1]] == label)
        if not members:
            raise ValueError("Every room needs a white cell for its false count")
        liar = rng.choice(members)
        degree = len(_neighbors(answer, *liar))
        # Prefer a wrong count the cell could have had; any other value is still false.
        choices = [n for n in range(degree + 1) if n != values[liar]] or [values[liar] + 1]
        values[liar] = rng.choice(choices)
        liars.add(liar)
    grid = _grid(answer, values, None)
    return DerivedGrid(grid.grid, None, grid.removable - liars)


Deriver = Callable[..., DerivedGrid]

# Rule identifier -> (grid parameter name, how to read it off an answer).
DERIVERS: dict[str, tuple[str, Deriver]] = {
    "distinct-white-numbers": ("numbers", distinct_numbers),
    "white-visibility-counts": ("counts", sight_counts),
    "white-island-areas": ("areas", island_areas),
    "white-area-clues": ("areas", white_area_clues),
    "adjacent-black-counts": ("neighbor_counts", neighbor_counts),
    "orthogonal-black-counts": ("orthogonal_counts", orthogonal_counts),
    "adjacent-black-component-sum": ("component_counts", component_counts),
    "component-area-clues": ("component_areas", component_areas),
    "adjacent-black-runs": ("run_clues", run_clues),
    "white-endpoint-markers": ("markers", endpoint_markers),
    "one-false-adjacent-count-per-room": ("neighbor_counts", one_false_counts),
}
