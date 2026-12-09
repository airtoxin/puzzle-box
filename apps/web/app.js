import {WankoDeck} from './wanko.js';
import {nextShadingStep} from './next-shading-step.js';
import {UnsupportedUiError, canonicalRunClues, assertRenderablePlan, assertRenderableClues} from './plan-contract.js';

let $ = id => document.getElementById(id);
let form = $('recipe-form');
let catalog, profile, plan, artifact, input = [], fixed = new Set(), revision = 0, settingsRevision = 0, timer;
let selected = new Map();
let hints = new Map();
let undoStack = [], redoStack = [], showingAnswer = false;
let wankoDeck, wankoCurrent, wankoLoading = false, wankoServed = 0, wankoSolvedCount = 0;
const historyLimit = 1000;
function updateHistoryButtons() {
  $('undo').disabled = showingAnswer || !undoStack.length;
  $('redo').disabled = showingAnswer || !redoStack.length;
}
function resetHistory() {
  undoStack = []; redoStack = []; showingAnswer = false; updateHistoryButtons();
}
// Left click (and tap) moves a cell to black / an edge to a line first, since
// that is the move a player makes most; right click walks the cycle backwards.
const nextValue = (value, reverse) => reverse ? (value + 2) % 3 - 1 : value === -1 ? 1 : value - 1;
const painters = new Map();
function editAnswer(index, paint, reverse = false) {
  const before = input[index];
  applyStroke([{index, before, after: nextValue(before, reverse)}], paint);
}
// One stroke (a click or a drag across several cells) is one undo step.
function applyStroke(changes, paint) {
  cancelPendingShare();
  for (const change of changes) {input[change.index] = change.after; (paint || painters.get(change.index))(change.after);}
  undoStack.push(changes);
  if (undoStack.length > historyLimit) undoStack.shift();
  redoStack = []; updateHistoryButtons(); $('answer-status').textContent = ''; clearNextStep();
}
function moveHistory(from, to, field) {
  if (!artifact || showingAnswer || !from.length) return;
  cancelPendingShare();
  const changes = from.pop();
  for (const change of field === 'before' ? [...changes].reverse() : changes) input[change.index] = change[field];
  to.push(changes);
  updateHistoryButtons(); renderBoard(); $('answer-status').textContent = ''; clearNextStep();
}
// Pointer input: press to change a cell (right button: reverse), then drag to
// give every cell or edge passed over the same value. Keyboard activation
// still arrives as a click with no pointer press before it.
let stroke, pressed;
function pointerHandledClick(button) {
  const handled = pressed?.button === button && performance.now() - pressed.time < 1500;
  pressed = undefined; return handled;
}
function boardTarget(element) {
  const target = element?.closest?.('[data-target]');
  return target && !target.disabled && $('board').contains(target) ? target : undefined;
}
$('board').addEventListener('pointerdown', event => {
  const target = boardTarget(event.target);
  if (!target || !event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
  if (isRegions()) {regionPointerDown(event, target); return;}
  const index = Number(target.dataset.target);
  editAnswer(index, painters.get(index), event.button === 2);
  pressed = {button: target, time: performance.now()};
  stroke = {pointer: event.pointerId, kind: target.classList.contains('edge') ? 'edge' : 'cell', value: input[index], changes: undoStack.at(-1), seen: new Set([index])};
  // Touch input captures the pointer on the first button; release it so the
  // drag can be followed across the board.
  if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
});
$('board').addEventListener('pointermove', event => {
  if (!stroke || event.pointerId !== stroke.pointer) return;
  if (event.pointerType === 'mouse' && !event.buttons) {stroke = undefined; return;}
  const target = boardTarget(document.elementFromPoint(event.clientX, event.clientY));
  if (!target || !target.classList.contains(stroke.kind)) return;
  const index = Number(target.dataset.target);
  if (stroke.seen.has(index)) return;
  stroke.seen.add(index);
  if (input[index] === stroke.value || (stroke.keepPieces && input[index] === 1)) return;
  stroke.changes.push({index, before: input[index], after: stroke.value});
  input[index] = stroke.value; painters.get(index)(stroke.value);
});
// The click that follows a press on the same button is consumed by
// pointerHandledClick; a drag that ends elsewhere produces no click there.
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => {stroke = undefined;});
$('board').addEventListener('contextmenu', event => {if (event.target.closest?.('[data-target]')) event.preventDefault();});
// Arrow keys move between cells, skipping fixed clues.
$('board').addEventListener('keydown', event => {
  const step = {ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]}[event.key];
  const cell = event.target.closest?.('.cell[data-cell-index]');
  if (!step || !cell || !plan) return;
  const index = Number(cell.dataset.cellIndex);
  let r = Math.floor(index / plan.cols), c = index % plan.cols;
  event.preventDefault();
  for (;;) {
    r += step[0]; c += step[1];
    if (r < 0 || c < 0 || r >= plan.rows || c >= plan.cols) return;
    const next = $('board').querySelector(`.cell[data-cell-index="${r * plan.cols + c}"]:enabled`);
    if (next) {next.focus(); return;}
  }
});
$('undo').addEventListener('click', () => moveHistory(undoStack, redoStack, 'before'));
$('redo').addEventListener('click', () => moveHistory(redoStack, undoStack, 'after'));
// Creating and playing each get their own screen. The fragment is reserved for
// shared settings and puzzles, so the current screen is not part of the URL.
function setMode(next) {
  document.body.classList.toggle('mode-create', next === 'create');
  document.body.classList.toggle('mode-play', next === 'play');
  $('mode-create').setAttribute('aria-pressed', String(next === 'create'));
  $('mode-play').setAttribute('aria-pressed', String(next === 'play'));
  window.scrollTo(0, 0);
}
for (const [id, next] of [['mode-create','create'], ['go-create','create'], ['mode-play','play'], ['go-play','play']])
  $(id).addEventListener('click', () => setMode(next));
// A share URL field only takes space once a URL has been created.
function setUrlField(id, value) {
  $(id).value = value; $(`${id}-fields`).hidden = !value;
}
const gridKinds = ['region-map', 'number-grid', 'clue-grid', 'marker-grid', 'run-clue-grid'];
$('board').addEventListener('focusin', event => {
  // Account for a sticky row clue even when the cell was already within the
  // browser's ordinary scrollport and automatic focus scrolling did nothing.
  // Do not move the target between pointer-down and pointer-up; browsers
  // expose keyboard-style focus using :focus-visible.
  if (event.target instanceof HTMLElement && event.target.matches('.cell:focus-visible, .edge:focus-visible'))
    event.target.scrollIntoView({block:'nearest', inline:'nearest'});
});
// Fit the complete board, including room borders and outside clues. Keep the
// original dimensions available for dense clues and larger touch targets.
let actualBoardSize = false;
function fitBoard() {
  const board = $('board'), table = board.querySelector('table');
  if (!table) return;
  table.classList.toggle('fit-board', !actualBoardSize);
  table.style.zoom = '1';
  const naturalWidth = table.getBoundingClientRect().width;
  if (!naturalWidth) return; // Hidden while the other screen is showing.
  // Collapsed grid borders draw half outside the table box; leave room for them.
  const scale = actualBoardSize ? 1 : Math.min(1, (board.clientWidth - 8) / naturalWidth);
  table.style.zoom = String(scale);
  if (!actualBoardSize) board.scrollLeft = 0;
}
$('board-size').addEventListener('click', () => {
  actualBoardSize = !actualBoardSize;
  $('board-size').setAttribute('aria-pressed', String(actualBoardSize));
  $('board-size').textContent = actualBoardSize ? '全体を表示' : '原寸で表示';
  fitBoard();
});
new ResizeObserver(fitBoard).observe($('board'));
new MutationObserver(fitBoard).observe($('board'), {childList:true});
class GridInputError extends Error {}
function rejectUnsupportedUi() {
  plan = undefined; clearArtifact(); $('board').replaceChildren(); $('generate').disabled = true;
  $('status').textContent = 'このUI定義には対応していません。画面を更新するか、対応済みの設定を選び直してください。';
}
const messages = {
  unsatisfiable: 'この組合せを満たす盤面はありません。ルールや設定を変更してください。',
  insufficient_hints: '選んだヒントだけでは、どの完成盤面も一意に決まりません。セルや辺の固定ヒントなどを追加してください。',
  search_exhausted: '候補探索の上限に達しました。一意になる問題はまだ見つかっていませんが、不可能とは判定していません。Seedやヒント形式を変えて試してください。',
  timeout: '計算予算に達したため打ち切りました。解なしとは判定していません。サイズやルール、予算を調整してください。',
  unconfirmed: '生成・検証を完了できませんでした。解なしや唯一解とは判定していません。',
  busy: '別の生成が実行中です。終了してからもう一度お試しください。',
};
function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function readRequest() {
  return {format: 'puzzle-box/web-request-v2', family: profile.id, rows: Number($('rows').value), cols: Number($('cols').value),
    seed: Number($('seed').value), budget_seconds: Number($('budget').value),
    rules: [...selected].filter(([, s]) => s.toggle.checked).map(([id, s]) => ({id,
      parameters: Object.fromEntries([...s.parameters].map(([name, field]) =>
        [name, gridKinds.includes(field.dataset.kind) ? (isAuto(field) ? 'auto' : readGrid(field)) : field.type === 'checkbox' ? field.checked : Number(field.value)]))})),
    clue_kinds: [...hints].filter(([, toggle]) => toggle.checked).map(([id]) => id)};
}
// A grid left on "おまかせ" is made by the generator: rooms together with the
// answer, numbers read off the answer and thinned to the ones that are needed.
// Grids start as おまかせ. Specs for hand-typed grids set
// puzzleBoxManualGrids before the page loads (tests/manual-grids.js).
const autoToggles = new WeakMap();
function isAuto(field) {return Boolean(autoToggles.get(field)?.checked);}
function setAuto(field, on) {
  const toggle = autoToggles.get(field);
  if (!toggle) return;
  toggle.checked = on; field.closest('.shared-parameters').classList.toggle('auto-on', on);
}
// The generated grids replace "auto" in the request that defines the puzzle.
function isFilledRequest(request, filled) {
  if (!filled || !Array.isArray(filled.rules) || filled.rules.length !== request.rules.length) return false;
  const rest = value => ({...value, rules: undefined});
  return sameJson(rest(request), rest(filled)) && request.rules.every((rule, i) => {
    const other = filled.rules[i];
    return other && other.id === rule.id && other.parameters && sameJson(Object.keys(rule.parameters), Object.keys(other.parameters))
      && Object.entries(rule.parameters).every(([name, value]) =>
        value === 'auto' ? Array.isArray(other.parameters[name]) : sameJson(value, other.parameters[name]));
  });
}
// Rules the catalog lists as one constraint under two names, or as never
// holding together, for the values currently chosen.
function findConflict(request) {
  const chosen = new Map(request.rules.map(rule => [rule.id, rule.parameters]));
  return (catalog.conflicts || []).find(conflict => conflict.rules.every(side =>
    chosen.has(side.id) && Object.entries(side.when).every(([name, value]) => chosen.get(side.id)[name] === value)));
}
function readGrid(field) {
  const rows = field.value.trim().split(/\r?\n/).map(row => row.trim().split(/\s+/));
  if (field.dataset.kind === 'run-clue-grid') {
    try {
      if (field.value.length > 512 || rows.some(row => row.some(n => n !== '.' && !/^\d+(,\d+)*$/.test(n)))) throw new UnsupportedUiError();
      return canonicalRunClues(rows.map(row => row.map(n => n === '.' ? null : n.split(',').map(Number))),Number($('rows').value),Number($('cols').value));
    } catch {throw new GridInputError(`${field.dataset.label}は .、0、または1,2のように、白い区切りを含め8マス以内の連続長を入力してください。`);}
  }
  const nullable = field.dataset.kind === 'clue-grid';
  if (field.value.length > 512 || rows.some(row => row.some(n => !/^\d+$/.test(n) && !(nullable && n === '.'))))
    throw new GridInputError(`${field.dataset.label}は、各行に整数を空白で区切って入力してください。`);
  const values = rows.map(row => row.map(n => n === '.' ? null : Number(n)));
  if (field.dataset.kind === 'marker-grid' && values.some(row => row.some(n => n !== 0 && n !== 1)))
    throw new GridInputError(`${field.dataset.label}は、0（丸なし）か1（丸あり）で入力してください。`);
  return values;
}
// Bound the whole response, including the JSON body. A transport timeout does
// not prove that the server stopped its worker or that the puzzle is impossible.
async function fetchJsonWithTimeout(path, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, {...options, signal: controller.signal});
    if (path === '/api/catalog' ? !response.ok
      : path === '/api/plan' && (response.status === 408 || response.status === 429 || response.status >= 500)) {
      controller.abort(); // Do not leave an unread error response streaming.
      throw new Error('Service temporarily unavailable');
    }
    if ((path === '/api/generate' || path === '/api/check' || path === '/api/restore') && !response.ok) {
      // Only the API's explicit 409 busy response is actionable. A proxy or
      // server error must never supply a definitive puzzle or answer verdict.
      if (response.status === 409) {
        const result = await response.json();
        return result?.status === 'busy' ? {status: 'busy'} : {status: 'unconfirmed'};
      }
      controller.abort();
      return {status: 'unconfirmed'};
    }
    return await response.json();
  } finally {clearTimeout(timeout);}
}
async function post(path, data) {
  const options = {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)};
  if (path === '/api/plan') return fetchJsonWithTimeout(path, options);
  // The worker budget starts on the server; allow 15 seconds more for network,
  // cold start and cleanup. Aborting the fetch does not cancel server work.
  const budget = (path === '/api/check' || path === '/api/restore') ? data.request.budget_seconds : data.budget_seconds;
  return fetchJsonWithTimeout(path, options, (budget + 15) * 1000);
}
function clearArtifact() {
  wankoCurrent = undefined; document.body.classList.remove('wanko'); $('wanko-bar').hidden = true; $('wanko-next').classList.remove('ready');
  resetHistory(); clearNextStep();
  setUrlField('puzzle-url', ''); $('puzzle-share-status').textContent = '';
  artifact = undefined; document.body.classList.remove('has-puzzle'); $('generated-rules').hidden = true; $('generated-rules-list').replaceChildren(); $('generated-clues-list').replaceChildren(); $('generated-clues').hidden = true; $('actions').hidden = true; $('answer-status').textContent = '';
  $('reveal').textContent = '答えを表示';
}
// The catalog supplies the same explanations used when selecting rules. Bind them
// to the successful request, never to the editable controls.
function renderGeneratedRules(request, clues) {
  const declarations = catalog.profiles.find(p => p.id === request.family).rules;
  const list = $('generated-rules-list');
  list.replaceChildren(...request.rules.map(({id, parameters}) => {
    const rule = declarations.find(item => item.identifier === id);
    const item = node('li');
    item.append(node('strong', rule.label), node('p', rule.summary));
    const settings = rule.parameters.filter(spec => !gridKinds.includes(spec.kind)).map(spec => {
      const value = parameters[spec.name];
      return `${spec.label}：${spec.kind === 'boolean' ? (value ? 'はい' : 'いいえ') : value}`;
    });
    if (settings.length) item.append(node('p', settings.join(' / '), 'rule-settings'));
    return item;
  }));
  if (!request.rules.length) list.append(node('li', '追加ルールはありません。'));
  const clueHelp = {
    shading: {
      cell: '固定されたマスは、表示された黒または白のままです。',
      'row-count': '盤面の左側の数字は、その行の黒マスの数です。',
      'column-count': '盤面の上側の数字は、その列の黒マスの数です。',
    },
    slitherlink: {
      'cell-count': 'マスの数字は、そのマスを囲む4辺のうち線を引く辺の数です。',
      edge: '固定された辺は、表示された線あり・線なしのままです。',
    },
    regions: {
      regions: '同じ色で太線に囲まれたマスが1つの領域です。各領域・各行・各列にコマを1個ずつ置き、コマ同士は斜めも含めて隣り合いません。',
    },
    coupled: {
      black: '固定されたマスは、表示された黒または白のままです。',
      edge: '固定された辺は、表示された線あり・線なしのままです。',
    },
  };
  const types = new Set(clues.map(clue => clue.type));
  const help = Object.entries(clueHelp[request.family]).filter(([type]) => types.has(type));
  $('generated-clues-list').replaceChildren(...help.map(([, text]) => node('li', text)));
  $('generated-clues').hidden = !help.length;
  $('generated-rules').hidden = false;
}
function syncParameters() {
  const area = Number($('rows').value) * Number($('cols').value);
  const edges = 2 * area + (profile.board.topology === 'rectangular-cell-centers' ? -1 : 1) * (Number($('rows').value) + Number($('cols').value));
  for (const rule of profile.rules) {
    const state = selected.get(rule.identifier);
    for (const spec of rule.parameters) {
      const field = state.parameters.get(spec.name);
      field.disabled = ![...selected.values()].some(s => s.toggle.checked && [...s.parameters.values()].includes(field));
      if (gridKinds.includes(spec.kind)) {
        field.closest('.shared-parameters').hidden = field.disabled;
        autoToggles.get(field).disabled = field.disabled;
      }
      if (spec.kind === 'integer') field.max = spec.maximum === 'area' ? area : spec.maximum === 'edges' ? edges : spec.maximum;
    }
  }
  updateRuleView();
}
function renderPlanDescription() {
  $('shape').textContent = `${plan.rows} × ${plan.cols}`;
  $('plan-note').textContent = isCoupled() ? '線はマスの中心同士を結びます。黒白と辺は別々に入力し、両方の整合を確認します。' : '選択したルールとヒントが要求する盤面を表示しています。UIの適合は、問題の成立を保証しません。';
  const numericLegend = [['numbers','通常の数字は固定ラベル'], ['sight_counts','丸数字は見える白数'],
    ['orthogonal_counts','「接n」は上下左右の黒数（数字セルの色は自由、0もヒント）'], ['component_areas','「面n」は所属する同色成分の面積（数字セルの色は自由）'], ['island_areas','四角の数字は白い島の面積'], ['neighbor_counts','「隣n」は周囲の黒数（0もヒント）'],
    ['component_counts','「塊n」は接する黒成分の面積合計（同じ成分は1回）'],
    ['endpoint_markers','マス全体を囲む大きな丸は白の端点（白い隣接マスは1個）'], ['black_run_clues','「連1,2」等は周囲8マスの黒い連続長（順序不問、0もヒント）']]
    .filter(([key]) => plan[key] !== undefined).map(([,text]) => text);
  if (numericLegend.length) $('plan-note').textContent += ` ${numericLegend.join('、')}。`;
  if (plan.endpoint_markers && plan.sight_counts) $('plan-note').textContent += ' 端点上の可視数は丸自身を含む直線長です。';
}
async function refresh() {
  const current = ++revision;
  clearArtifact(); plan = undefined; $('generate').disabled = true; $('retry-plan').hidden = true; syncParameters();
  if (!form.checkValidity()) {
    $('status').textContent = '入力値を確認してください。'; $('board').replaceChildren(); return;
  }
  try {
    const request = readRequest(), conflict = findConflict(request);
    if (conflict) {$('status').textContent = conflict.message; $('board').replaceChildren(); return;}
    const result = await post('/api/plan', request);
    if (current !== revision) return;
    if (result.status !== 'ok') {
      $('status').textContent = `設定を組み合わせられません。${result.message || ''}`;
      $('board').replaceChildren(); return;
    }
    assertRenderablePlan(result.plan, request); plan = result.plan;
    renderPlanDescription();
    $('status').textContent = '生成前のプレビューです。';
    renderBoard(); $('generate').disabled = false;
  } catch (error) {
    if (current === revision) {
      if (error instanceof UnsupportedUiError) rejectUnsupportedUi();
      else if (error instanceof GridInputError) {$('status').textContent = error.message; $('board').replaceChildren();}
      else {
        $('status').textContent = 'プレビューを読み込めません。接続を確認して再試行してください。';
        $('board').replaceChildren(); $('shape').textContent = '';
        $('plan-note').textContent = 'プレビューを表示できません。';
        $('retry-plan').hidden = false;
      }
    }
  }
}
function renderBoard(reveal = false) {
  if (!plan) return;
  $('preview-title').textContent = reveal ? '解答' : artifact ? '生成した問題' : '盤面プレビュー';
  const channels = new Set(plan.requirements.channels.map(c => c.name));
  if (isCoupled()) {renderCoupled(reveal); return;}
  if (isRegions()) {renderRegions(reveal); return;}
  if (plan.requirements.channels.find(c => c.name === 'answer')?.kind === 'binary-edges') {
    renderLoop(reveal, channels); return;
  }
  const table = node('table', undefined, 'cell-board'); table.setAttribute('aria-label', artifact ? '生成した問題' : '盤面プレビュー');
  if (channels.has('rooms')) table.classList.add('room-board');
  if (channels.has('endpoint-markers')) table.classList.add('endpoint-marker-board');
  if (channels.has('black-runs')) table.classList.add('black-run-board');
  if (channels.has('orthogonal-counts')) table.classList.add('orthogonal-count-board');
  if (channels.has('component-areas')) table.classList.add('component-area-board');
  if (channels.has('neighbor-counts') && ['numbers','sight-counts','island-areas'].some(c => channels.has(c))) table.classList.add('multi-numeric-board');
  if (channels.has('component-counts') && ['numbers','sight-counts','island-areas','neighbor-counts'].some(c => channels.has(c))) table.classList.add('dense-numeric-board');
  if (['numbers','sight-counts','island-areas','neighbor-counts','component-counts','orthogonal-counts','black-runs','component-areas'].filter(c => channels.has(c)).length <= 1) table.classList.add('simple-numeric-board');
  const values = artifact?.clues || [];
  const rowCounts = new Map(values.filter(c => c.type === 'row-count').map(c => [c.row, c.count]));
  const colCounts = new Map(values.filter(c => c.type === 'column-count').map(c => [c.col, c.count]));
  if (channels.has('column-counts')) {
    const tr = node('tr');
    if (channels.has('row-counts')) tr.append(node('td', ''));
    for (let c = 0; c < plan.cols; c++) {
      const th = node('th', String(colCounts.get(c) ?? '−')); th.scope = 'col';
      th.setAttribute('aria-label', `${c + 1}列の黒マス数: ${colCounts.get(c) ?? 'ヒントなし'}`); tr.append(th);
    }
    table.append(tr);
  }
  for (let r = 0; r < plan.rows; r++) {
    const tr = node('tr');
    if (channels.has('row-counts')) {
      const th = node('th', String(rowCounts.get(r) ?? '−')); th.scope = 'row';
      th.setAttribute('aria-label', `${r + 1}行の黒マス数: ${rowCounts.get(r) ?? 'ヒントなし'}`); tr.append(th);
    }
    for (let c = 0; c < plan.cols; c++) {
      const index = r * plan.cols + c;
      const givenWhite = plan.sight_counts?.[r][c] > 0 || plan.island_areas?.[r][c] > 0 || plan.endpoint_markers?.[r][c] === 1 || plan.black_run_clues?.[r][c] != null || plan.neighbor_counts?.[r][c] != null || plan.component_counts?.[r][c] != null;
      const value = reveal ? artifact.record.solution[r][c] : artifact ? input[index] : givenWhite ? 0 : -1;
      const td = node('td'); td.append(cellButton(index, r, c, value, reveal));
      if (r === 0) td.classList.add('frame-top');
      if (r === plan.rows - 1) td.classList.add('frame-bottom');
      if (c === 0) td.classList.add('frame-left');
      if (c === plan.cols - 1) td.classList.add('frame-right');
      if (channels.has('rooms') && plan.rooms) {
        const room = plan.rooms[r][c]; td.dataset.room = room;
        for (const [side, dr, dc] of [['top', -1, 0], ['bottom', 1, 0], ['left', 0, -1], ['right', 0, 1]])
          if (plan.rooms[r+dr]?.[c+dc] !== room) td.classList.add(`room-${side}`);
      }
      tr.append(td);
    }
    table.append(tr);
  }
  $('board').replaceChildren(table);
}
function cellButton(index, r, c, value, reveal) {
  const button = node('button', undefined, 'cell');
  button.type = 'button'; button.dataset.cellIndex = index;
  button.disabled = !artifact || fixed.has(index) || reveal;
  if (fixed.has(index) && artifact) button.classList.add('fixed');
  const paint = value => {
    const mark = value === -1 ? '?' : value === 0 ? '○' : '■';
    const sight = plan.sight_counts?.[r][c] || 0;
    const area = plan.island_areas?.[r][c] || 0;
    const orthogonal = plan.orthogonal_counts?.[r][c], hasOrthogonal = orthogonal != null;
    const componentArea = plan.component_areas?.[r][c] || 0;
    button.classList.toggle('component-area-numbered', componentArea > 0);
    const neighbor = plan.neighbor_counts?.[r][c], hasNeighbor = neighbor != null;
    const component = plan.component_counts?.[r][c], hasComponent = component != null;
    const runs = plan.black_run_clues?.[r][c], hasRuns = runs != null;
    button.classList.toggle('black-run-numbered', hasRuns);
    button.classList.toggle('endpoint-length', plan.endpoint_markers?.[r][c] === 1 && sight > 0
      && !plan.numbers && !area && !hasNeighbor && !hasComponent && !hasRuns && !componentArea && !hasOrthogonal);
    if (plan.numbers || sight || area || hasNeighbor || hasComponent || hasRuns || componentArea || hasOrthogonal) {
      button.classList.add('numbered-cell');
      const labels = [];
      if (hasOrthogonal) labels.push(node('span', `接${orthogonal}`, 'orthogonal-number'));
      if (componentArea) labels.push(node('span', `面${componentArea}`, 'component-area-number'));
      if (hasRuns) labels.push(node('span', `連${runs.join(',')}`, 'run-number'));
      if (plan.numbers) labels.push(node('span', String(plan.numbers[r][c]), 'cell-number'));
      if (sight) labels.push(node('span', String(sight), 'sight-number'));
      if (area) labels.push(node('span', String(area), 'area-number'));
      if (hasNeighbor) {
        labels.push(node('span', `隣${neighbor}`, 'neighbor-number')); button.classList.add('neighbor-numbered');
        if (plan.numbers || sight || area || hasComponent) button.classList.add('mixed-neighbor-number');
      }
      if (hasComponent) {
        labels.push(node('span', `塊${component}`, 'component-number')); button.classList.add('component-numbered');
        if (plan.numbers || sight || area || hasNeighbor) button.classList.add('mixed-component-number');
      }
      if (plan.numbers && (sight || area)) button.classList.add('dual-numbered');
      if (sight && area) button.classList.add('mixed-numeric-givens');
      button.replaceChildren(...labels, node('span', mark, 'cell-mark'));
    } else button.textContent = ''; // The state is drawn by the cell's color and dot.
    button.classList.toggle('endpoint-marked', plan.endpoint_markers?.[r][c] === 1);
    button.dataset.value = value;
    button.setAttribute('aria-label', `${r+1}行${c+1}列: ${value === -1 ? '未入力' : value === 0 ? '白' : '黒'}${plan.numbers ? `（数字${plan.numbers[r][c]}）` : ''}${sight ? `（見える白${sight}）` : ''}${area ? `（白い島の面積${area}）` : ''}${hasNeighbor ? `（隣接黒数${neighbor}）` : ''}${hasComponent ? `（接する黒成分の面積合計${component}）` : ''}${componentArea ? `（所属成分の面積${componentArea}）` : ''}${hasOrthogonal ? `（上下左右の黒数${orthogonal}、数字セルの色は自由）` : ''}${hasRuns ? `（周囲の黒い連続長${runs.join(',')}）` : ''}${plan.endpoint_markers?.[r][c] === 1 ? '（白の端点の丸）' : ''}${plan.rooms ? `（部屋${plan.rooms[r][c]+1}）` : ''}${fixed.has(index) && artifact ? '（固定ヒント）' : ''}`);
  };
  paint(value); painters.set(index, paint); button.dataset.target = index;
  button.addEventListener('click', () => {if (!pointerHandledClick(button)) editAnswer(index, paint);});
  return button;
}
// Categories only affect presentation; selected remains in catalog order for URL compatibility.
const ruleGroups = [
  ['部屋', ['room-black-count', 'room-connected-black', 'no-white-across-three-rooms', 'room-rotational-symmetry', 'no-touching-equal-tetrominoes', 'uniform-rooms', 'room-fill-levels', 'no-color-across-rooms', 'adjacent-room-counts-differ', 'room-component-count', 'equal-room-component-sizes', 'one-false-adjacent-count-per-room', 'room-majority-count']],
  ['数字・ヒント', ['distinct-white-numbers', 'white-visibility-counts', 'white-island-areas', 'adjacent-black-counts', 'adjacent-black-component-sum', 'white-area-clues', 'white-endpoint-markers', 'adjacent-black-runs', 'component-area-clues', 'orthogonal-black-counts']],
  ['つながり・形', ['connected-white', 'connected-black', 'black-dominoes', 'rectangular-components', 'nonrectangular-components', 'color-component-size', 'components-touch-border', 'color-degree-range', 'color-endpoint-count', 'acyclic-color', 'corner-connected-color', 'corner-linked-components', 'unequal-corner-component-sizes']],
  ['行・列・連続', ['no-three-consecutive', 'balanced-lines', 'distinct-lines', 'line-black-count', 'run-length-limit', 'directional-run-limit', 'diagonal-run-limit']],
  ['配置の基本', ['count', 'non-touching', 'no-white-2x2', 'no-black-2x2']],
];
function ruleGroup(rule) {
  if (profile.id !== 'shading') return '盤面のルール';
  return ruleGroups.find(([, ids]) => ids.includes(rule.identifier))?.[0] || 'その他';
}
function updateRuleView() {
  const query = $('rule-search').value.trim().toLocaleLowerCase();
  let matches = 0, chosen = 0;
  for (const group of $('rules').querySelectorAll('.rule-group')) {
    let visible = 0, groupChosen = 0;
    for (const card of group.querySelectorAll('.rule-card')) {
      const state = selected.get(card.dataset.ruleId);
      const match = !query || card.dataset.search.includes(query);
      if (match) matches++;
      if (state.toggle.checked) {chosen++; groupChosen++;}
      // A preset sits inside the card of its general rule and shows with it.
      const nested = [...card.querySelectorAll('.rule-card')].some(inner => selected.get(inner.dataset.ruleId).toggle.checked);
      card.hidden = !card.classList.contains('preset-card') && !match && !state.toggle.checked && !nested;
      if (!card.hidden) visible++;
    }
    group.hidden = visible === 0;
    group.querySelector('.rule-group-count').textContent = `選択中 ${groupChosen} / ${group.querySelectorAll('.rule-card').length}`;
    if (query && visible) group.open = true;
  }
  $('rule-count').textContent = `選択中 ${chosen} 件${query ? `・検索結果 ${matches} 件（選択中も表示）` : ''}`;
  $('rule-empty').hidden = !query || matches !== 0;
}
function buildControls() {
  selected.clear(); hints.clear(); $('rules').replaceChildren(); $('hints').replaceChildren();
  const sharedGrids = new Map(), groups = new Map();
  const presets = new Map(profile.id === 'shading' ? (catalog.presets || []).map(preset => [preset.id, preset]) : []);
  for (const rule of profile.rules) {
    const groupName = ruleGroup(rule);
    if (!groups.has(groupName)) {
      const group = node('details', undefined, 'rule-group'); group.open = true;
      const summary = node('summary'); summary.append(node('span', groupName), node('span', '', 'rule-group-count'));
      group.append(summary); groups.set(groupName, group); $('rules').append(group);
    }
    const card = node('div', undefined, 'rule-card');
    card.dataset.ruleId = rule.identifier; card.dataset.search = `${rule.label} ${rule.summary} ${rule.identifier} ${groupName}`.toLocaleLowerCase();
    const label = node('label', undefined, 'rule-title');
    const toggle = document.createElement('input'); toggle.type = 'checkbox';
    toggle.checked = rule.required || profile.defaults.rules.includes(rule.identifier); toggle.disabled = rule.required;
    label.append(toggle, document.createTextNode(rule.label)); card.append(label, node('p', rule.summary));
    if (rule.requirements.max_cells < profile.board.max_cells) card.append(node('p', `このルールは最大${rule.requirements.max_cells}セルです。`));
    const parameters = new Map(), fields = node('div', undefined, 'parameters');
    for (const spec of rule.parameters) {
      if (!['integer', 'boolean', ...gridKinds].includes(spec.kind)) throw new Error('Unsupported parameter kind');
      const grid = gridKinds.includes(spec.kind);
      // Input syntax alone does not make two data sets the same parameter.
      const sharedKey = `${spec.kind}:${spec.name}`;
      if (grid && sharedGrids.has(sharedKey)) {parameters.set(spec.name, sharedGrids.get(sharedKey)); continue;}
      const field = document.createElement(grid ? 'textarea' : 'input'); field.dataset.kind = spec.kind; field.dataset.label = spec.label;
      if (!grid) field.type = spec.kind === 'boolean' ? 'checkbox' : 'number';
      if (spec.kind === 'boolean') field.checked = spec.default;
      else if (grid) {
        field.value = spec.default.map(row => row.map(n => n === null ? '.' : Array.isArray(n) ? n.join(',') : n).join(' ')).join('\n'); field.rows = 3; field.maxLength = 512; field.required = true;
        sharedGrids.set(sharedKey, field);
      }
      else {field.value = spec.default; field.min = spec.minimum; field.step = '1'; field.required = true;}
      const wrapper = node('label', spec.label, 'parameter'); wrapper.append(field); parameters.set(spec.name, field);
      if (grid) {
        const common = node('div', undefined, 'shared-parameters');
        const auto = document.createElement('input'); auto.type = 'checkbox'; auto.checked = true;
        const autoLabel = node('label', undefined, 'auto-grid');
        autoLabel.append(auto, document.createTextNode(spec.kind === 'region-map'
          ? `${spec.label.replace(/（.*$/, '')}をおまかせにする（生成のたびに、答えと一緒に部屋割りを作ります。下の欄に入力すると手入力に切り替わります）`
          : `${spec.label.replace(/（.*$/, '')}をおまかせにする（答えから作り、唯一解に必要な分だけ残します。下の欄に入力すると手入力に切り替わります）`));
        autoToggles.set(field, auto); auto.addEventListener('input', () => setAuto(field, auto.checked));
        // Typing a grid by hand takes over from the generator.
        field.addEventListener('input', () => setAuto(field, false));
        common.append(autoLabel, wrapper,
          node('p', spec.kind === 'region-map'
            ? '部屋を使うルールで共有します。盤面と同じ行・列数で、0以上の整数を空白区切りで入力します。各部屋は上下左右でつながる必要があります。'
            : spec.kind === 'run-clue-grid' ? 'セルを空白で区切り、. はヒントなし、0は黒なし、1,2は別々の黒い連続区間です。順序は問いません。'
            : spec.kind === 'marker-grid' ? '盤面と同じ行・列数で0（丸なし）か1（白の端点の丸）を入力します。数字の直線長ではありません。'
            : spec.name === 'orthogonal_counts' ? '数字を空白区切りで入力します。0も数字ヒントで、数字なしは . です。この数字だけではセルの色を固定しません。他のルールや固定ヒントで色が決まることはあります。'
            : spec.kind === 'clue-grid' ? '数字を空白区切りで入力します。0も数字ヒントで、数字なしは . です。数字マスは白として固定します。'
            : '盤面と同じ行・列数で、0〜99の整数を空白区切りで入力します。数字は問題に固定されます。0の意味は各ルールの説明を確認してください。'));
        $('rules').prepend(common); setAuto(field, !globalThis.puzzleBoxManualGrids);
      } else fields.append(wrapper);
    }
    card.append(fields); groups.get(groupName).append(card); selected.set(rule.identifier, {toggle, parameters});
    // A special case of a general rule is offered on that rule's card. Its own
    // card only appears for a link or file that already selects it.
    if (presets.has(rule.identifier)) card.classList.add('preset-card');
    toggle.addEventListener('input', () => {
      const query = $('rule-search').value.trim().toLocaleLowerCase();
      if (document.activeElement === toggle && !toggle.checked && query && !card.dataset.search.includes(query))
        $('rule-search').focus();
      updateRuleView();
    });
  }
  for (const [id, preset] of presets) {
    const card = $('rules').querySelector(`.rule-card[data-rule-id="${id}"]`);
    const general = $('rules').querySelector(`.rule-card[data-rule-id="${preset.of}"]`);
    const rule = profile.rules.find(item => item.identifier === preset.of);
    if (!card || !general || !rule) continue;
    const values = rule.parameters.filter(spec => Object.hasOwn(preset.parameters, spec.name)).map(spec => {
      const value = preset.parameters[spec.name];
      return `${spec.label}：${spec.kind === 'boolean' ? (value ? 'はい' : 'いいえ') : value}`;
    });
    card.append(node('p', `「${rule.label}」（${values.join('、')}）と同じ制約のプリセットです。`, 'preset-note'));
    general.dataset.search += ` ${card.dataset.search}`; general.append(card);
  }
  updateRuleView();
  for (const hint of profile.clues) {
    const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.checked = true;
    const label = node('label', undefined, 'hint'); label.append(toggle, document.createTextNode(hint.label));
    $('hints').append(label); hints.set(hint.identifier, toggle);
  }
}
function isCoupled() {return plan?.requirements.topology === 'rectangular-cell-centers';}
// One piece per colored region, row and column. The generated layout is the
// only clue. A tap marks or clears an excluded cell (drag to mark several); a
// double tap or right click places or removes a piece.
function isRegions() {return plan?.family === 'regions';}
function regionRooms() {return artifact?.clues.find(clue => clue.type === 'regions')?.rooms;}
const regionCycle = value => value === -1 ? 0 : value === 0 ? 1 : -1;
let lastTap;
function regionPointerDown(event, target) {
  const index = Number(target.dataset.target), now = performance.now();
  pressed = {button: target, time: now}; stroke = undefined;
  if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
  const doubled = event.button === 0 && lastTap?.index === index && now - lastTap.time < 400;
  if (event.button === 2 || doubled) {
    let before = input[index];
    const last = undoStack.at(-1);
    // Fold the double tap's first half into one step: × then piece is one move.
    if (doubled && lastTap.changed && last?.length === 1 && last[0].index === index) {
      undoStack.pop(); before = last[0].before; input[index] = before;
    }
    lastTap = undefined;
    applyStroke([{index, before, after: before === 1 ? -1 : 1}]);
    return;
  }
  const before = input[index], changed = before !== 1;
  if (changed) {
    applyStroke([{index, before, after: before === 0 ? -1 : 0}]);
    stroke = {pointer: event.pointerId, kind: 'cell', value: input[index], changes: undoStack.at(-1), seen: new Set([index]), keepPieces: true};
  }
  lastTap = {index, time: now, changed};
}
function renderRegions(reveal) {
  const rooms = regionRooms();
  const table = node('table', undefined, 'cell-board room-board region-board');
  table.setAttribute('aria-label', artifact ? '色分けした領域の盤面' : '盤面プレビュー');
  for (let r = 0; r < plan.rows; r++) {
    const tr = node('tr');
    for (let c = 0; c < plan.cols; c++) {
      const index = r * plan.cols + c, region = rooms?.[r][c];
      const value = reveal ? artifact.record.solution[r][c] : artifact ? input[index] : -1;
      const td = node('td');
      if (r === 0) td.classList.add('frame-top');
      if (r === plan.rows - 1) td.classList.add('frame-bottom');
      if (c === 0) td.classList.add('frame-left');
      if (c === plan.cols - 1) td.classList.add('frame-right');
      if (rooms) {
        td.dataset.region = region;
        for (const [side, dr, dc] of [['top', -1, 0], ['bottom', 1, 0], ['left', 0, -1], ['right', 0, 1]])
          if (rooms[r+dr]?.[c+dc] !== region) td.classList.add(`room-${side}`);
      }
      td.append(regionButton(index, r, c, value, reveal, region));
      tr.append(td);
    }
    table.append(tr);
  }
  $('board').replaceChildren(table);
  updateRegionStatus(reveal);
}
function regionButton(index, r, c, value, reveal, region) {
  const button = node('button', undefined, 'cell region-cell');
  button.type = 'button'; button.dataset.cellIndex = index; button.disabled = !artifact || reveal;
  if (region !== undefined) button.dataset.region = region;
  const paint = value => {
    button.dataset.value = value;
    button.replaceChildren(...(value === 1 ? [node('span', undefined, 'piece')] : value === 0 ? [node('span', '×', 'region-mark')] : []));
    button.setAttribute('aria-label', `${r+1}行${c+1}列${region === undefined ? '' : `（色${region+1}）`}: ${value === 1 ? 'コマ' : value === 0 ? '除外' : '空き'}`);
  };
  paint(value); button.dataset.target = index;
  painters.set(index, value => {paint(value); updateRegionStatus();});
  button.addEventListener('click', () => {
    if (!pointerHandledClick(button)) applyStroke([{index, before: input[index], after: regionCycle(input[index])}]);
  });
  return button;
}
// Show local rule breaks among placed pieces; this never reveals the answer.
function updateRegionStatus(reveal = showingAnswer) {
  const rooms = regionRooms(), status = $('piece-status');
  if (!rooms) {status.hidden = true; return;}
  const values = reveal ? artifact.record.solution.flat() : input;
  const pieces = values.flatMap((v, i) => v === 1 ? [[Math.floor(i / plan.cols), i % plan.cols, i]] : []);
  const bad = new Set();
  for (const [i, a] of pieces.entries()) for (const b of pieces.slice(i + 1)) {
    if (a[0] === b[0] || a[1] === b[1] || rooms[a[0]][a[1]] === rooms[b[0]][b[1]]
        || Math.max(Math.abs(a[0]-b[0]), Math.abs(a[1]-b[1])) <= 1) {bad.add(a[2]); bad.add(b[2]);}
  }
  for (const button of $('board').querySelectorAll('.region-cell'))
    button.classList.toggle('conflict', !reveal && bad.has(Number(button.dataset.cellIndex)));
  status.hidden = false;
  status.textContent = `コマ ${pieces.length} / ${plan.rows}` + (reveal ? '' : bad.size ? '・同じ行・列・色にあるか、隣り合うコマがあります（赤枠）'
    : pieces.length === plan.rows ? '・すべて置きました。「解答を確認」で確かめられます' : '');
}
function loopEdges() {
  const edges = [];
  const rows = plan.rows - Number(isCoupled()), cols = plan.cols - Number(isCoupled());
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) edges.push([r,c,r,c+1]);
  for (let r = 0; r < rows; r++) for (let c = 0; c <= cols; c++) edges.push([r,c,r+1,c]);
  return edges;
}
function edgeButton(edge, index, value, reveal, offset = 0) {
  const horizontal = edge[0] === edge[2], target = offset + index;
  const button = node('button', undefined, `edge ${horizontal ? 'horizontal' : 'vertical'}`);
  button.type = 'button'; button.dataset.edgeIndex = index;
  button.disabled = !artifact || fixed.has(target) || reveal;
  if (artifact && fixed.has(target)) button.classList.add('fixed');
  const paint = value => {
    button.dataset.value = value;
    button.textContent = value === 0 ? '×' : ''; // A line is drawn by CSS.
    button.setAttribute('aria-label', `${horizontal ? '横辺' : '縦辺'} ${edge[0]+1}行${edge[1]+1}列: ${value === -1 ? '未入力' : value === 0 ? '線なし' : '線あり'}${artifact && fixed.has(target) ? '（固定ヒント）' : ''}`);
  };
  paint(value); painters.set(target, paint); button.dataset.target = target;
  button.addEventListener('click', () => {if (!pointerHandledClick(button)) editAnswer(target, paint);});
  return button;
}
function renderLoop(reveal, channels) {
  const edges = loopEdges(), indices = new Map(edges.map((e, i) => [e.join(','), i]));
  const solution = new Set(artifact?.record.solution.map(e => e.join(',')) || []);
  const numbers = new Map((artifact?.clues || []).filter(c => c.type === 'cell-count').map(c => [`${c.row},${c.col}`, c.count]));
  const table = node('table', undefined, 'loop-board'); table.setAttribute('aria-label', 'ループ盤面');
  for (let r = 0; r <= 2 * plan.rows; r++) {
    const tr = node('tr');
    for (let c = 0; c <= 2 * plan.cols; c++) {
      const td = node('td');
      if (r % 2 === 0 && c % 2 === 0) {const dot = node('span', '●', 'vertex'); dot.setAttribute('aria-hidden', 'true'); td.append(dot);}
      else if (r % 2 && c % 2) {
        const count = channels.has('cell-counts') ? numbers.get(`${(r-1)/2},${(c-1)/2}`) : undefined;
        const clue = node('span', String(count ?? '·'), 'loop-clue');
        clue.setAttribute('aria-label', `${(r+1)/2}行${(c+1)/2}列の辺数: ${count ?? 'ヒントなし'}`); td.append(clue);
      } else {
        const horizontal = r % 2 === 0;
        const edge = horizontal ? [r/2,(c-1)/2,r/2,(c+1)/2] : [(r-1)/2,c/2,(r+1)/2,c/2];
        const index = indices.get(edge.join(','));
        td.append(edgeButton(edge, index, reveal ? Number(solution.has(edge.join(','))) : artifact ? input[index] : -1, reveal));
      }
      tr.append(td);
    }
    table.append(tr);
  }
  $('board').replaceChildren(table);
}
function renderCoupled(reveal) {
  const area = plan.rows * plan.cols, edges = loopEdges(), indices = new Map(edges.map((e, i) => [e.join(','), i]));
  const black = new Set(artifact?.record.solution.black_cells.map(c => c.join(',')) || []);
  const used = new Set(artifact?.record.solution.loop_edges.map(e => e.join(',')) || []);
  const table = node('table', undefined, 'coupled-board'); table.setAttribute('aria-label', '黒白とセル中心のループ盤面');
  for (let r = 0; r < 2*plan.rows-1; r++) {
    const tr = node('tr');
    for (let c = 0; c < 2*plan.cols-1; c++) {
      const td = node('td');
      if (r%2 === 0 && c%2 === 0) {
        const index = r/2*plan.cols+c/2;
        td.append(cellButton(index, r/2, c/2, reveal ? Number(black.has(`${r/2},${c/2}`)) : artifact ? input[index] : -1, reveal));
      } else if (r%2 !== c%2) {
        const edge = r%2 === 0 ? [r/2,(c-1)/2,r/2,(c+1)/2] : [(r-1)/2,c/2,(r+1)/2,c/2];
        const index = indices.get(edge.join(','));
        td.append(edgeButton(edge, index, reveal ? Number(used.has(edge.join(','))) : artifact ? input[area+index] : -1, reveal, area));
      }
      tr.append(td);
    }
    table.append(tr);
  }
  $('board').replaceChildren(table);
}
function chooseProfile(startRefresh = true, isolated = false) {
  if (!isolated) {clearTimeout(timer); ++revision;}
  profile = catalog.profiles.find(p => p.id === $('family').value);
  $('rows').value = profile.defaults.rows; $('cols').value = profile.defaults.cols;
  $('rows').max = $('cols').max = profile.id === 'regions' ? 9 : profile.board.max_cells;
  $('rows').min = profile.board.min_rows; $('cols').min = profile.board.min_cols;
  $('size-note').textContent = profile.id === 'regions' ? '4〜9の正方形の盤面です（行数と列数は同じ値になります）。色分けした領域は生成ごとに作られます。' : `最大${profile.board.max_cells}セル。選ぶルールにより上限が下がります。大きさとルールによっては時間内に生成できません。Seedが同じでも、環境の変更をまたぐ一致は保証しません。`;
  buildControls(); $('recipe-fields').disabled = false; if (startRefresh) refresh();
}
$('family').addEventListener('change', () => chooseProfile());
$('rule-search').addEventListener('input', event => {event.stopPropagation(); updateRuleView();});
$('rule-search').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
});
form.addEventListener('invalid', event => {
  const group = event.target.closest('.rule-group');
  if (group) group.open = true;
}, true);
form.addEventListener('input', event => {
  // The placement board is square: keep the other side in step.
  if (profile?.id === 'regions' && (event.target === $('rows') || event.target === $('cols')))
    $(event.target === $('rows') ? 'cols' : 'rows').value = event.target.value;
  setUrlField('share-url', ''); $('share-status').textContent = ''; cancelPendingShare(); ++settingsRevision; clearTimeout(timer); ++revision; clearArtifact(); $('generate').disabled = true; $('retry-plan').hidden = true;
  timer = setTimeout(refresh, 120);});
function installPuzzle(request, result, restored = false) {
$('retry-plan').hidden = true;
$('download').disabled = restored;
$('download-note').hidden = !restored;
assertRenderablePlan(result.plan, request);
assertRenderableClues(result.clues, result.plan, request);
artifact = result; plan = result.plan; fixed = new Set(); resetHistory(); clearNextStep();
$('next-step-panel').hidden = request.family !== 'shading';
const isLoop = plan.requirements.channels.find(c => c.name === 'answer')?.kind === 'binary-edges';
const area = plan.rows * plan.cols;
input = Array(isCoupled() ? area + loopEdges().length : isLoop ? loopEdges().length : area).fill(-1);
for (const grid of [plan.sight_counts, plan.island_areas, plan.endpoint_markers]) if (grid) for (let r = 0; r < plan.rows; r++) for (let c = 0; c < plan.cols; c++) {
  if (grid[r][c] > 0) {const index = r*plan.cols+c; input[index] = 0; fixed.add(index);}
}
for (const grid of [plan.neighbor_counts,plan.component_counts,plan.black_run_clues]) if (grid) for (let r = 0; r < plan.rows; r++) for (let c = 0; c < plan.cols; c++) {
  if (grid[r][c] !== null) {const index = r*plan.cols+c; input[index] = 0; fixed.add(index);}
}
for (const clue of result.clues) {
  let index, value;
  if (clue.type === 'edge' && (isLoop || isCoupled())) {
    index = (isCoupled() ? area : 0) + loopEdges().findIndex(e => e.join(',') === clue.edge.join(',')); value = clue.used;
  } else if (isCoupled() && clue.type === 'black') {index = clue.cell[0]*plan.cols+clue.cell[1]; value = clue.black;}
  else if (!isCoupled() && !isLoop && clue.type === 'cell') {index = clue.row*plan.cols+clue.col; value = clue.value;}
  else continue;
  input[index] = value; fixed.add(index);
}
$('entry-note').textContent = isRegions() ? 'タップで × を付け外し（なぞると続けて付けられます）。ダブルタップでコマを置く・取り除く。' : isCoupled() ? 'セルは押すたびに 黒 → 白（・）→ 未入力、辺は 線あり → 線なし（×）→ 未入力。両方を入力してください。' : isLoop ? '辺を押すたびに 線あり → 線なし（×）→ 未入力。なぞると同じ状態で続けて引けます。' : 'マスを押すたびに 黒 → 白（・）→ 未入力。なぞると同じ色で続けて塗れます。';
$('entry-help').textContent = isRegions() ? '右クリックでもコマを置けます。矢印キーで移動、Space/Enterで 空き → × → コマ の順に切り替え。' : '右クリックで逆順。矢印キーで移動、Space/Enterで切り替え。角に印のあるマス・辺は固定ヒントです。';
renderBoard(); renderGeneratedRules(request, result.clues); $('actions').hidden = false;
document.body.classList.add('has-puzzle'); setMode('play');
}
form.addEventListener('submit', async event => {
  event.preventDefault(); clearTimeout(timer);
  if (!plan || !form.reportValidity()) return;
  cancelPendingShare(); ++revision; clearArtifact(); renderBoard(); form.inert = true; $('generate').disabled = true;
  $('status').textContent = '生成・唯一解検証中…';
  try {
    const request = readRequest(), result = await post('/api/generate', request);
    if (result.status === 'ok') {
      if (result.evidence?.unique !== true || result.evidence?.irreducible !== true) {
        $('status').textContent = messages.unconfirmed; return;
      }
      const generatedGrids = request.rules.some(rule => Object.values(rule.parameters).includes('auto'));
      if (generatedGrids && !isFilledRequest(request, result.request)) {$('status').textContent = messages.unconfirmed; return;}
      installPuzzle(generatedGrids ? result.request : request, result);
      renderPlanDescription();
      $('status').textContent = result.evidence.method === 'region-search'
        ? `生成しました。ヒントは色分けした領域だけです。\n領域を${result.evidence.attempts}回作り直し、ほかの置き方がないことを探索とソルバーの両方で確認しました。`
        : `生成しました。唯一解・ヒント既約性を検証済み。\n${result.clues.length}個のヒント / ` + (result.evidence.method === 'cp-sat'
        ? `ソルバーで別解がないことを証明。${result.evidence.candidates}候補を探索。`
        : `${result.evidence.enumerated_boards}盤面を独立列挙して照合。`);
    } else $('status').textContent = messages[result.status] || `設定を確認してください。${result.message || ''}`;
  } catch (error) {
    if (error instanceof UnsupportedUiError) rejectUnsupportedUi();
    else $('status').textContent = '通信が途切れたか、待ち時間の上限に達しました。生成の成否は未確認です。サーバーで処理が続く場合は、終了後にもう一度お試しください。';
  }
  finally { form.inert = false; $('generate').disabled = !plan; }
});
function clearNextStep() {
  $('next-step-result').textContent = ''; $('next-step').disabled = false;
  $('board').querySelectorAll('.next-step-target, .next-step-evidence').forEach(cell => cell.classList.remove('next-step-target', 'next-step-evidence'));
}
$('next-step').addEventListener('click', () => {
  if (!artifact || artifact.request.family !== 'shading' || showingAnswer) return;
  const result = nextShadingStep(artifact.request, artifact.clues, input);
  $('board').querySelectorAll('.next-step-target, .next-step-evidence').forEach(cell => cell.classList.remove('next-step-target', 'next-step-evidence'));
  if (result.status === 'conflict') $('next-step-result').textContent = result.reason;
  else if (result.status === 'stalled') $('next-step-result').textContent = '対応する推論では次の一手が見つかりませんでした。他のルールや推論は調べていません。';
  else {
    const r = Math.floor(result.index / plan.cols) + 1, c = result.index % plan.cols + 1;
    $('board').querySelector(`[data-cell-index="${result.index}"]`)?.classList.add('next-step-target');
    for (const index of result.evidence.cells) if (index !== result.index)
      $('board').querySelector(`[data-cell-index="${index}"]`)?.classList.add('next-step-evidence');
    const evidenceDescription = result.evidence.kind === 'scope' ? '青枠と橙枠が根拠の対象範囲です。' :
      result.evidence.kind === 'terminals' ? '青枠は説明に使った2つの白マスです。通路全体を示すものではありません。' : '青枠は根拠の入力済みマスです。';
    $('next-step-result').textContent = `${r}行${c}列は${result.value ? '黒' : '白'}。根拠：${result.source}。${result.reason} 橙枠が次の一手。${evidenceDescription} 現在の入力が正しいと仮定した結論です。`;
  }
});
$('check').addEventListener('click', async () => {
  if (!artifact) return;
  cancelPendingShare();
  if (!isRegions() && input.includes(-1)) {$('answer-status').textContent = '未入力のマスまたは辺があります。'; return;}
  form.inert = $('board').inert = $('answer-buttons').inert = true;
  $('answer-status').textContent = 'サーバーでルールとヒントを確認中…';
  try {
    // Unmarked cells of a placement board simply hold no piece.
    const answer = isCoupled() ? {cells: input.slice(0, plan.rows*plan.cols), edges: input.slice(plan.rows*plan.cols)}
      : isRegions() ? input.map(value => Number(value === 1)) : [...input];
    const result = await post('/api/check', {format: isCoupled() ? 'puzzle-box/web-answer-v2' : 'puzzle-box/web-answer-v1', request: artifact.request, clues: artifact.clues, answer});
    $('answer-status').textContent = result.status === 'ok' && typeof result.correct === 'boolean'
      ? (result.correct ? (wankoSolved(), '正解です。すべてのルールとヒントを満たしています。') : 'まだ正解ではありません。ルールとヒントを確認してください。')
      : result.status === 'ok' || result.status === 'unconfirmed'
        ? '解答を検証できませんでした。正誤は未確定です。'
        : messages[result.status] || '解答を検証できませんでした。正誤は未確定です。';
  } catch {$('answer-status').textContent = '通信が途切れたか、待ち時間の上限に達しました。解答の正しさは未確認です。';}
  finally {
    form.inert = $('board').inert = $('answer-buttons').inert = false;
    (wankoCurrent?.solved ? $('wanko-next') : $('check')).focus();
  }
});
$('reveal').addEventListener('click', () => {
  if (!artifact) return;
  cancelPendingShare();
  showingAnswer = !showingAnswer; renderBoard(showingAnswer);
  if (showingAnswer && wankoCurrent && !wankoCurrent.solved) {wankoCurrent.revealed = true; renderWankoTally();} updateHistoryButtons(); clearNextStep();
  $('next-step').disabled = showingAnswer;
  $('reveal').textContent = showingAnswer ? '自分の解答へ戻る' : '答えを表示';
});
$('download').addEventListener('click', () => {
  if (!artifact) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(artifact.record, null, 2) + '\n'], {type: 'application/json'}));
  const link = node('a'); link.href = url; link.download = 'puzzle.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
async function loadCatalog() {
  catalogReady = false;
  $('retry-catalog').hidden = true;
  $('recipe-fields').disabled = true; form.setAttribute('aria-busy', 'true');
  $('status').textContent = 'ルールを読み込んでいます…';
  $('plan-note').textContent = 'ルールの宣言を読み込み中…';
  try {
    catalog = await fetchJsonWithTimeout('/api/catalog');
    if (catalog.format !== 'puzzle-box/web-catalog-v1') throw new Error('Unsupported catalog');
    $('budget').max = catalog.limits.max_budget_seconds;
    if (Number($('budget').value) > catalog.limits.max_budget_seconds) $('budget').value = catalog.limits.max_budget_seconds;
    if (catalog.hosting) {
      $('hosting-label').textContent = catalog.hosting.label + ' · セルと辺';
      $('hosting-note').textContent = `小盤面のWeb実験。計算は1回${catalog.hosting.budget_seconds}秒まで。混雑時や利用枠の上限では使えない場合があります。`;
    }
    $('capabilities').replaceChildren(...catalog.profiles.map(p =>
      node('li', `${p.label}：${p.rules.length}ルール、最大${p.board.max_cells}セル`)));
    $('family').replaceChildren();
    for (const p of catalog.profiles) {const option = node('option', p.label); option.value = p.id; $('family').append(option);}
    chooseProfile(false);
    $('recipe-fields').disabled = true;
    let loadingHash, loaded;
    do { loadingHash = location.hash; loaded = await restoreSharedSettings(); } while (loadingHash !== location.hash);
    catalogReady = true; $('wanko-begin').disabled = false;
    $('recipe-fields').disabled = false;
    if (loaded !== 'puzzle') refresh();
  } catch {
    $('recipe-fields').disabled = true;
    $('status').textContent = 'ルールを読み込めません。接続を確認して再試行してください。';
    $('plan-note').textContent = 'プレビューを表示できません。';
    $('retry-catalog').hidden = false; setMode('create');
  } finally { form.setAttribute('aria-busy', 'false'); document.body.classList.remove('restoring'); }
}
// The fragment stays in the browser, rather than being sent on every HTTP request.
const sharePrefix = '#settings-v1=';
const puzzlePrefix = '#puzzle-v1=';
const shareLimit = 8192;
function sameJson(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  const keys = Object.keys(a), other = Object.keys(b);
  return keys.length === other.length && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}
function decodeSharedSettings(hash = location.hash, prefix = sharePrefix) {
  if (!hash) return null;
  if (!hash.startsWith(prefix) || hash.length > shareLimit) throw new Error('unsupported link');
  const encoded = hash.slice(prefix.length);
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error('invalid encoding');
  const bytes = Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
}
function shareHash(request, prefix = sharePrefix) {
  const bytes = new TextEncoder().encode(JSON.stringify(request));
  const encoded = btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hash = prefix + encoded;
  if (hash.length > shareLimit) throw new Error('too long');
  return hash;
}
let validatingShare = false;
function applySharedSettings(request) {
  // Reconstruct through the actual controls and require an exact round trip.
  // This rejects unknown fields, changed catalog parameters and rule order.
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('invalid request');
  const candidate = catalog.profiles.find(p => p.id === request.family);
  if (!candidate || !Array.isArray(request.rules) || !Array.isArray(request.clue_kinds)) throw new Error('unknown profile');
  $('family').value = candidate.id; chooseProfile(false, validatingShare);
  for (const name of ['rows', 'cols', 'seed', 'budget_seconds']) {
    if (!Number.isSafeInteger(request[name])) throw new Error('invalid number');
    $(name === 'budget_seconds' ? 'budget' : name).value = request[name];
  }
  for (const state of selected.values()) state.toggle.checked = false;
  const shared = new Map();
  for (const rule of request.rules) {
    const state = selected.get(rule?.id);
    if (!state || state.toggle.checked || !rule.parameters || typeof rule.parameters !== 'object' || Array.isArray(rule.parameters)) throw new Error('unknown rule');
    state.toggle.checked = true;
    for (const [name, field] of state.parameters) {
      if (!Object.hasOwn(rule.parameters, name)) throw new Error('missing parameter');
      const value = rule.parameters[name];
      if (gridKinds.includes(field.dataset.kind) && value === 'auto') {
        if (shared.has(field) && shared.get(field) !== value) throw new Error('invalid shared grid');
        shared.set(field, value); setAuto(field, true);
      } else if (gridKinds.includes(field.dataset.kind)) {
        if (!Array.isArray(value) || value.length > 100 || value.some(row => !Array.isArray(row) || row.length > 100 || row.some(n => !(n === null || Number.isSafeInteger(n) || (Array.isArray(n) && n.length <= 8 && n.every(Number.isSafeInteger)))))) throw new Error('invalid grid');
        const text = value.map(row => row.map(n => n === null ? '.' : Array.isArray(n) ? n.join(',') : n).join(' ')).join('\n');
        if (text.length > 512 || (shared.has(field) && shared.get(field) !== text)) throw new Error('invalid shared grid');
        shared.set(field, text); setAuto(field, false); field.value = text;
      } else if (field.type === 'checkbox') {
        if (typeof value !== 'boolean') throw new Error('invalid boolean'); field.checked = value;
      } else {
        if (!Number.isSafeInteger(value)) throw new Error('invalid parameter'); field.value = value;
      }
    }
  }
  for (const rule of profile.rules) if (rule.required && !selected.get(rule.identifier).toggle.checked) throw new Error('missing required rule');
  for (const [id, toggle] of hints) toggle.checked = request.clue_kinds.includes(id);
  syncParameters();
  if (!form.checkValidity() || !sameJson(readRequest(), request)) throw new Error('settings cannot be represented');
}
// Validate against a detached copy of the real controls. Invalid links never
// touch the live form, generated puzzle, or answer. This section is synchronous.
function validateSharedControls(request) {
  const saved = {$, form, profile, selected, hints, artifact};
  const detached = document.implementation.createHTMLDocument('');
  detached.replaceChild(detached.importNode(document.documentElement, true), detached.documentElement);
  try {
    $ = id => detached.getElementById(id); form = $('recipe-form');
    selected = new Map(); hints = new Map(); validatingShare = true;
    applySharedSettings(request);
  } finally {
    ({$, form, profile, selected, hints, artifact} = saved); validatingShare = false;
  }
}
// Wanko-soba mode: serve verified puzzles from a prebuilt bank, one after
// another, without asking the server to generate. Answers are still checked
// by the server like any other puzzle.
function renderWankoTally() {
  const {request, revealed, solved} = wankoCurrent;
  const rules = request.rules.map(({id}) => catalog.profiles.find(p => p.id === request.family).rules.find(rule => rule.identifier === id).label);
  $('wanko-tally').replaceChildren(node('strong', `${wankoServed}杯目`), ` · 完食 ${wankoSolvedCount}杯`,
    node('span', `${request.rows} × ${request.cols} · ${rules.join(' ＋ ')}`, 'wanko-rules'));
  $('wanko-status').textContent = solved ? '完食！ 次の一杯をどうぞ。' : revealed ? '答えを見た一杯は完食に数えません。' : '';
  $('wanko-next').classList.toggle('ready', Boolean(solved));
}
function wankoSolved() {
  if (!wankoCurrent || wankoCurrent.solved || wankoCurrent.revealed || showingAnswer) return;
  wankoCurrent.solved = true; ++wankoSolvedCount; renderWankoTally();
}
async function serveWanko(same) {
  if (!catalogReady || wankoLoading || form.inert || (same && !wankoCurrent)) return;
  const startRevision = revision, current = wankoCurrent?.item;
  wankoLoading = true;
  for (const id of ['wanko-begin', 'wanko-next', 'wanko-same']) $(id).disabled = true;
  const say = text => {$(current ? 'wanko-status' : 'wanko-begin-status').textContent = text;};
  if (!wankoDeck) say('問題を読み込んでいます…');
  try {
    if (!wankoDeck) wankoDeck = new WankoDeck(await fetchJsonWithTimeout('/wanko-bank.json'));
    say('');
    if (revision !== startRevision || form.inert) return;
    const item = wankoDeck.pick(current, same), {request} = item;
    if (item.status !== 'ok' || item.evidence?.unique !== true || item.evidence?.irreducible !== true)
      throw new Error('unverified wanko puzzle');
    validateSharedControls(request);
    assertRenderablePlan(item.plan, request);
    assertRenderableClues(item.clues, item.plan, request);
    cancelPendingShare(); clearTimeout(timer); ++settingsRevision; ++revision;
    setUrlField('share-url', ''); $('share-status').textContent = '';
    applySharedSettings(request); clearArtifact();
    // installPuzzle keeps its own copy; the deck compares bank entries by identity.
    installPuzzle(request, structuredClone(item));
    renderPlanDescription(); $('generate').disabled = false;
    $('status').textContent = 'わんこそば：事前に唯一解・ヒント既約性を検証した問題です。';
    wankoCurrent = {item, request, solved: false, revealed: false}; ++wankoServed;
    document.body.classList.add('wanko'); $('wanko-bar').hidden = false; renderWankoTally();
    window.scrollTo(0, 0);
  } catch {
    say('問題を読み込めませんでした。もう一度お試しください。');
  } finally {
    wankoLoading = false;
    for (const id of ['wanko-begin', 'wanko-next', 'wanko-same']) $(id).disabled = false;
  }
}
$('wanko-begin').addEventListener('click', () => serveWanko(false));
$('wanko-next').addEventListener('click', () => serveWanko(false));
$('wanko-same').addEventListener('click', () => serveWanko(true));

let shareNavigation = 0, catalogReady = false, sharePending = false;
function cancelPendingShare() {
  if (!sharePending) return false;
  ++shareNavigation; sharePending = false;
  $('navigation-status').textContent = '作業が変更されたため、共有URLの読み込みを中止しました。';
  return true;
}
function labelSharedLoad(hash) {
  $('load-shared-settings').textContent = hash.startsWith(puzzlePrefix) ? 'URLの問題を読み込む（現在の問題・回答は消えます）' : 'URLの設定を読み込む（現在の問題・回答は消えます）';
}
async function restoreSharedSettings() {
  const hash = location.hash, navigation = ++shareNavigation;
  if (!hash) {sharePending = false; return;}
  sharePending = true;
  try {
    const isPuzzle = hash.startsWith(puzzlePrefix);
    const payload = decodeSharedSettings(hash, isPuzzle ? puzzlePrefix : sharePrefix);
    if (isPuzzle && (!payload || Object.keys(payload).sort().join(',') !== 'clues,format,request' || payload.format !== 'puzzle-box/web-puzzle-v1')) throw new Error('invalid puzzle');
    const request = isPuzzle ? payload.request : payload;
    validateSharedControls(request);
    const result = await post(isPuzzle ? '/api/restore' : '/api/plan', isPuzzle ? payload : request);
    if (result.status !== 'ok') {
      if (isPuzzle && ['timeout', 'unconfirmed', 'busy'].includes(result.status)) throw new Error('unconfirmed puzzle');
      throw new Error('invalid plan');
    }
    assertRenderablePlan(result.plan, request);
    if (isPuzzle) {
      if (!sameJson(result.request, request) || !sameJson(result.clues, payload.clues) || !result.record?.solution) throw new Error('invalid restored result');
      assertRenderableClues(result.clues, result.plan, request);
    }
    if (navigation !== shareNavigation || hash !== location.hash || form.inert) return;
    applySharedSettings(request); ++settingsRevision;
    if (isPuzzle) { ++revision; clearArtifact(); installPuzzle(request, result, true); $('generate').disabled = false; renderPlanDescription(); $('status').textContent = '共有された問題を開きました。唯一解を検証済みです。'; }
    setUrlField('share-url', ''); $('load-shared-settings').hidden = true;
    $('navigation-status').textContent = ''; $('share-status').textContent = isPuzzle ? '共有された問題を読み込みました。' : '共有された設定を読み込みました。';
    return isPuzzle ? 'puzzle' : true;
  } catch (error) {
    if (navigation === shareNavigation && hash === location.hash) {
      $('share-status').textContent = error.message === 'unconfirmed puzzle' ? '時間切れまたは通信等により唯一解を確認できませんでした。問題が無効とは限りません。後でもう一度お試しください。' : '共有URLを読み込めませんでした。URL、接続、対応バージョンを確認してください。';
      labelSharedLoad(hash); $('load-shared-settings').hidden = false;
      if (!artifact) setMode('create'); // The reason is reported beside the settings.
      $('navigation-status').textContent = '共有URLはまだ読み込まれていません。現在の設定と解答は維持されています。';
    }
  } finally {
    if (navigation === shareNavigation) sharePending = false;
  }
}
$('share-settings').addEventListener('click', async () => {
  try {
    if (!plan || $('generate').disabled || !form.reportValidity()) throw new Error('invalid');
    const cancelledShare = cancelPendingShare();
    const url = new URL(location.pathname, location.origin); url.hash = shareHash(readRequest());
    const copiedRevision = settingsRevision;
    setUrlField('share-url', url.href);
    $('share-url').select();
    try {
      await navigator.clipboard.writeText(url.href);
      $('share-status').textContent = copiedRevision === settingsRevision ? '共有URLをコピーしました。' : '設定変更前のURLがコピーされました。現在の設定で作り直してください。';
    } catch {
      $('share-status').textContent = copiedRevision === settingsRevision && $('share-url').value === url.href
        ? '共有URL欄からコピーして共有してください。' : '設定またはURLが変更されました。共有URLを作り直してください。';
    }
    if (cancelledShare) $('share-status').textContent += ' 共有設定の読み込みは中止しました。';
  } catch { $('share-status').textContent = '設定を確認してください。URLが長すぎる場合は設定を減らしてください。'; setUrlField('share-url', ''); }
});
$('share-puzzle').addEventListener('click', async () => {
  if (!artifact) return;
  const copiedArtifact = artifact;
  const cancelledShare = cancelPendingShare();
  try {
    const payload = {format: 'puzzle-box/web-puzzle-v1', request: copiedArtifact.request, clues: copiedArtifact.clues};
    const url = new URL(location.pathname, location.origin); url.hash = shareHash(payload, puzzlePrefix);
    setUrlField('puzzle-url', url.href); $('puzzle-url').select();
    try {
      await navigator.clipboard.writeText(url.href);
      $('puzzle-share-status').textContent = artifact === copiedArtifact && $('puzzle-url').value === url.href
        ? '問題のURLをコピーしました。' : '前の問題のURLをコピーしました。現在の問題のURLを作り直してください。';
    } catch {
      $('puzzle-share-status').textContent = artifact === copiedArtifact && $('puzzle-url').value === url.href
        ? '問題のURLを手動でコピーしてください。' : '問題またはURLが変わりました。共有URLを作り直してください。';
    }
    if (cancelledShare) $('puzzle-share-status').textContent += ' 共有URLの読み込みは中止しました。';
  } catch { setUrlField('puzzle-url', ''); $('puzzle-share-status').textContent = 'URLが長すぎるため共有できません。'; }
});
// Hash navigation never replaces the current work without an explicit action.
window.addEventListener('hashchange', () => {
  if (!catalogReady) return; // Initial loading reads the latest location.
  ++shareNavigation; sharePending = false;
  setUrlField('share-url', ''); $('share-status').textContent = '';
  $('load-shared-settings').hidden = !location.hash;
  labelSharedLoad(location.hash);
  $('navigation-status').textContent = location.hash
    ? 'URLが変わりました。現在の設定と解答は維持されています。新しいURLはまだ読み込まれていません。読み込むと現在の問題と回答は消えます。'
    : 'URLが変わりました。現在の設定と解答は維持されています。';
});
$('load-shared-settings').addEventListener('click', async () => {
  if (form.inert) return;
  const loaded = await restoreSharedSettings();
  if (loaded && loaded !== 'puzzle') refresh();
});

$('retry-catalog').addEventListener('click', loadCatalog);
$('retry-plan').addEventListener('click', () => {clearTimeout(timer); refresh();});
if (location.hash.startsWith(puzzlePrefix)) {setMode('play'); document.body.classList.add('restoring');}
loadCatalog();
