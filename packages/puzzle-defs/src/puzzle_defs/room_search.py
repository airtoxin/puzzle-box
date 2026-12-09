"""Decide a room layout together with the shading, in one solver model.

Fixed-room rules take a RoomMap. Here room membership is a set of solver
variables, so the layout and a shading that satisfies the room rules are found
together. The layout found this way is then used as an ordinary fixed RoomMap.

Rules without an encoding here are listed in DEFERRED_ROOM_RULES. The caller
applies those to the layout afterwards with their fixed-room definition.
"""

from collections.abc import Callable
from dataclasses import dataclass
import random
from typing import Any

from puzzle import Cell, Puzzle, Solution, SquareGrid, Var, VarMap, at_least_one, connected, sum_expr
from puzzle.expr import BoolExpr
from puzzle_defs.room_layout import RoomMap, room_map

Literal = Var | BoolExpr


@dataclass(frozen=True)
class RoomPlan:
    """How many rooms to look for and where each one starts.

    An anchor belongs to its room, and a room only reaches cells within
    reach steps of its anchor. This keeps the model small and the rooms
    compact; it is a search choice, so an infeasible plan proves nothing
    about other layouts.
    """
    anchors: tuple[Cell, ...]
    reach: int
    min_size: int
    max_size: int


def plan_rooms(board: SquareGrid, count: int, rng: random.Random, *, min_size: int = 1,
               max_size: int | None = None) -> RoomPlan:
    cells = board.cells
    count = max(1, min(count, len(cells)))
    anchors = [rng.choice(cells)]
    def distance(a: Cell, b: Cell) -> int:
        return abs(a.row - b.row) + abs(a.col - b.col)
    while len(anchors) < count:
        # Spread the anchors, with some variety among the farthest cells.
        free = sorted((c for c in cells if c not in anchors),
                      key=lambda c: (-min(distance(c, a) for a in anchors), c))
        anchors.append(rng.choice(free[:3]))
    farthest = max(min(distance(c, a) for a in anchors) for c in cells)
    limit = len(cells) if max_size is None else max_size
    return RoomPlan(tuple(anchors), max(2, farthest + 1, min_size - 1), min(min_size, len(cells)), limit)


class RoomVars:
    """Membership variables for connected rooms that partition the board."""

    def __init__(self, puzzle: Puzzle, board: SquareGrid, black: VarMap, plan: RoomPlan) -> None:
        self.puzzle, self.board, self.black, self.plan = puzzle, board, black, plan
        self.labels = range(len(plan.anchors))
        self.cells: list[list[Cell]] = [
            [c for c in board.cells if abs(c.row - a.row) + abs(c.col - a.col) <= plan.reach] for a in plan.anchors]
        keys = [(k, c) for k in self.labels for c in self.cells[k]]
        self._member = puzzle.bool_var_map("room_member", keys)
        self._known = set(keys)
        self._same: dict[tuple[Cell, Cell], Var] = {}
        self._products: dict[tuple[int, Cell, bool], Var] = {}
        self._serial = 0
        for cell in board.cells:
            puzzle.add(sum_expr(self._member[k, cell] for k in self.labels if (k, cell) in self._known) == 1)
        for k in self.labels:
            members = [self._member[k, c] for c in self.cells[k]]
            puzzle.add(self._member[k, plan.anchors[k]] == 1)
            puzzle.add(connected(self.cells[k], lambda c, k=k: self._member[k, c]))
            puzzle.add(sum_expr(members) >= plan.min_size)
            puzzle.add(sum_expr(members) <= plan.max_size)

    def member(self, k: int, cell: Cell) -> Var | None:
        return self._member[k, cell] if (k, cell) in self._known else None

    def _bool(self, name: str) -> Var:
        self._serial += 1
        key = f"{name}_{self._serial}"
        return self.puzzle.bool_var_map("room_aux", [key])[key]

    def same(self, a: Cell, b: Cell) -> Var:
        """True exactly when two cells are in the same room."""
        key = (min(a, b), max(a, b))
        if key not in self._same:
            same = self._bool("same")
            for k in self.labels:
                first, second = self.member(k, a), self.member(k, b)
                if first is not None and second is not None:
                    self.puzzle.add(sum_expr([same, ~first, ~second]) >= 1)
                for here, there in ((first, second), (second, first)):
                    if here is not None:
                        self.puzzle.add(sum_expr([~same, ~here] + ([there] if there is not None else [])) >= 1)
            self._same[key] = same
        return self._same[key]

    def colored(self, k: int, cell: Cell, black: bool = True) -> Var:
        """True exactly when the cell is in room k and has the given color."""
        key = (k, cell, black)
        if key not in self._products:
            member = self._member[k, cell]
            color, other = self.color(cell, black)
            both = self._bool("in_room")
            self.puzzle.add(sum_expr([~both, member]) >= 1)
            self.puzzle.add(sum_expr([~both, color]) >= 1)
            self.puzzle.add(sum_expr([both, ~member, other]) >= 1)
            self._products[key] = both
        return self._products[key]

    def color(self, cell: Cell, black: bool = True) -> tuple[Literal, Literal]:
        """The literal for "this cell has the color", and its negation."""
        var = self.black[cell]
        return (var, ~var) if black else (~var, var)

    def layout(self, solution: Solution) -> RoomMap:
        rows, cols = len(self.board.rows()), len(self.board.cols())
        grid = [[-1] * cols for _ in range(rows)]
        for k in self.labels:
            for cell in self.cells[k]:
                if solution.value(self._member[k, cell]):
                    grid[cell.row][cell.col] = k
        return room_map(grid, rows=rows, cols=cols)


def _black_count(rooms: RoomVars, *, count: int) -> None:
    for k in rooms.labels:
        rooms.puzzle.add(sum_expr(rooms.colored(k, c) for c in rooms.cells[k]) == count)


def _connected_black(rooms: RoomVars, *, nonempty: bool) -> None:
    for k in rooms.labels:
        rooms.puzzle.add(connected(rooms.cells[k], lambda c, k=k: rooms.colored(k, c)))
        if nonempty:
            rooms.puzzle.add(at_least_one(rooms.colored(k, c) for c in rooms.cells[k]))


def _uniform(rooms: RoomVars) -> None:
    # Rooms are connected, so equal colors across every inner edge suffice.
    for a, b in rooms.board.adjacent_cell_pairs():
        same = rooms.same(a, b)
        rooms.puzzle.add(sum_expr([~same, rooms.black[a], ~rooms.black[b]]) >= 1)
        rooms.puzzle.add(sum_expr([~same, ~rooms.black[a], rooms.black[b]]) >= 1)


def _no_color_across(rooms: RoomVars, *, black: bool) -> None:
    for a, b in rooms.board.adjacent_cell_pairs():
        rooms.puzzle.add(sum_expr([rooms.same(a, b), rooms.color(a, black)[1], rooms.color(b, black)[1]]) >= 1)


def _counts(rooms: RoomVars, name: str, black: bool) -> VarMap:
    totals = rooms.puzzle.int_var_map(name, list(rooms.labels), 0, len(rooms.board.cells))
    for k in rooms.labels:
        rooms.puzzle.add(sum_expr(rooms.colored(k, c, black) for c in rooms.cells[k]) == totals[k])
    return totals


def _majority(rooms: RoomVars, *, count: int) -> None:
    blacks, whites = _counts(rooms, "room_blacks", True), _counts(rooms, "room_whites", False)
    for k in rooms.labels:
        rooms.puzzle.add(sum_expr([blacks[k]]) <= count)
        rooms.puzzle.add(sum_expr([whites[k]]) <= count)
        rooms.puzzle.add(sum_expr([blacks[k] == count, whites[k] == count]) >= 1)


def _adjacent_counts_differ(rooms: RoomVars, *, black: bool) -> None:
    totals = _counts(rooms, "room_total", black)
    area = len(rooms.board.cells)
    own = rooms.puzzle.int_var_map("cell_room_total", rooms.board.cells, 0, area)
    for k in rooms.labels:
        for cell in rooms.cells[k]:
            member = rooms.member(k, cell)
            assert member is not None
            rooms.puzzle.add(sum_expr([~member, own[cell] == totals[k]]) >= 1)
    for a, b in rooms.board.adjacent_cell_pairs():
        rooms.puzzle.add(sum_expr([rooms.same(a, b), own[a] != own[b]]) >= 1)


def _fill_levels(rooms: RoomVars, *, black: bool) -> None:
    height = len(rooms.board.rows())
    for k in rooms.labels:
        level = rooms.puzzle.bool_var_map(f"room_level_{k}", list(range(height)))
        for cell in rooms.cells[k]:
            member = rooms.member(k, cell)
            assert member is not None
            color, other = rooms.color(cell, black)
            rooms.puzzle.add(sum_expr([~member, other, level[cell.row]]) >= 1)
            rooms.puzzle.add(sum_expr([~member, color, ~level[cell.row]]) >= 1)
        # A connected room occupies consecutive rows; rows outside it are free.
        for row in range(height - 1):
            rooms.puzzle.add(sum_expr([~level[row], level[row + 1]]) >= 1)


def _no_white_across_three(rooms: RoomVars) -> None:
    for line in rooms.board.rows() + rooms.board.cols():
        for first in range(len(line) - 1):
            for second in range(first + 1, len(line) - 1):
                rooms.puzzle.add(sum_expr(
                    [rooms.same(line[first], line[first + 1]), rooms.same(line[second], line[second + 1])]
                    + [rooms.black[c] for c in line[first:second + 2]]) >= 1)


def _white_in_every_room(rooms: RoomVars) -> None:
    # One false count per room needs a white, numbered cell in each room.
    for k in rooms.labels:
        rooms.puzzle.add(at_least_one(rooms.colored(k, c, False) for c in rooms.cells[k]))


def _rotational_symmetry(rooms: RoomVars) -> None:
    """Black cells of each room map onto each other about its bounding-box centre."""
    height, width = len(rooms.board.rows()), len(rooms.board.cols())
    for k in rooms.labels:
        cells = rooms.cells[k]
        used_rows, used_cols = sorted({c.row for c in cells}), sorted({c.col for c in cells})
        row_has = rooms.puzzle.bool_var_map(f"room_row_{k}", used_rows)
        col_has = rooms.puzzle.bool_var_map(f"room_col_{k}", used_cols)
        for has, used, of in ((row_has, used_rows, lambda c: c.row), (col_has, used_cols, lambda c: c.col)):
            for line in used:
                members = [rooms.member(k, c) for c in cells if of(c) == line]
                rooms.puzzle.add(sum_expr([~has[line]] + [m for m in members if m is not None]) >= 1)
                for m in members:
                    if m is not None:
                        rooms.puzzle.add(sum_expr([has[line], ~m]) >= 1)
        # Twice the centre: the sum of the first and last used row (and column).
        centres = [(r, c) for r in range(2 * used_rows[0], 2 * used_rows[-1] + 1)
                   for c in range(2 * used_cols[0], 2 * used_cols[-1] + 1)]
        centre = rooms.puzzle.bool_var_map(f"room_centre_{k}", centres)
        rooms.puzzle.add(sum_expr(centre[s] for s in centres) == 1)
        in_reach = set(cells)
        for s in centres:
            # A connected room uses consecutive rows, so the used rows mirror
            # about the centre exactly when their first and last row sum to it.
            for has, used, total in ((row_has, used_rows, s[0]), (col_has, used_cols, s[1])):
                for line in used:
                    mirror = total - line
                    if mirror not in has:
                        rooms.puzzle.add(sum_expr([~centre[s], ~has[line]]) >= 1)
                    elif line < mirror:
                        rooms.puzzle.add(sum_expr([~centre[s], ~has[line], has[mirror]]) >= 1)
                        rooms.puzzle.add(sum_expr([~centre[s], has[line], ~has[mirror]]) >= 1)
            for cell in cells:
                image = Cell(s[0] - cell.row, s[1] - cell.col)
                inside = image in in_reach and 0 <= image.row < height and 0 <= image.col < width
                rooms.puzzle.add(sum_expr([~centre[s], ~rooms.colored(k, cell)]
                                          + ([rooms.colored(k, image)] if inside else [])) >= 1)


# Rule identifier -> encoding over variable rooms, taking the rule's scalar parameters.
JOINT_ROOM_RULES: dict[str, Callable[..., None]] = {
    "room-black-count": _black_count,
    "room-connected-black": _connected_black,
    "uniform-rooms": _uniform,
    "no-color-across-rooms": _no_color_across,
    "room-majority-count": _majority,
    "adjacent-room-counts-differ": _adjacent_counts_differ,
    "room-fill-levels": _fill_levels,
    "no-white-across-three-rooms": _no_white_across_three,
    "one-false-adjacent-count-per-room": _white_in_every_room,
    "room-rotational-symmetry": _rotational_symmetry,
}
# Applied to the found layout afterwards, with their fixed-room definition.
DEFERRED_ROOM_RULES = frozenset({"no-touching-equal-tetrominoes",
                                 "room-component-count", "equal-room-component-sizes"})


def add_room_rule(rooms: RoomVars, identifier: str, parameters: dict[str, Any]) -> None:
    JOINT_ROOM_RULES[identifier](rooms, **parameters)
