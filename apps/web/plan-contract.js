// Capabilities of these renderers, independent of what a newer server declares.
const renderers = {
  shading: {topology: 'rectangular-cells', maxCells: 100, minSide: 1, required: ['answer'],
    channels: {answer: 'binary-cells', givens: 'cell-givens', 'row-counts': 'row-counts', 'column-counts': 'column-counts', rooms: 'cell-regions', numbers: 'cell-numbers', 'sight-counts': 'cell-sight-counts', 'island-areas': 'cell-island-areas', 'neighbor-counts': 'cell-neighbor-counts', 'component-counts': 'cell-component-counts', 'endpoint-markers': 'cell-endpoint-markers', 'black-runs': 'cell-black-runs', 'component-areas': 'cell-component-areas', 'orthogonal-counts': 'cell-orthogonal-counts'}},
  slitherlink: {topology: 'rectangular-cells', maxCells: 4, minSide: 1, required: ['answer'],
    channels: {answer: 'binary-edges', 'cell-counts': 'cell-edge-counts', 'edge-givens': 'edge-givens'}},
  coupled: {topology: 'rectangular-cell-centers', maxCells: 9, minSide: 2, required: ['answer-cells', 'answer-edges'],
    channels: {'answer-cells': 'binary-cells', 'answer-edges': 'binary-edges', givens: 'cell-givens', 'edge-givens': 'edge-givens'}},
  regions: {topology: 'rectangular-cells', maxCells: 81, minSide: 4, required: ['answer', 'regions'],
    channels: {answer: 'binary-cells', regions: 'cell-regions'}},
};
// These are browser capabilities, not server declarations. A known channel
// alone is insufficient if a selected clue needs a different, missing channel.
const clueChannels = {
  shading: {cell: 'givens', 'row-count': 'row-counts', 'column-count': 'column-counts'},
  slitherlink: {'cell-count': 'cell-counts', edge: 'edge-givens'},
  coupled: {black: 'givens', edge: 'edge-givens'},
  regions: {regions: 'regions'},
};
export class UnsupportedUiError extends Error {}
// Called after assertRenderablePlan: each returned clue must be one the user
// selected and must have a channel that this browser knows how to display.
export function assertRenderableClues(clues, plan, request) {
  const supported = clueChannels[request.family];
  const channels = new Set(plan.requirements.channels.map(channel => channel.name));
  if (!Array.isArray(clues) || clues.some(clue => !clue || typeof clue.type !== 'string'
      || !Object.hasOwn(supported, clue.type) || !request.clue_kinds.includes(clue.type)
      || !channels.has(supported[clue.type]))) throw new UnsupportedUiError();
  if (request.family === 'regions') {
    // The generated layout is the whole clue: one square partition into
    // exactly n connected regions, labelled in first-cell order.
    if (clues.length !== 1 || plan.rows !== plan.cols || Object.keys(clues[0]).sort().join(',') !== 'rooms,type') throw new UnsupportedUiError();
    const rooms = clues[0].rooms, canonical = canonicalRooms(rooms, plan.rows, plan.cols);
    if (JSON.stringify(canonical) !== JSON.stringify(rooms) || new Set(rooms.flat()).size !== plan.rows
        || !regionsConnected(rooms)) throw new UnsupportedUiError();
  }
}
function regionsConnected(rooms) {
  const rows = rooms.length, cols = rooms[0].length, seen = new Set();
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (seen.has(r * cols + c)) continue;
    if ([...seen].some(i => rooms[Math.floor(i / cols)][i % cols] === rooms[r][c])) return false;
    const todo = [[r, c]];
    while (todo.length) {
      const [a, b] = todo.pop();
      if (seen.has(a * cols + b)) continue;
      seen.add(a * cols + b);
      for (const [x, y] of [[a-1,b],[a+1,b],[a,b-1],[a,b+1]])
        if (rooms[x]?.[y] === rooms[r][c] && !seen.has(x * cols + y)) todo.push([x, y]);
    }
  }
  return true;
}
function checkedGrid(value, rows, cols, maximum, nullable = false) {
  if (!Array.isArray(value) || value.length !== rows || value.some(row => !Array.isArray(row)
      || row.length !== cols || row.some(n => !(nullable && n === null) && (!Number.isInteger(n) || n < 0 || n > maximum)))) throw new UnsupportedUiError();
  return value;
}
export function canonicalRunClues(value, rows, cols) {
  if (!Array.isArray(value) || value.length !== rows || value.some(row => !Array.isArray(row) || row.length !== cols)) throw new UnsupportedUiError();
  return value.map(row => row.map(clue => {
    if (clue === null) return null;
    if (!Array.isArray(clue) || clue.length < 1 || clue.length > 4
        || clue.some(n => !Number.isInteger(n) || n < 0 || n > 8)
        || clue.includes(0) && !(clue.length === 1 && clue[0] === 0)
        || clue.length > 1 && clue.reduce((a,b) => a+b,0)+clue.length > 8) throw new UnsupportedUiError();
    return [...clue].sort((a,b) => a-b);
  }));
}
function canonicalRooms(value, rows, cols) {
  checkedGrid(value, rows, cols, rows * cols - 1);
  const labels = new Map();
  return value.map(row => row.map(n => {if (!labels.has(n)) labels.set(n, labels.size); return labels.get(n);}));
}
export function assertRenderablePlan(candidate, request) {
  const renderer = Object.hasOwn(renderers, request.family) && renderers[request.family];
  const requirements = candidate?.requirements;
  if (!renderer || candidate?.format !== 'puzzle-box/web-plan-v2' || candidate.family !== request.family
      || candidate.rows !== request.rows || candidate.cols !== request.cols
      || !requirements || requirements.topology !== renderer.topology
      || !Array.isArray(requirements.channels)
      || ![requirements.max_cells, requirements.min_rows, requirements.min_cols].every(n => Number.isInteger(n) && n > 0)
      || ![candidate.rows, candidate.cols].every(n => Number.isInteger(n) && n >= renderer.minSide)
      || candidate.rows < requirements.min_rows || candidate.cols < requirements.min_cols
      || candidate.rows * candidate.cols > Math.min(requirements.max_cells, renderer.maxCells)) throw new UnsupportedUiError();
  const seen = new Set();
  for (const channel of requirements.channels) {
    if (!channel || typeof channel.name !== 'string' || typeof channel.kind !== 'string'
        || !Object.hasOwn(renderer.channels, channel.name) || renderer.channels[channel.name] !== channel.kind
        || seen.has(channel.name)) throw new UnsupportedUiError();
    seen.add(channel.name);
  }
  if (renderer.required.some(name => !seen.has(name))) throw new UnsupportedUiError();
  if (!Array.isArray(request.clue_kinds) || request.clue_kinds.some(clue =>
    !Object.hasOwn(clueChannels[request.family], clue) || !seen.has(clueChannels[request.family][clue]))) throw new UnsupportedUiError();
  // A grid requested as 'auto' is made by the generator: the plan for such a
  // request carries no grid for it, and the plan of the result carries one.
  const typed = parameter => {
    const values = request.rules.filter(r => Object.hasOwn(r.parameters, parameter)).map(r => r.parameters[parameter]);
    if (values.some(value => value === 'auto') && values.some(value => value !== 'auto')) throw new UnsupportedUiError();
    return {used: values.length > 0, grids: values.filter(value => value !== 'auto')};
  };
  const runs = typed('run_clues'), requestedRuns = runs.grids;
  if (seen.has('black-runs') !== runs.used || !requestedRuns.length && candidate.black_run_clues !== undefined) throw new UnsupportedUiError();
  if (requestedRuns.length) {
    const shown = JSON.stringify(canonicalRunClues(candidate.black_run_clues,candidate.rows,candidate.cols));
    if (requestedRuns.some(g => JSON.stringify(canonicalRunClues(g,candidate.rows,candidate.cols)) !== shown)) throw new UnsupportedUiError();
  }
  const rooms = typed('rooms'), requestedRooms = rooms.grids;
  if (seen.has('rooms') !== rooms.used || !requestedRooms.length && candidate.rooms !== undefined) throw new UnsupportedUiError();
  if (requestedRooms.length) {
    const shown = JSON.stringify(canonicalRooms(candidate.rooms, candidate.rows, candidate.cols));
    if (requestedRooms.some(rooms => JSON.stringify(canonicalRooms(rooms, candidate.rows, candidate.cols)) !== shown)) throw new UnsupportedUiError();
  }
  for (const [parameter, channel, payload, maximum = 99, nullable = false] of [['numbers','numbers','numbers'],
    ['orthogonal_counts','orthogonal-counts','orthogonal_counts',4,true], ['component_areas','component-areas','component_areas'], ['counts','sight-counts','sight_counts'], ['areas','island-areas','island_areas'],
    ['neighbor_counts','neighbor-counts','neighbor_counts',8,true], ['component_counts','component-counts','component_counts',99,true], ['markers','endpoint-markers','endpoint_markers',1]]) {
    const {used, grids: requested} = typed(parameter);
    if (seen.has(channel) !== used || !requested.length && candidate[payload] !== undefined) throw new UnsupportedUiError();
    if (requested.length) {
      const shown = JSON.stringify(checkedGrid(candidate[payload], candidate.rows, candidate.cols, maximum, nullable));
      if (requested.some(grid => JSON.stringify(checkedGrid(grid, candidate.rows, candidate.cols, maximum, nullable)) !== shown)) throw new UnsupportedUiError();
    }
  }
}
