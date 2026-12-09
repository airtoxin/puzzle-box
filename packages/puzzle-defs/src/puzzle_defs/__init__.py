from puzzle_defs.polyomino import (
    Placement,
    Polyomino,
    all_adjacent_different_shape,
    different_shape_across,
    enumerate_placements,
    no_boundary_cross,
    polyomino,
    same_shape_across,
)
from puzzle_defs.puzzles import (
    HitoriPuzzle,
    NurikabePuzzle,
    ShikakuPuzzle,
    SlitherlinkPuzzle,
    SudokuPuzzle,
    TentsPuzzle,
    TilingPuzzle,
    YajilinPuzzle,
)
from puzzle_defs.puzzles.slitherlink_recipe import CellEdgeCountClue, EdgeStateClue, SlitherlinkRecipe
from puzzle_defs.puzzles.yajilin_recipe import ArrowCountClue, ArrowSite, BlackCellClue, YajilinAnswer, YajilinRecipe
from puzzle_defs.regions import (
    Region,
    enumerate_connected_regions,
    enumerate_rectangles,
    filter_number_equals_area,
    filter_one_number_per_region,
    filter_same_number_combination,
)
from puzzle_defs.shikaku import ShikakuRect, enumerate_shikaku_rectangles
from puzzle_defs.puzzles.shading import (
    BlackCount, ConnectedWhite, NonTouchingBlack, NoWhite2x2,
    ColumnCountClue, RowCountClue, ShadingPuzzle, ShadingRecipe, ShadingRule,
)
from puzzle_defs.puzzles.shading_fragments import (
    BalancedLines, BlackDominoes, ConnectedBlack, DistinctLines, NoBlack2x2, NoThreeConsecutive, RunLengthLimit,
)
from puzzle_defs.puzzles.region_placement import RegionLayoutClue, RegionPlacementRecipe
from puzzle_defs.puzzles.room_fragments import RoomBlackCount, RoomConnectedBlack, LineBlackCount, NoWhiteAcrossThreeRooms, RoomRotationalSymmetry
from puzzle_defs.puzzles.component_shapes import RectangularComponents, NonRectangularComponents
from puzzle_defs.puzzles.number_fragments import DistinctWhiteNumbers
from puzzle_defs.puzzles.component_size import ColorComponentSize
from puzzle_defs.puzzles.room_shapes import NoTouchingEqualTetrominoes
from puzzle_defs.puzzles.white_visibility import WhiteVisibilityCounts
from puzzle_defs.puzzles.component_border import ComponentsTouchBorder
from puzzle_defs.puzzles.white_island_areas import WhiteIslandAreas, WhiteAreaClues
from puzzle_defs.puzzles.adjacent_black_counts import AdjacentBlackCounts
from puzzle_defs.puzzles.cell_path_fragments import ColorDegreeRange, ColorEndpointCount
from puzzle_defs.puzzles.adjacent_black_component_sum import AdjacentBlackComponentSum
from puzzle_defs.puzzles.room_uniform_forest import UniformRooms, AcyclicColor
from puzzle_defs.puzzles.corner_connected_color import CornerConnectedColor
from puzzle_defs.puzzles.white_endpoint_markers import WhiteEndpointMarkers
from puzzle_defs.puzzles.numbered_white_endpoints import numbered_white_endpoints
from puzzle_defs.puzzles.adjacent_black_runs import AdjacentBlackRuns
from puzzle_defs.puzzles.room_fill_levels import RoomFillLevels
from puzzle_defs.puzzles.room_neighbors import NoColorAcrossRooms, AdjacentRoomCountsDiffer
from puzzle_defs.puzzles.room_components import RoomComponentCount, EqualRoomComponentSizes
from puzzle_defs.puzzles.component_area_clues import ComponentAreaClues
from puzzle_defs.puzzles.corner_linked_components import CornerLinkedComponents
from puzzle_defs.puzzles.one_false_neighbor_count import OneFalseAdjacentCountPerRoom
from puzzle_defs.puzzles.directional_majority import DirectionalRunLimit, RoomMajorityCount
from puzzle_defs.puzzles.orthogonal_black_counts import OrthogonalBlackCounts
from puzzle_defs.puzzles.diagonal_run_limit import DiagonalRunLimit
from puzzle_defs.puzzles.unequal_corner_sizes import UnequalCornerComponentSizes

__all__ = [
    "UnequalCornerComponentSizes",
    "DiagonalRunLimit",
    "AdjacentBlackRuns",
    "RoomFillLevels",
    "NoColorAcrossRooms",
    "AdjacentRoomCountsDiffer",
    "RoomComponentCount",
    "EqualRoomComponentSizes",
    "ComponentAreaClues",
    "CornerLinkedComponents",
    "OneFalseAdjacentCountPerRoom",
    "DirectionalRunLimit",
    "RoomMajorityCount",
    "OrthogonalBlackCounts",
    "numbered_white_endpoints",
    "WhiteEndpointMarkers",
    "WhiteAreaClues",
    "CornerConnectedColor",
    "UniformRooms",
    "AcyclicColor",
    "AdjacentBlackComponentSum",
    "ColorDegreeRange",
    "ColorEndpointCount",
    "AdjacentBlackCounts",
    "WhiteIslandAreas",
    "ComponentsTouchBorder",
    "WhiteVisibilityCounts",
    "NoTouchingEqualTetrominoes",
    "ColorComponentSize",
    "RoomRotationalSymmetry",
    "RunLengthLimit",
    "DistinctWhiteNumbers",
    "NoWhiteAcrossThreeRooms",
    "RectangularComponents",
    "NonRectangularComponents",
    "RoomBlackCount",
    "RoomConnectedBlack",
    "LineBlackCount",
    "BalancedLines",
    "BlackDominoes",
    "ConnectedBlack",
    "DistinctLines",
    "NoBlack2x2",
    "NoThreeConsecutive",
    "BlackCount",
    "ConnectedWhite",
    "NonTouchingBlack",
    "NoWhite2x2",
    "ColumnCountClue",
    "RowCountClue",
    "ShadingPuzzle",
    "ShadingRecipe",
    "ShadingRule",
    "HitoriPuzzle",
    "NurikabePuzzle",
    "Placement",
    "Polyomino",
    "Region",
    "ShikakuPuzzle",
    "ShikakuRect",
    "SlitherlinkPuzzle",
    "SlitherlinkRecipe",
    "CellEdgeCountClue",
    "EdgeStateClue",
    "SudokuPuzzle",
    "TentsPuzzle",
    "TilingPuzzle",
    "YajilinPuzzle",
    "YajilinRecipe",
    "RegionLayoutClue",
    "RegionPlacementRecipe",
    "YajilinAnswer",
    "ArrowSite",
    "ArrowCountClue",
    "BlackCellClue",
    "all_adjacent_different_shape",
    "different_shape_across",
    "enumerate_connected_regions",
    "enumerate_placements",
    "enumerate_rectangles",
    "enumerate_shikaku_rectangles",
    "filter_number_equals_area",
    "filter_one_number_per_region",
    "filter_same_number_combination",
    "no_boundary_cross",
    "polyomino",
    "same_shape_across",
]
