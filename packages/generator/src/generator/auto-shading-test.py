"""Rooms and numbers made by the generator, checked against independent readers."""
from copy import deepcopy
import importlib
from pathlib import Path
import random

import pytest
from puzzle import Cell, square_grid
from puzzle_defs import ShadingPuzzle, ShadingRecipe
from puzzle_defs.derived_clues import DERIVERS
from puzzle_defs.room_search import JOINT_ROOM_RULES, RoomVars, add_room_rule, plan_rooms

with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(Path(__file__).resolve().parents[4] / 'examples'))
    auto = importlib.import_module('auto_shading')
    catalog = importlib.import_module('web_catalog')
    server = importlib.import_module('web_server')
    result_check = importlib.import_module('web_result')
    worker = importlib.import_module('web_worker')
    analysis = importlib.import_module('analyze_shading')
    restore = importlib.import_module('web_restore')
    answers = importlib.import_module('web_answers')

SCALARS = {
    'room-black-count': {'count': 1}, 'room-connected-black': {'nonempty': True}, 'uniform-rooms': {},
    'no-color-across-rooms': {'black': True}, 'room-majority-count': {'count': 3},
    'adjacent-room-counts-differ': {'black': False}, 'room-fill-levels': {'black': True},
    'no-white-across-three-rooms': {}, 'room-rotational-symmetry': {}, 'no-touching-equal-tetrominoes': {},
    'room-component-count': {'count': 1, 'black': True}, 'equal-room-component-sizes': {'black': True},
    'adjacent-black-counts': {'diagonal': True},
}
ROOMS_3X3 = ((0, 0, 1), (0, 1, 1), (2, 2, 2))


def request(rows, cols, rules, *, seed=3, kinds=('cell',), budget=20):
    return {'format': catalog.PROFILE_FORMAT, 'family': 'shading', 'rows': rows, 'cols': cols, 'seed': seed,
            'budget_seconds': budget, 'clue_kinds': list(kinds),
            'rules': [{'id': identifier, 'parameters': parameters} for identifier, parameters in rules]}


def auto_parameters(identifier):
    """Every grid of the rule is automatic; scalars use the test's values or the defaults."""
    kind = catalog.CATALOG[identifier]
    return {p.name: 'auto' if p.kind in auto.GRID_KINDS else SCALARS.get(identifier, {}).get(p.name, p.default)
            for p in kind.ui.parameters}


def random_answer(rng, rows, cols):
    return [[int(rng.random() < 0.4) for _ in range(cols)] for _ in range(rows)]


def bits(answer):
    return tuple(v for row in answer for v in row)


@pytest.mark.parametrize('identifier', sorted(DERIVERS))
def test_derived_grids_satisfy_their_rule_and_stay_valid_when_thinned(identifier):
    name, derive = DERIVERS[identifier]
    kind = catalog.CATALOG[identifier]
    rng = random.Random(11)
    for _ in range(40):
        answer = random_answer(rng, 3, 3)
        scalars = {k: v for k, v in SCALARS.get(identifier, {}).items()}
        try:
            derived = derive(answer, rng=rng, rooms=ROOMS_3X3, **scalars)
        except ValueError:
            # Only the one-false rule can refuse: a room without a white cell.
            assert identifier == 'one-false-adjacent-count-per-room'
            continue
        extra = {'rooms': ROOMS_3X3} if identifier == 'one-false-adjacent-count-per-room' else {}
        kept = {p for p in derived.removable if rng.random() < 0.5}
        for grid in (derived.grid, derived.keep(kept), derived.keep(set())):
            rule = kind(**{name: grid}, **scalars, **extra)
            # The checker reads the board directly, without the solver model.
            assert analysis.accepts(rule, bits(answer), 3, 3), (identifier, answer, grid)
            puzzle = ShadingPuzzle(3, 3, [rule], [(Cell(r, c), answer[r][c]) for r in range(3) for c in range(3)])
            assert puzzle.solve() is not None, (identifier, answer, grid)


@pytest.mark.parametrize('identifier', sorted(JOINT_ROOM_RULES))
def test_rooms_found_with_the_shading_satisfy_the_fixed_room_rule(identifier):
    kind = catalog.CATALOG[identifier]
    scalars = SCALARS[identifier] if identifier in SCALARS else {}
    found = 0
    for seed in range(6):
        rng = random.Random(seed)
        board = square_grid(5, 5)
        puzzle = ShadingPuzzle(5, 5, [])
        plan = plan_rooms(board, 6, rng, min_size=2 if identifier != 'room-majority-count' else 3, max_size=6)
        rooms = RoomVars(puzzle, puzzle.board, puzzle.black, plan)
        add_room_rule(rooms, identifier, scalars)
        for cell in board.cells:
            puzzle.suggest(puzzle.black[cell], int(rng.random() < 0.4))
        solved = puzzle.solve_result(seed=seed, time_limit=20)
        if solved.solution is None:
            assert solved.status == 'unsat'  # This plan may simply not fit.
            continue
        found += 1
        layout, answer = rooms.layout(solved.solution), puzzle.result(solved.solution)
        assert len({n for row in layout for n in row}) == 6
        if identifier == 'one-false-adjacent-count-per-room':
            labels = {layout[r][c] for r in range(5) for c in range(5) if not answer[r][c]}
            assert labels == {n for row in layout for n in row}
        else:
            assert analysis.accepts(kind(rooms=layout, **scalars), bits(answer), 5, 5), (identifier, layout, answer)
    assert found >= 3


def generated(data):
    response = server.run_job(deepcopy(data))
    assert response['status'] == 'ok', response
    return response


CASES = {
    'sight': (5, 5, ['non-touching', 'connected-white', 'white-visibility-counts']),
    'mines': (4, 4, ['adjacent-black-counts']),
    'numbers': (4, 4, ['non-touching', 'connected-white', 'distinct-white-numbers']),
    'islands': (3, 3, ['white-island-areas', 'no-black-2x2']),
    'area-clues': (3, 3, ['white-area-clues']),
    'orthogonal': (4, 4, ['orthogonal-black-counts']),
    'component-sum': (3, 3, ['adjacent-black-component-sum']),
    'component-area': (3, 3, ['component-area-clues']),
    'runs': (5, 5, ['connected-black', 'no-black-2x2', 'adjacent-black-runs']),
    'endpoints': (4, 4, ['white-endpoint-markers', 'connected-white']),
    'one-false': (5, 5, ['non-touching', 'one-false-adjacent-count-per-room']),
    'room-count': (5, 5, ['non-touching', 'connected-white', 'room-black-count', 'no-white-across-three-rooms']),
    'room-connected': (5, 5, ['room-connected-black', 'no-color-across-rooms', 'adjacent-room-counts-differ']),
    'uniform': (4, 4, ['uniform-rooms', 'connected-white']),
    'levels': (5, 5, ['room-fill-levels']),
    'majority': (5, 5, ['room-majority-count']),
    'symmetry': (5, 5, ['room-rotational-symmetry', 'room-black-count']),
    'tetromino': (5, 5, ['no-touching-equal-tetrominoes', 'room-connected-black']),
    'room-components': (3, 3, ['room-component-count', 'equal-room-component-sizes']),
    'rooms-and-numbers': (5, 5, ['room-black-count', 'white-visibility-counts', 'adjacent-black-counts']),
}


def test_every_grid_rule_is_covered_by_a_generation_case():
    grid_rules = {i for i, kind in catalog.CATALOG.items()
                  if any(p.kind in auto.GRID_KINDS for p in kind.ui.parameters)}
    assert len(grid_rules) == 23
    assert grid_rules == {i for _, _, rules in CASES.values() for i in rules} & grid_rules


@pytest.mark.parametrize('name', sorted(CASES))
def test_automatic_grids_give_a_unique_puzzle_that_restores_and_checks(name):
    rows, cols, identifiers = CASES[name]
    data = request(rows, cols, [(i, auto_parameters(i)) for i in identifiers],
                   kinds=('cell', 'row-count', 'column-count') if name == 'levels' else ('cell',))
    response = generated(data)
    filled = response['request']
    assert auto.is_filling(data, filled) and 'auto' not in repr(filled)
    recipe = catalog.read_request(filled).recipe
    assert isinstance(recipe, ShadingRecipe)
    answer = response['record']['solution']
    for rule in recipe.rules:
        assert analysis.accepts(rule, bits(answer), rows, cols), rule
    # The filled-in request is an ordinary puzzle: restore proves it unique again.
    shared = {'format': 'puzzle-box/web-puzzle-v1', 'request': filled, 'clues': response['clues']}
    restored = server.run_job(deepcopy(shared), restore=True)
    assert restored['status'] == 'ok' and restored['record']['solution'] == answer
    check = {'format': 'puzzle-box/web-answer-v1', 'request': filled, 'clues': response['clues'], 'answer': list(bits(answer))}
    assert server.run_job(deepcopy(check), check=True) == {'status': 'ok', 'correct': True}
    flipped = list(bits(answer)); flipped[0] ^= 1
    assert server.run_job({**deepcopy(check), 'answer': flipped}, check=True) == {'status': 'ok', 'correct': False}


def test_no_remaining_number_or_cell_clue_can_be_removed():
    data = request(4, 4, [('non-touching', {'diagonal': False}), ('connected-white', {'nonempty': True}),
                          ('white-visibility-counts', {'counts': 'auto'})])
    template = catalog.read_request(data).recipe
    result = auto.generate_auto(template, seed=5, budget=20)
    assert result.status == 'ok' and result.grids is not None
    counts = result.grids['counts']
    assert any(n for row in counts for n in row), 'the numbers should carry this puzzle'
    def unique(grid, clues):
        puzzle = template.concrete({'counts': grid}).build_from_clues(clues)
        return puzzle.solve_result(check_unique=True).uniqueness == 'unique'
    assert unique(counts, list(result.clues))
    for r, row in enumerate(counts):
        for c, n in enumerate(row):
            if n:
                thinner = tuple(tuple(0 if (a, b) == (r, c) else v for b, v in enumerate(line)) for a, line in enumerate(counts))
                assert not unique(thinner, list(result.clues))
    for index in range(len(result.clues)):
        assert not unique(counts, [clue for i, clue in enumerate(result.clues) if i != index])


def test_same_seed_gives_the_same_puzzle_and_seeds_vary_the_rooms():
    data = request(5, 5, [('room-black-count', {'rooms': 'auto', 'count': 1}), ('non-touching', {'diagonal': False})])
    first, again = worker.generate_request(deepcopy(data)), worker.generate_request(deepcopy(data))
    assert first == again
    layouts = {repr(worker.generate_request({**deepcopy(data), 'seed': seed})['plan']['rooms']) for seed in range(4)}
    assert len(layouts) > 1


def test_typed_grids_still_work_next_to_automatic_ones():
    rooms = [[0, 0, 1, 1], [0, 0, 1, 1], [2, 2, 3, 3], [2, 2, 3, 3]]
    data = request(4, 4, [('room-black-count', {'rooms': rooms, 'count': 1}),
                          ('white-visibility-counts', {'counts': 'auto'})])
    assert catalog.read_request(data).plan['rooms'] == rooms
    response = generated(data)
    assert response['plan']['rooms'] == rooms and response['request']['rules'][0]['parameters']['rooms'] == rooms
    assert all(sum(response['record']['solution'][r][c] for r in range(a, a+2) for c in range(b, b+2)) == 1
               for a in (0, 2) for b in (0, 2))


def test_an_impossible_rule_set_is_reported_without_a_puzzle():
    data = request(3, 3, [('count', {'count': 9}), ('connected-white', {'nonempty': True}),
                          ('white-visibility-counts', {'counts': 'auto'})])
    assert server.run_job(data) == {'status': 'unsatisfiable', 'evidence': {
        'method': 'cp-sat', 'candidates': 0, 'unique': None, 'irreducible': None}}
    with_rooms = request(3, 3, [('count', {'count': 9}), ('connected-white', {'nonempty': True}),
                                ('uniform-rooms', {'rooms': 'auto'})])
    # No layout plan fits, but only some layouts were tried: not a proof.
    assert server.run_job(with_rooms)['status'] == 'search_exhausted'


def test_the_server_accepts_only_a_filling_of_the_request_it_sent(monkeypatch):
    data = request(4, 4, [('adjacent-black-counts', {'neighbor_counts': 'auto', 'diagonal': True})])
    honest = worker.generate_request(deepcopy(data))
    template = catalog.read_request(data)
    assert result_check.worker_response(deepcopy(honest), template, data, check=False)['status'] == 'ok'
    other_seed = deepcopy(honest); other_seed['request']['seed'] += 1
    other_rule = deepcopy(honest); other_rule['request']['rules'][0]['parameters']['diagonal'] = False
    still_auto = deepcopy(honest); still_auto['request'] = deepcopy(data)
    wrong_grid = deepcopy(honest)
    grid = wrong_grid['request']['rules'][0]['parameters']['neighbor_counts']
    r, c = next((r, c) for r in range(4) for c in range(4) if grid[r][c] is not None)
    grid[r][c] = (grid[r][c] + 1) % 9
    for tampered in (other_seed, other_rule, still_auto, wrong_grid):
        assert result_check.worker_response(tampered, template, data, check=False) == {'status': 'unconfirmed'}


def test_a_shared_puzzle_or_answer_must_name_concrete_grids():
    data = request(3, 3, [('uniform-rooms', {'rooms': 'auto'})])
    with pytest.raises(ValueError):
        restore.read_restore({'format': 'puzzle-box/web-puzzle-v1', 'request': data, 'clues': []})
    with pytest.raises(ValueError):
        answers.read_check({'format': 'puzzle-box/web-answer-v1', 'request': data, 'clues': [], 'answer': [0] * 9})


@pytest.mark.parametrize('rules', [
    [('count', {'count': 'auto'})],  # Only grids can be automatic.
    [('white-visibility-counts', {'counts': 'automatic'})],
    [('one-false-adjacent-count-per-room', {'rooms': 'auto', 'neighbor_counts': [[0, None, None]] * 3})],
    [('room-black-count', {'rooms': 'auto', 'count': 1}), ('uniform-rooms', {'rooms': [[0, 0, 0]] * 3})],
])
def test_invalid_automatic_requests_are_rejected(rules):
    with pytest.raises(ValueError):
        catalog.read_request(request(3, 3, rules))


def conflict_rules(conflict):
    return [(side['id'], {**{p.name: 'auto' if p.kind in auto.GRID_KINDS else p.default
                             for p in catalog.CATALOG[side['id']].ui.parameters}, **side['when']})
            for side in conflict['rules']]


@pytest.mark.parametrize('index', range(len(catalog.CONFLICTS)))
def test_duplicate_and_contradicting_rules_cannot_be_combined(index):
    conflict = catalog.CONFLICTS[index]
    rules = conflict_rules(conflict)
    with pytest.raises(ValueError, match='どちらか|置けなくなります|手入力してください'):
        catalog.read_request(request(3, 3, rules))
    for rule in rules:  # Each side alone is still a valid selection.
        catalog.read_request(request(3, 3, [rule]))


def test_conflicts_depend_on_the_listed_parameter_values():
    grid, rooms = [[1, None, None], [None, None, None], [None, None, 0]], [[0, 0, 0], [0, 0, 1], [1, 1, 1]]
    catalog.read_request(request(3, 3, [('adjacent-black-counts', {'neighbor_counts': grid, 'diagonal': True}),
                                        ('one-false-adjacent-count-per-room', {'rooms': rooms, 'neighbor_counts': grid})]))
    catalog.read_request(request(4, 4, [('non-touching', {'diagonal': True}),
                                        ('color-component-size', {'size': 1, 'black': True})]))
    catalog.read_request(request(4, 4, [('rectangular-components', {'black': True}),
                                        ('nonrectangular-components', {'black': False})]))
    catalog.read_request(request(4, 4, [('no-three-consecutive', {}), ('run-length-limit', {'max_length': 3})]))


def test_duplicates_named_by_the_catalog_accept_the_same_boards():
    def boards(identifier, parameters, size=4):
        rule = catalog.CATALOG[identifier](**parameters)
        return {n for n in range(2 ** (size * size))
                if analysis.accepts(rule, tuple(n >> i & 1 for i in range(size * size)), size, size)}
    for preset in catalog.PRESETS:
        assert boards(preset['id'], {}) == boards(preset['of'], preset['parameters'])
    assert boards('non-touching', {'diagonal': False}) == boards('color-component-size', {'size': 1, 'black': True}, 4) \
        == boards('color-degree-range', {'minimum': 0, 'maximum': 0, 'black': True})
    assert boards('balanced-lines', {}) == boards('line-black-count', {'count': 2})
    listed = catalog.catalog()
    assert listed['presets'] == list(catalog.PRESETS) and listed['conflicts'] == list(catalog.CONFLICTS)
