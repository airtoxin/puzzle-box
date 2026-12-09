"""One piece per region, row and column, with no two pieces touching.

The region partition is the puzzle's only clue: it is generated, not entered.
The rules reuse the shading fragments, with a black cell standing for a piece.
"""

from dataclasses import dataclass
from typing import ClassVar, Literal

from puzzle_defs.puzzles.room_fragments import LineBlackCount, RoomBlackCount
from puzzle_defs.puzzles.shading import NonTouchingBlack, ShadingPuzzle, ShadingRecipe
from puzzle_defs.room_layout import RoomMap, room_map
from puzzle_defs.ui import ClueUi, RuleUi, UiChannel, UiRequirements

MIN_SIZE, MAX_SIZE = 4, 9
RegionClueKind = Literal["regions"]
_UI = UiRequirements("rectangular-cells", (UiChannel("answer", "binary-cells"),), MAX_SIZE * MAX_SIZE, MIN_SIZE, MIN_SIZE)


@dataclass(frozen=True)
class RegionLayoutClue:
    """The whole partition of an n x n board into n connected regions."""

    ui: ClassVar[ClueUi] = ClueUi("regions", "色分けした領域",
        UiRequirements("rectangular-cells", (UiChannel("regions", "cell-regions"),), MAX_SIZE * MAX_SIZE, MIN_SIZE, MIN_SIZE))
    rooms: RoomMap

    def __post_init__(self) -> None:
        object.__setattr__(self, "rooms", room_map(self.rooms))


@dataclass(frozen=True)
class RegionPlacementRecipe:
    """An n x n board; every row, column and region holds exactly one piece."""

    ui: ClassVar[UiRequirements] = _UI
    rule_ui: ClassVar[tuple[RuleUi, ...]] = (
        RuleUi("one-per-region", "1つの色に1個", "色分けした各領域に、ちょうど1個のコマを置きます。必須です。",
               requirements=_UI, required=True),
        RuleUi("one-per-line", "各行・各列に1個", "どの行にも、どの列にも、ちょうど1個のコマを置きます。必須です。",
               requirements=_UI, required=True),
        RuleUi("no-touching-pieces", "コマ同士は接しない", "コマ同士は上下左右にも斜めにも隣り合いません。必須です。",
               requirements=_UI, required=True),
    )
    clue_ui: ClassVar[tuple[ClueUi, ...]] = (RegionLayoutClue.ui,)
    rows: int
    cols: int
    clue_kinds: tuple[RegionClueKind, ...] = ("regions",)

    def __post_init__(self) -> None:
        if type(self.rows) is not int or type(self.cols) is not int or self.rows != self.cols:
            raise ValueError("The placement board must be square")
        if not MIN_SIZE <= self.rows <= MAX_SIZE:
            raise ValueError(f"The placement board side must be {MIN_SIZE}..{MAX_SIZE}")
        if self.clue_kinds != ("regions",):
            raise ValueError("The region layout is the only clue kind")

    @property
    def size(self) -> int:
        return self.rows

    def layout(self, clues: list[RegionLayoutClue] | tuple[RegionLayoutClue, ...]) -> RoomMap:
        if len(clues) != 1 or not isinstance(clues[0], RegionLayoutClue):
            raise ValueError("Exactly one region layout is required")
        rooms = room_map(clues[0].rooms, rows=self.rows, cols=self.cols)
        if len({n for row in rooms for n in row}) != self.size:
            raise ValueError("An n x n board needs exactly n regions")
        return rooms

    def shading(self, rooms: RoomMap) -> ShadingRecipe:
        """The equivalent black-cell recipe, with no further cell clues."""
        return ShadingRecipe(self.rows, self.cols,
                             (LineBlackCount(1), RoomBlackCount(rooms, 1), NonTouchingBlack(True)), ("cell",))

    def build_from_clues(self, clues: list[RegionLayoutClue] | tuple[RegionLayoutClue, ...]) -> ShadingPuzzle:
        return self.shading(self.layout(clues)).build_from_clues([])


def placement_ok(rooms: RoomMap, answer: list[list[int]] | tuple[tuple[int, ...], ...]) -> bool:
    """Independent check of a complete 0/1 grid, without a solver model."""
    n = len(rooms)
    pieces = [(r, c) for r in range(n) for c in range(n) if answer[r][c] == 1]
    if (len(pieces) != n or len({r for r, _ in pieces}) != n or len({c for _, c in pieces}) != n
            or len({rooms[r][c] for r, c in pieces}) != n):
        return False
    return all(max(abs(a[0]-b[0]), abs(a[1]-b[1])) > 1 for i, a in enumerate(pieces) for b in pieces[i+1:])
