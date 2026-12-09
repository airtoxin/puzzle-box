"""Closed Web catalog built from declarations on trusted puzzle definitions."""

from dataclasses import asdict, dataclass
from typing import Any, cast

from puzzle_defs import (ShadingRecipe, RegionPlacementRecipe,
                         SlitherlinkRecipe, CellEdgeCountClue, EdgeStateClue, YajilinRecipe)
from puzzle_defs.puzzles.shading import CLUE_UI, ClueKind
from puzzle_defs.puzzles.slitherlink_recipe import LoopClueKind
from puzzle_defs.puzzles.yajilin_recipe import YajilinClueKind
from puzzle_defs.run_clue_layout import RunClueGrid
from puzzle_defs.ui import merge_requirements
from puzzle_defs.room_layout import room_map
from puzzle_defs.run_clue_layout import run_clue_grid
from auto_shading import AUTO, GRID_KINDS, AutoRule, AutoShadingRecipe, grid_json
from shading_recipe import (BUILT_IN_RULE_TYPES, MAX_RECIPE_RULES, shared_rooms, shared_numbers,
                            shared_sight_counts, shared_island_areas, shared_neighbor_counts, shared_component_counts, shared_endpoint_markers, shared_black_runs, shared_component_areas, shared_orthogonal_counts)

FORMAT = "puzzle-box/web-request-v1"
PROFILE_FORMAT = "puzzle-box/web-request-v2"
RULE_TYPES = BUILT_IN_RULE_TYPES
CATALOG = {kind.ui.identifier: kind for kind in RULE_TYPES}
RENDERERS = {"answer": "binary-cells", "givens": "cell-givens",
             "row-counts": "row-counts", "column-counts": "column-counts", "rooms": "cell-regions", "numbers": "cell-numbers",
             "sight-counts": "cell-sight-counts", "island-areas": "cell-island-areas", "neighbor-counts": "cell-neighbor-counts",
             "component-counts": "cell-component-counts", "endpoint-markers": "cell-endpoint-markers", "black-runs": "cell-black-runs",
             "component-areas":"cell-component-areas", "orthogonal-counts":"cell-orthogonal-counts"}
LOOP_RENDERERS = {"answer": "binary-edges", "cell-counts": "cell-edge-counts", "edge-givens": "edge-givens"}
LOOP_CLUES = (CellEdgeCountClue.ui, EdgeStateClue.ui)
REGION_RENDERERS = {"answer": "binary-cells", "regions": "cell-regions"}
COUPLED_RENDERERS = {"answer-cells": "binary-cells", "answer-edges": "binary-edges",
                     "givens": "cell-givens", "edge-givens": "edge-givens"}

# Server-side bindings between a declared channel and its fixed plan data.
# The browser maintains its own capability checks because it can be deployed
# independently. Each extractor still owns its grid's validation and sharing rules.
SHADING_PLAN_GRIDS = (
    ("rooms", "rooms", shared_rooms),
    ("numbers", "numbers", shared_numbers),
    ("sight-counts", "sight_counts", shared_sight_counts),
    ("island-areas", "island_areas", shared_island_areas),
    ("neighbor-counts", "neighbor_counts", shared_neighbor_counts),
    ("component-counts", "component_counts", shared_component_counts),
    ("endpoint-markers", "endpoint_markers", shared_endpoint_markers),
    ("black-runs", "black_run_clues", shared_black_runs),
    ("component-areas", "component_areas", shared_component_areas),
    ("orthogonal-counts", "orthogonal_counts", shared_orthogonal_counts),
)


# Rules that are one constraint under two names, or that can never hold together.
# "when" lists the parameter values for which the entry applies; the browser
# reads the same table to explain the conflict before asking for a plan.
def _conflict(first: str, second: str, message: str, when_first: dict[str, Any] | None = None,
              when_second: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"rules": [{"id": first, "when": when_first or {}}, {"id": second, "when": when_second or {}}],
            "message": message}


_SAME = "は同じ制約です。どちらか一方だけを選んでください。"
CONFLICTS = (
    _conflict("adjacent-black-counts", "one-false-adjacent-count-per-room",
              "「数字の周囲の黒マス数を固定」（上下左右の4マス）と「各部屋の隣接黒数にウソを1つだけ置く」は同じ数字を同じ数え方で読むため、同時に選ぶと必ず解なしになります。どちらか一方だけを選ぶか、斜めの4マスも数えてください。",
              {"diagonal": False}),
    # With eight neighbours the two rules can share typed-in numbers: true
    # for eight, false for four. The generator does not make such numbers.
    _conflict("adjacent-black-counts", "one-false-adjacent-count-per-room",
              "「数字の周囲の黒マス数を固定」と「各部屋の隣接黒数にウソを1つだけ置く」を同時に使うときは、周囲の黒数を手入力してください。おまかせの数字はどちらか一方のルールにしか作れません。",
              {"diagonal": True, "neighbor_counts": "auto"}, {"neighbor_counts": "auto"}),
    _conflict("white-island-areas", "white-area-clues",
              "「白い島の面積を数字に合わせる」は「数字がある白成分の面積を固定」を含みます。どちらか一方だけを選んでください。"),
    *(_conflict("rectangular-components", "nonrectangular-components",
                "同じ色に「長方形にする」と「長方形を禁止」を両方かけると、その色のマスを1つも置けなくなります。対象色を変えるか、一方を外してください。",
                {"black": color}, {"black": color}) for color in (True, False)),
    _conflict("non-touching", "color-component-size", "「黒マスを離す」と「同色の連結成分のサイズを固定（黒・1）」" + _SAME,
              {"diagonal": False}, {"size": 1, "black": True}),
    _conflict("non-touching", "color-degree-range", "「黒マスを離す」と「同色マスの隣接数を制限（黒・0〜0）」" + _SAME,
              {"diagonal": False}, {"minimum": 0, "maximum": 0, "black": True}),
    *(_conflict("color-component-size", "color-degree-range",
                "「同色の連結成分のサイズを固定（1）」と「同色マスの隣接数を制限（0〜0）」" + _SAME,
                {"size": 1, "black": color}, {"minimum": 0, "maximum": 0, "black": color}) for color in (True, False)),
    _conflict("black-dominoes", "color-component-size", "「黒マスを2個ずつにする」と「同色の連結成分のサイズを固定（黒・2）」" + _SAME,
              None, {"size": 2, "black": True}),
    _conflict("no-three-consecutive", "run-length-limit", "「同色の3連続を禁止」と「同色の連続長に上限（2）」" + _SAME,
              None, {"max_length": 2}),
    _conflict("balanced-lines", "line-black-count",
              "「各行・列の白黒を同数にする」は行・列の黒数を決めるため、「各行・列の黒数を固定」と重複するか矛盾します。どちらか一方だけを選んでください。"),
)
# Special cases shown as a preset of the general rule. Their identifiers stay
# valid in requests and files.
PRESETS = (
    {"id": "black-dominoes", "of": "color-component-size", "parameters": {"size": 2, "black": True}},
    {"id": "no-three-consecutive", "of": "run-length-limit", "parameters": {"max_length": 2}},
)
# Grid parameter -> the plan field that carries it to the renderer.
PLAN_FIELDS = {"rooms": "rooms", "numbers": "numbers", "counts": "sight_counts", "areas": "island_areas",
               "neighbor_counts": "neighbor_counts", "component_counts": "component_counts",
               "markers": "endpoint_markers", "run_clues": "black_run_clues",
               "component_areas": "component_areas", "orthogonal_counts": "orthogonal_counts"}


def check_conflicts(rules: list[dict[str, Any]]) -> None:
    chosen = {rule["id"]: rule["parameters"] for rule in rules}
    for conflict in CONFLICTS:
        if all(side["id"] in chosen and all(chosen[side["id"]].get(name) == value and
                                            type(chosen[side["id"]].get(name)) is type(value)
                                            for name, value in side["when"].items())
               for side in conflict["rules"]):
            raise ValueError(conflict["message"])


def shading_plan_grids(recipe: ShadingRecipe, channels: set[str]) -> dict[str, Any]:
    """Export only declared fixed grids; reject missing or undeclared data."""
    result: dict[str, Any] = {}
    for channel, field, extract in SHADING_PLAN_GRIDS:
        grid = extract(recipe)
        if (grid is not None) != (channel in channels):
            raise ValueError(f"Fixed grid and UI channel disagree: {channel}")
        if grid is not None:
            if channel == "black-runs":
                runs = cast(RunClueGrid, grid)
                result[field] = [[list(clue) if clue is not None else None for clue in row] for row in runs]
            else:
                result[field] = [list(row) for row in grid]
    return result


def catalog() -> dict[str, Any]:
    return {"format": "puzzle-box/web-catalog-v1", "request_format": FORMAT,
            "rules": [kind.ui.record() for kind in RULE_TYPES],
            "clues": [asdict(clue) for clue in CLUE_UI], "renderers": RENDERERS,
            "limits": {"max_cells": 100, "max_rules": MAX_RECIPE_RULES, "max_budget_seconds": 30},
            "board": asdict(ShadingRecipe.ui), "profiles": profiles(),
            "conflicts": list(CONFLICTS), "presets": list(PRESETS)}


def profiles() -> list[dict[str, Any]]:
    # Keep the v1 shading catalog/request usable; profile-aware clients use v2.
    return [
        {"id": "shading", "label": "黒白セル", "rules": [kind.ui.record() for kind in RULE_TYPES],
         "clues": [asdict(c) for c in CLUE_UI], "board": asdict(ShadingRecipe.ui),
         "defaults": {"rows": 2, "cols": 3, "rules": ["count", "connected-white"]}},
        {"id": "slitherlink", "label": "スリザーリンクの辺", "rules": [r.record() for r in SlitherlinkRecipe.rule_ui],
         "clues": [asdict(c) for c in LOOP_CLUES], "board": asdict(SlitherlinkRecipe.ui),
         "defaults": {"rows": 2, "cols": 2, "rules": ["single-loop", "loop-length"]}},
        {"id": "coupled", "label": "黒白とセル中心ループ", "rules": [r.record() for r in YajilinRecipe.rule_ui],
         "clues": [asdict(c) for c in YajilinRecipe.clue_ui], "board": asdict(YajilinRecipe.ui),
         "defaults": {"rows": 3, "cols": 3, "rules": [r.identifier for r in YajilinRecipe.rule_ui]}},
        {"id": "regions", "label": "色分け領域に1個ずつ置く", "rules": [r.record() for r in RegionPlacementRecipe.rule_ui],
         "clues": [asdict(c) for c in RegionPlacementRecipe.clue_ui], "board": asdict(RegionPlacementRecipe.ui),
         "defaults": {"rows": 8, "cols": 8, "rules": [r.identifier for r in RegionPlacementRecipe.rule_ui]}},
    ]


def _integer(value: Any, name: str, low: int, high: int) -> int:
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{name} must be an integer in {low}..{high}")
    return value


@dataclass(frozen=True)
class Request:
    recipe: ShadingRecipe | SlitherlinkRecipe | YajilinRecipe | RegionPlacementRecipe | AutoShadingRecipe
    seed: int
    budget: int
    plan: dict[str, Any]


def read_request(data: Any) -> Request:
    if type(data) is dict and data.get("format") == PROFILE_FORMAT:
        if data.get("family") not in ("shading", "slitherlink", "coupled", "regions"):
            raise ValueError("Unsupported puzzle family; mixed families are not supported")
        legacy = {k: v for k, v in data.items() if k != "family"}
        legacy["format"] = FORMAT
        if data["family"] == "shading": request = _read_shading(legacy)
        elif data["family"] == "slitherlink": request = _read_loop(legacy)
        elif data["family"] == "regions": request = _read_regions(legacy)
        else: request = _read_coupled(legacy)
        return Request(request.recipe, request.seed, request.budget,
                       {**request.plan, "format": "puzzle-box/web-plan-v2", "family": data["family"]})
    return _read_shading(data)


def _read_shading(data: Any) -> Request:
    fields = {"format", "rows", "cols", "rules", "clue_kinds", "seed", "budget_seconds"}
    if type(data) is not dict or set(data) != fields or data["format"] != FORMAT:
        raise ValueError("Unsupported request format or missing/unknown fields")
    rows = _integer(data["rows"], "rows", 1, 100)
    cols = _integer(data["cols"], "cols", 1, 100)
    seed = _integer(data["seed"], "seed", 0, 2**31-1)
    budget = _integer(data["budget_seconds"], "budget_seconds", 1, 30)
    raw = data["rules"]
    if type(raw) is not list or len(raw) > MAX_RECIPE_RULES:
        raise ValueError("rules must be an array of at most 8 distinct supported rules")
    rules, seen = [], set()
    requirements = [ShadingRecipe.ui]
    automatic = False
    for item in raw:
        if type(item) is not dict or set(item) != {"id", "parameters"}:
            raise ValueError("Each rule requires exactly id and parameters")
        identifier, params = item["id"], item["parameters"]
        if type(identifier) is not str or identifier not in CATALOG or identifier in seen:
            raise ValueError("Unknown or duplicate rule ID; custom Python and imports are not supported")
        kind = CATALOG[identifier]
        if type(params) is not dict or set(params) != {p.name for p in kind.ui.parameters}:
            raise ValueError(f"Invalid parameters for {identifier}")
        for parameter in kind.ui.parameters:
            value = params[parameter.name]
            if parameter.kind in GRID_KINDS and type(value) is str and value == AUTO:
                automatic = True  # Made by the generator; see auto_shading.
            else:
                parameter.validate(value, area=rows*cols, rows=rows, cols=cols)
        rules.append(AutoRule(kind, params))
        requirements.append(kind.ui.requirements)
        seen.add(identifier)
    check_conflicts(raw)
    hints = data["clue_kinds"]
    supported_hints = {item.identifier: item for item in CLUE_UI}
    if (type(hints) is not list or len(hints) > 3 or any(type(h) is not str or h not in supported_hints for h in hints)
            or len(set(hints)) != len(hints)):
        raise ValueError("clue_kinds must be an array of distinct supported hints")
    requirements.extend(supported_hints[h].requirements for h in hints)
    merged = merge_requirements(requirements, supported=RENDERERS)
    if rows * cols > merged.max_cells:
        raise ValueError(f"The combined UI supports at most {merged.max_cells} cells")
    plan = {"format": "puzzle-box/web-plan-v1", "rows": rows, "cols": cols,
            "requirements": asdict(merged), "rules": raw, "clue_kinds": hints}
    kinds: tuple[ClueKind, ...] = tuple(cast(ClueKind, h) for h in hints)
    if automatic:
        template = AutoShadingRecipe(rows, cols, tuple(rules), kinds)
        for rule in rules:
            if not rule.auto_names():
                rule.build({})  # Validate typed-in rules now, as the plain path does.
        plan.update(_typed_grids(template))
        return Request(template, seed, budget, plan)
    recipe = ShadingRecipe(rows, cols, tuple(rule.build({}) for rule in rules), kinds)
    plan.update(shading_plan_grids(recipe, {channel.name for channel in merged.channels}))
    return Request(recipe, seed, budget, plan)


def _typed_grids(template: AutoShadingRecipe) -> dict[str, Any]:
    """Typed-in grids of a partly automatic request, for the preview."""
    result: dict[str, Any] = {}
    for rule in template.rules:
        for name, value in rule.parameters.items():
            if name not in PLAN_FIELDS or name in rule.auto_names():
                continue
            if name == "rooms":
                value = grid_json(room_map(value, rows=template.rows, cols=template.cols))
            elif name == "run_clues":
                value = grid_json(run_clue_grid(value, rows=template.rows, cols=template.cols))
            field = PLAN_FIELDS[name]
            if result.setdefault(field, value) != value:
                raise ValueError(f"Rules must share the same {name}")
    return result


def _read_loop(data: Any) -> Request:
    fields = {"format", "rows", "cols", "rules", "clue_kinds", "seed", "budget_seconds"}
    if type(data) is not dict or set(data) != fields or data["format"] != FORMAT:
        raise ValueError("Unsupported request format or missing/unknown fields")
    rows, cols = _integer(data["rows"], "rows", 1, 4), _integer(data["cols"], "cols", 1, 4)
    seed = _integer(data["seed"], "seed", 0, 2**31-1)
    budget = _integer(data["budget_seconds"], "budget_seconds", 1, 30)
    rules = {r.identifier: r for r in SlitherlinkRecipe.rule_ui}
    raw, seen, length = data["rules"], set(), None
    requirements = [SlitherlinkRecipe.ui]
    if type(raw) is not list or len(raw) > len(rules):
        raise ValueError("rules must be an array of supported loop rules")
    for item in raw:
        if type(item) is not dict or set(item) != {"id", "parameters"}:
            raise ValueError("Each rule requires exactly id and parameters")
        identifier, params = item["id"], item["parameters"]
        if type(identifier) is not str or identifier not in rules or identifier in seen:
            raise ValueError("Unknown or duplicate loop rule; mixed families are not supported")
        rule = rules[identifier]
        if type(params) is not dict or set(params) != {p.name for p in rule.parameters}:
            raise ValueError(f"Invalid parameters for {identifier}")
        for parameter in rule.parameters:
            parameter.validate(params[parameter.name], area=rows*cols, edges=2*rows*cols+rows+cols)
        if identifier == "loop-length": length = params["length"]
        seen.add(identifier); requirements.append(rule.requirements)
    if any(r.required and r.identifier not in seen for r in rules.values()):
        raise ValueError("The nonempty single-loop rule is required")
    hints = data["clue_kinds"]
    hint_ui = {c.identifier: c for c in LOOP_CLUES}
    if (type(hints) is not list or len(hints) > 2
            or any(type(h) is not str or h not in hint_ui for h in hints) or len(set(hints)) != len(hints)):
        raise ValueError("clue_kinds must be distinct supported loop hints")
    requirements.extend(hint_ui[h].requirements for h in hints)
    merged = merge_requirements(requirements, supported=LOOP_RENDERERS)
    if rows*cols > merged.max_cells:
        raise ValueError(f"The combined UI supports at most {merged.max_cells} cells")
    recipe = SlitherlinkRecipe(rows, cols, length, tuple(cast(LoopClueKind, h) for h in hints))
    return Request(recipe, seed, budget, {"rows": rows, "cols": cols, "requirements": asdict(merged),
                                         "rules": raw, "clue_kinds": hints})


def _read_coupled(data: Any) -> Request:
    fields = {"format", "rows", "cols", "rules", "clue_kinds", "seed", "budget_seconds"}
    if type(data) is not dict or set(data) != fields or data["format"] != FORMAT:
        raise ValueError("Unsupported request format or missing/unknown fields")
    rows, cols = _integer(data["rows"], "rows", 2, 9), _integer(data["cols"], "cols", 2, 9)
    seed, budget = _integer(data["seed"], "seed", 0, 2**31-1), _integer(data["budget_seconds"], "budget_seconds", 1, 30)
    declarations = {r.identifier: r for r in YajilinRecipe.rule_ui}
    raw, seen = data["rules"], set()
    requirements = [YajilinRecipe.ui]
    if type(raw) is not list or len(raw) != len(declarations):
        raise ValueError("This coupled profile requires all three declared rules")
    for item in raw:
        if type(item) is not dict or set(item) != {"id", "parameters"}:
            raise ValueError("Each rule requires exactly id and parameters")
        identifier, params = item["id"], item["parameters"]
        if type(identifier) is not str or identifier not in declarations or identifier in seen:
            raise ValueError("Unknown or duplicate coupled rule")
        if type(params) is not dict or params:
            raise ValueError("Coupled rules have no configurable parameters in this profile")
        seen.add(identifier); requirements.append(declarations[identifier].requirements)
    hints, hint_ui = data["clue_kinds"], {c.identifier: c for c in YajilinRecipe.clue_ui}
    if (type(hints) is not list or len(hints) > 2
            or any(type(h) is not str or h not in hint_ui for h in hints) or len(set(hints)) != len(hints)):
        raise ValueError("This coupled profile supports distinct black and edge hints only")
    requirements.extend(hint_ui[h].requirements for h in hints)
    merged = merge_requirements(requirements, supported=COUPLED_RENDERERS, supported_topology=YajilinRecipe.ui.topology)
    if rows*cols > merged.max_cells or rows < merged.min_rows or cols < merged.min_cols:
        raise ValueError("The coupled UI needs both dimensions >=2 and at most 9 cells")
    recipe = YajilinRecipe(rows, cols, clue_kinds=tuple(cast(YajilinClueKind, h) for h in hints))
    return Request(recipe, seed, budget, {"rows": rows, "cols": cols, "requirements": asdict(merged),
                                        "rules": raw, "clue_kinds": hints})


def _read_regions(data: Any) -> Request:
    fields = {"format", "rows", "cols", "rules", "clue_kinds", "seed", "budget_seconds"}
    if type(data) is not dict or set(data) != fields or data["format"] != FORMAT:
        raise ValueError("Unsupported request format or missing/unknown fields")
    rows, cols = _integer(data["rows"], "rows", 4, 9), _integer(data["cols"], "cols", 4, 9)
    if rows != cols:
        raise ValueError("The region placement board must be square")
    seed, budget = _integer(data["seed"], "seed", 0, 2**31-1), _integer(data["budget_seconds"], "budget_seconds", 1, 30)
    declarations = {r.identifier: r for r in RegionPlacementRecipe.rule_ui}
    raw, seen = data["rules"], set()
    requirements = [RegionPlacementRecipe.ui]
    if type(raw) is not list or len(raw) != len(declarations):
        raise ValueError("This placement profile requires all of its declared rules")
    for item in raw:
        if type(item) is not dict or set(item) != {"id", "parameters"}:
            raise ValueError("Each rule requires exactly id and parameters")
        identifier, params = item["id"], item["parameters"]
        if type(identifier) is not str or identifier not in declarations or identifier in seen:
            raise ValueError("Unknown or duplicate placement rule")
        if type(params) is not dict or params:
            raise ValueError("Placement rules have no configurable parameters")
        seen.add(identifier); requirements.append(declarations[identifier].requirements)
    hints, hint_ui = data["clue_kinds"], {c.identifier: c for c in RegionPlacementRecipe.clue_ui}
    if type(hints) is not list or hints != ["regions"]:
        raise ValueError("The region layout is the only, required hint")
    requirements.extend(hint_ui[h].requirements for h in hints)
    merged = merge_requirements(requirements, supported=REGION_RENDERERS)
    recipe = RegionPlacementRecipe(rows, cols)
    return Request(recipe, seed, budget, {"rows": rows, "cols": cols, "requirements": asdict(merged),
                                         "rules": raw, "clue_kinds": hints})
