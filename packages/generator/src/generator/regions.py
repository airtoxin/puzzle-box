"""Generate region layouts for one-piece-per-region placement puzzles.

The layout is the clue. A random non-touching placement is chosen first, then
regions grow from its pieces. While the layout admits another placement, a cell
that the other placement uses is moved to a neighbouring region, which rules
that placement out. A small backtracking count decides uniqueness; it is
independent of the CP-SAT model that the caller uses to confirm the result.
"""

from dataclasses import dataclass
import random
import time

Layout = tuple[tuple[int, ...], ...]
Placement = tuple[int, ...]  # column of the piece in each row


@dataclass(frozen=True)
class RegionLayoutResult:
    status: str  # "ok" or "search_exhausted"
    rooms: Layout | None = None
    placement: Placement | None = None
    attempts: int = 0


def placements(rooms: Layout, limit: int = 2) -> list[Placement]:
    """Up to limit placements with one piece per row, column and region, none touching."""
    n = len(rooms)
    found: list[Placement] = []
    columns: list[int] = []
    used_cols: set[int] = set()
    used_rooms: set[int] = set()

    def search(row: int) -> bool:
        if row == n:
            found.append(tuple(columns))
            return len(found) >= limit
        for c in range(n):
            room = rooms[row][c]
            if c in used_cols or room in used_rooms or (columns and abs(columns[-1] - c) <= 1):
                continue
            columns.append(c); used_cols.add(c); used_rooms.add(room)
            done = search(row + 1)
            columns.pop(); used_cols.discard(c); used_rooms.discard(room)
            if done:
                return True
        return False

    search(0)
    return found


def random_placement(n: int, rng: random.Random) -> Placement | None:
    """A uniformly shuffled search for a non-touching permutation."""
    columns: list[int] = []

    def search(row: int) -> bool:
        if row == n:
            return True
        order = [c for c in range(n) if c not in columns and not (columns and abs(columns[-1] - c) <= 1)]
        rng.shuffle(order)
        for c in order:
            columns.append(c)
            if search(row + 1):
                return True
            columns.pop()
        return False

    return tuple(columns) if search(0) else None


def _neighbors(n: int, r: int, c: int) -> list[tuple[int, int]]:
    return [(r + dr, c + dc) for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)) if 0 <= r + dr < n and 0 <= c + dc < n]


def grow_regions(n: int, placement: Placement, rng: random.Random) -> list[list[int]]:
    """Grow one connected region from each piece until the board is covered.

    Each step picks a region uniformly, not a frontier cell, so large regions
    do not grow faster than small ones and the sizes stay comparable.
    """
    rooms = [[-1] * n for _ in range(n)]
    members: list[list[tuple[int, int]]] = [[(r, c)] for r, c in enumerate(placement)]
    for r, c in enumerate(placement):
        rooms[r][c] = r
    open_regions = set(range(n))
    while open_regions:
        label = rng.choice(sorted(open_regions))
        free = sorted({(a, b) for r, c in members[label] for a, b in _neighbors(n, r, c) if rooms[a][b] == -1})
        if not free:
            open_regions.discard(label)
            continue
        a, b = rng.choice(free)
        rooms[a][b] = label
        members[label].append((a, b))
    return rooms


def _connected_without(rooms: list[list[int]], cell: tuple[int, int]) -> bool:
    n, label = len(rooms), rooms[cell[0]][cell[1]]
    cells = {(r, c) for r in range(n) for c in range(n) if rooms[r][c] == label and (r, c) != cell}
    if not cells:
        return False
    todo, seen = [next(iter(cells))], set()
    while todo:
        p = todo.pop()
        if p in seen:
            continue
        seen.add(p)
        todo.extend(q for q in _neighbors(n, *p) if q in cells)
    return seen == cells


def _moves(rooms: list[list[int]], pieces: set[tuple[int, int]],
           cells: list[tuple[int, int]]) -> list[tuple[int, int, int]]:
    """Cells that can join a neighbouring region, keeping every region connected."""
    n, moves = len(rooms), set()
    for r, c in cells:
        if (r, c) in pieces or not _connected_without(rooms, (r, c)):
            continue
        moves.update((r, c, rooms[a][b]) for a, b in _neighbors(n, r, c) if rooms[a][b] != rooms[r][c])
    return sorted(moves)


def canonical(rooms: list[list[int]]) -> Layout:
    labels: dict[int, int] = {}
    return tuple(tuple(labels.setdefault(v, len(labels)) for v in row) for row in rooms)


def generate_region_layout(n: int, *, seed: int = 0, budget: float = 10,
                           max_attempts: int = 200, max_moves: int = 4 * 81) -> RegionLayoutResult:
    """Find a layout whose only valid placement is the planted one."""
    if not 4 <= n <= 9:
        raise ValueError("Region layouts support 4..9 rows")
    rng = random.Random(seed)
    deadline = time.monotonic() + budget
    for attempt in range(1, max_attempts + 1):
        placement = random_placement(n, rng)
        if placement is None:
            break
        rooms = grow_regions(n, placement, rng)
        pieces = {(r, c) for r, c in enumerate(placement)}
        for _ in range(max_moves):
            if time.monotonic() > deadline:
                return RegionLayoutResult("search_exhausted", attempts=attempt)
            found = placements(canonical(rooms), 2)
            others = [p for p in found if p != placement]
            if not others:
                assert found == [placement]
                return RegionLayoutResult("ok", canonical(rooms), placement, attempt)
            # Moving any cell of the other placement into a neighbouring region
            # gives that region two of its pieces, so it is no longer valid.
            moves = _moves(rooms, pieces, list(enumerate(others[0])))
            if not moves:
                # Every cell of that placement is inside its region or holds it
                # together. Reshape a random border instead and look again.
                moves = _moves(rooms, pieces, [(r, c) for r in range(n) for c in range(n)])
            if not moves:
                break
            r, c, label = rng.choice(moves)
            rooms[r][c] = label
    return RegionLayoutResult("search_exhausted", attempts=max_attempts)
