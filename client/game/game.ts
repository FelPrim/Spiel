// client/game/game.ts
import { MapView } from '../shared/mapview';
import {
    applyTurn,
    createInitialState,
    fromJSON,
    INITIAL_ECONOMY,
    INITIAL_TREASURY,
    orderToJSON,
    ordersFromJSON,
    ordersToJSON,
    toJSON,
    validateOrders,
    type GameState,
    type Order,
    type SerializedGameState,
    type SerializedOrder,
    type Tile,
} from '../../shared/game';

import type {
    SseEvent,
    WhoamiResponse,
    HistoryResponse,
} from '../../shared/protocol';
import {
    clearArrows,
    drawArrow,
    drawRetreat,
    drawSupportAttack,
    drawSupportDefense,
} from './arrow';
import { initOrderTooltips, tipKeyForOrderType } from './tooltips';
import { t, initClientI18n, onLangChange, localizeServerMessage } from '../../shared/i18n/i18n';
import { initEndGame, renderEndGame, endGameIsOver, showGameOver, type StandingRow } from './endgame';
import type { StandingEntry, StandingsResponse } from '../../shared/protocol';

const urlParams = new URLSearchParams(location.search);
const IS_TUTORIAL = urlParams.get('tutorial') === '1';

const CODE = IS_TUTORIAL
    ? null
    : (urlParams.get('code') || sessionStorage.getItem('lobbyCode'));

type BotDifficulty = 'easy' | 'hard';
const BOT_DIFFICULTY: BotDifficulty =
    urlParams.get('difficulty') === 'hard' ? 'hard' : 'easy';


if (!IS_TUTORIAL && !CODE) {
    location.href = '../index.html';
    throw new Error('no lobby code');
}

function requireEl<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Элемент #${id} не найден`);
    return el as T;
}

// ==================== DOM ====================
const viewport        = requireEl<HTMLDivElement>('viewport');
const mapStatus       = requireEl<HTMLDivElement>('map-status');
const turnNumberEl    = requireEl<HTMLSpanElement>('turn-number');
const countryNameEl   = requireEl<HTMLDivElement>('country-name');
const countryTreasEl  = requireEl<HTMLDivElement>('country-treasury');
const countryTilesEl  = requireEl<HTMLDivElement>('country-tiles');
const countEl         = requireEl<HTMLSpanElement>('participants-count');
const listEl          = requireEl<HTMLUListElement>('participants-list');
const afkBtn          = requireEl<HTMLButtonElement>('afk-toggle');
const backToMainEl    = requireEl<HTMLAnchorElement>('back-to-main');
const participantsPanel = requireEl<HTMLDivElement>('participants-panel');
const afkPanel          = requireEl<HTMLDivElement>('afk-panel');

const ordersPanel     = requireEl<HTMLDivElement>('orders-panel');
const ordersListEl    = requireEl<HTMLUListElement>('orders-list');
const readyBtn        = requireEl<HTMLButtonElement>('ready-btn');

const ordersButtonsEl = requireEl<HTMLDivElement>('orders-buttons');

const investStatusEl  = requireEl<HTMLDivElement>('invest-status');
const investAmountEl  = requireEl<HTMLInputElement>('invest-amount');
const keepAmountEl    = requireEl<HTMLInputElement>('keep-amount');
const investCountEl   = requireEl<HTMLSpanElement>('invest-count');
const investClearEl   = requireEl<HTMLButtonElement>('invest-clear');
const ordersWarningEl = requireEl<HTMLDivElement>('orders-warning');

const troopModal      = requireEl<HTMLDivElement>('troop-modal');
const troopOverlayEl  = requireEl<HTMLDivElement>('troop-overlay');
const troopTitleEl    = requireEl<HTMLDivElement>('troop-title');
const troopMaxEl      = requireEl<HTMLDivElement>('troop-max');
const troopInfGroupEl    = requireEl<HTMLDivElement>('troop-inf-group');
const troopCanGroupEl    = requireEl<HTMLDivElement>('troop-can-group');
const troopInfEl         = requireEl<HTMLInputElement>('troop-inf');
const troopCanEl         = requireEl<HTMLInputElement>('troop-can');
const troopInfPctEl      = requireEl<HTMLInputElement>('troop-inf-pct');
const troopCanPctEl      = requireEl<HTMLInputElement>('troop-can-pct');
const troopInfSliderEl   = requireEl<HTMLInputElement>('troop-inf-slider');
const troopCanSliderEl   = requireEl<HTMLInputElement>('troop-can-slider');
const troopOkEl          = requireEl<HTMLButtonElement>('troop-ok');
const troopCancelEl      = requireEl<HTMLButtonElement>('troop-cancel');

const moneyModal      = requireEl<HTMLDivElement>('money-modal');
const moneyOverlayEl  = requireEl<HTMLDivElement>('money-overlay');
const moneyTitleEl    = requireEl<HTMLDivElement>('money-title');
const moneyMaxEl      = requireEl<HTMLDivElement>('money-max');
const moneyLabelEl    = requireEl<HTMLSpanElement>('money-label');
const moneyInputEl    = requireEl<HTMLInputElement>('money-input');
const moneyOkEl       = requireEl<HTMLButtonElement>('money-ok');
const moneyCancelEl   = requireEl<HTMLButtonElement>('money-cancel');

const confirmModal    = requireEl<HTMLDivElement>('confirm-modal');
const confirmOverlay  = requireEl<HTMLDivElement>('confirm-overlay');
const confirmTitleEl  = requireEl<HTMLDivElement>('confirm-title');
const confirmBodyEl   = requireEl<HTMLDivElement>('confirm-body');
const confirmOkEl     = requireEl<HTMLButtonElement>('confirm-ok');
const confirmCancelEl = requireEl<HTMLButtonElement>('confirm-cancel');

const renameModal     = requireEl<HTMLDivElement>('rename-modal');
const renameOverlay   = requireEl<HTMLDivElement>('rename-overlay');
const renameInputEl   = requireEl<HTMLInputElement>('rename-input');
const renameOkEl      = requireEl<HTMLButtonElement>('rename-ok');
const renameCancelEl  = requireEl<HTMLButtonElement>('rename-cancel');

const countryColorEl = requireEl<HTMLInputElement>('country-color');

const turnViewBar     = requireEl<HTMLDivElement>('turn-view-bar');
const forwardBtn      = requireEl<HTMLButtonElement>('forward-btn');
const backBtn         = requireEl<HTMLButtonElement>('back-btn');
const ordersHintEl    = requireEl<HTMLDivElement>('orders-hint');

const orderBuyBtn     = requireEl<HTMLButtonElement>('order-buy-btn');
const ordersResetBtn  = requireEl<HTMLButtonElement>('orders-reset-btn');
const orderBuyModal   = requireEl<HTMLDivElement>('order-buy-modal');
const orderBuyOverlay = requireEl<HTMLDivElement>('order-buy-overlay');
const orderBuyBudgetEl= requireEl<HTMLDivElement>('order-buy-budget');
const orderBuyInfEl   = requireEl<HTMLInputElement>('order-buy-inf');
const orderBuyCanEl   = requireEl<HTMLInputElement>('order-buy-can');
const orderBuyCostEl  = requireEl<HTMLDivElement>('order-buy-cost');
const orderBuyOkEl    = requireEl<HTMLButtonElement>('order-buy-ok');
const orderBuyCancelEl= requireEl<HTMLButtonElement>('order-buy-cancel');



const mapView = new MapView(viewport);
mapView.onStatus(text => { mapStatus.textContent = text; });
mapView.setSelectionMode('tile');

initOrderTooltips();
initClientI18n();
onLangChange(() => renderAll());
initEndGame({
	exitHref: '../index.html',
	onVote: (next) => { void sendEndVote(next); },
	onReviewTurns: () => {
		const steps = viewSteps();
		if (currentStepPos(steps) > 0) navigateBy(-1);
		else renderAll();
	},
});
// ==================== Состояние ====================
let myUsername: string | null = null;
let youAreHost = false;
let yourCountryIdx: number | null = null;

let currentState: GameState | null = null;
let lastParticipants: string[] = [];
let lastHost: string | null = null;
let lastMapVersion = -1;
let isAfk = false;
let lastAfk: Set<string> = new Set();

let paintedEconomyView = false;

let pendingOrders: Order[] = [];
let myReady = false;

let endYou = false;
let endPending = false;

let gameIsOver = false;
let tutorialEndVote = false;

type OrderMode =
    | 'move'
    | 'supportAttack'
    | 'supportDefense'
    | 'invest'
    | 'gift'
    | 'retreat'
    | 'rename'
    | 'none';

let activeMode: OrderMode = 'move';
let botAttackMode = false;


let tutorialBgImg: HTMLImageElement | null = null;

function updateTutorialBackground(_turn: number): void {
    if (!IS_TUTORIAL || !tutorialBgImg) return;
    const src = '/tutorial3.png';
    if (tutorialBgImg.dataset.bgSrc !== src) {
        tutorialBgImg.dataset.bgSrc = src;
        tutorialBgImg.src = src;
    }
}




interface ModeSelection { tiles: number[]; }
let modeSelection: ModeSelection = { tiles: [] };

/**
 * Persistent-выбор тайлов для инвестиций. Хранится параллельно с
 * `pendingOrders`: в последнем всегда есть ровно один Order 1,
 * отражающий текущее состояние `investmentTiles` + `#invest-amount`.
 * Значения переживают ходы; сбрасываются только кнопкой «Очистить»
 * или «Сбросить все приказы».
 */
let investmentTiles: Set<number> = new Set();
let keepAmount = 0;

/** Цвета подсветки тайлов для пошаговых режимов. */
const HL_GREEN     = '#22c55e';   // источник / from
const HL_ORANGE    = '#f59e0b';   // промежуточная цель (target_from)
const HL_RED       = '#ef4444';   // конечная цель (target_to / to)
const HL_INVEST    = '#ffffff';   // выбранные тайлы для инвестиций (persistent)
const HL_CANDIDATE = '#ffffff';   // «сюда можно кликнуть следующим шагом»

/** Имена провинций: tileId → name. Обновляется по SSE `renames`. */
let tileNames = new Map<number, string>();
/** Переопределения цветов стран: countryIdx → 0xRRGGBB. Обновляется по SSE `countryColors`. */
let countryColors = new Map<number, number>();
/** countryIdx → username. Заполняется из SSE `countries` + порядка /start. */
let countryOwners = new Map<number, string>();
/** Накопленные приказы из SSE `ordersBatch`. Хост применяет их в resolveTurn. */
let accumulatedOrders: SerializedOrder[] = [];

// ==================== Лента ходов ====================

interface TurnEntry {
    turn: number;
    movement: SerializedGameState | null;
    final: SerializedGameState;
    orders: SerializedOrder[];
}

let turns: TurnEntry[] = [];
let viewingIndex = 0;
/**
 * Фаза внутри записи. Запись i хранит ДВА снимка одного перехода:
 * movement (середина хода) и final (результат). Раньше фаза выводилась
 * из индекса, и у последней записи всегда брался final — движение
 * свежего хода было недостижимо, «Назад» прыгало на предпоследний ход.
 */
let viewingPhase: 'movement' | 'final' = 'final';

const parsedCache = new Map<string, GameState>();

/** Живой вид = final последней записи. Всё остальное — история. */
function isAtLive(): boolean {
    return turns.length > 0
        && viewingIndex === turns.length - 1
        && viewingPhase === 'final';
}

function isViewingHistory(): boolean {
    return turns.length > 0 && !isAtLive();
}

/** Фаза текущего вида с учётом наличия movement-снимка. */
function currentPhase(): 'movement' | 'final' {
    const e = turns[viewingIndex];
    return e && e.movement && viewingPhase === 'movement' ? 'movement' : 'final';
}

interface ViewStep { index: number; phase: 'movement' | 'final'; }

/** Плоская лента шагов: движение → итог для каждого хода. */
function viewSteps(): ViewStep[] {
    const steps: ViewStep[] = [];
    for (let i = 0; i < turns.length; i++) {
        if (turns[i]!.movement) steps.push({ index: i, phase: 'movement' });
        steps.push({ index: i, phase: 'final' });
    }
    return steps;
}

function currentStepPos(steps: ViewStep[]): number {
    const phase = currentPhase();
    for (let i = 0; i < steps.length; i++) {
        if (steps[i]!.index === viewingIndex && steps[i]!.phase === phase) return i;
    }
    return Math.max(0, steps.length - 1);
}

function getDisplayState(): GameState | null {
    if (turns.length === 0) return null;
    const e = turns[viewingIndex];
    if (!e) return null;
    if (isAtLive()) return currentState;
    const phase = currentPhase();
    const key = `${viewingIndex}-${phase}`;
    const cached = parsedCache.get(key);
    if (cached) return cached;
    const src = phase === 'movement' && e.movement ? e.movement : e.final;
    const parsed = fromJSON(src);
    parsedCache.set(key, parsed);
    return parsed;
}

// ==================== Рендер ====================

function renderOwners(state: GameState | null): void {
	if (!state) return;
		paintedEconomyView = isEconomyViewActive();
	if (paintedEconomyView) {
		renderEconomyColors(state);
		return;
	}
	const info = mapView.loadedMapData?.info;
	if (!info) return;
	const list: Array<{ tileId: number; color?: number }> = [];
	for (let ci = 0; ci < state.countries.length; ci++) {
	  const c = state.countries[ci];
	  if (!c || c.capital == null) continue;
	  const color = countryColors.get(ci) ?? info.colors[c.capital.id];
	  for (const t of c.tiles) {
		list.push({ tileId: t.id, color });
	  }
	}
	mapView.setCountries(list);
}

interface ArmyBadge {
    inf: number;
    can: number;
    color?: string;
}

function renderArmies(state: GameState | null): void {
    if (!state) return;
    if (isEconomyViewActive()) {
        renderEconomyNumbers(state);
        return;
    }
    const info = mapView.loadedMapData?.info;
    const live = !isViewingHistory();
    const byTileId = new Map<number, Array<{ inf: number; can: number; color?: string }>>();

    const colorOf = (
	  owner: { id: number; capital: Tile | null } | null | undefined,
	): string | undefined => {
	  if (!owner) return undefined;
	  let col: number | undefined = countryColors.get(owner.id);
	  if (col == null) {
		if (!owner.capital || !info) return undefined;
		col = info.colors[owner.capital.id];
	  }
	  if (col == null) return undefined;
	  return '#' + (col >>> 0).toString(16).padStart(6, '0');
	};

    // ── Превью покупок в live-режиме ──
    // pending Order 4 ещё не применён. Если своя столица — прибавляем
    // к defenders; если оккупированная — показываем отдельным
    // phantom-бейджем ниже defenders (как это будет после applyTurn).
    let myBuyInf = 0, myBuyCan = 0;
    let myCapitalId: number | null = null;
    let myCapitalOwned = false;
    if (live && yourCountryIdx != null) {
        const me = state.countries[yourCountryIdx];
        const cap = me?.capital ?? null;
        if (cap) {
            myCapitalId = cap.id;
            myCapitalOwned = cap.owner != null && cap.owner.id === yourCountryIdx;
        }
        for (const o of pendingOrders) {
            if (o.type === 4) {
                myBuyInf += o.infantry;
                myBuyCan += o.cannons;
            }
        }
    }

    for (const tile of state.tiles) {
        const badges: Array<{ inf: number; can: number; color?: string }> = [];

        // 1. Garrison (defenders). В live — за вычетом pending
        // приказов из этого тайла (Order 6/7/8), плюс pending покупки
        // в свою столицу.
        let inf = tile.defenders.army.infantry;
        let can = tile.defenders.army.cannons;
        if (live) {
            const claimed = claimedFrom(tile.id);
            inf = Math.max(0, inf - claimed.inf);
            can = Math.max(0, can - claimed.can);
        }
        if (myCapitalOwned && myCapitalId === tile.id) {
            inf += myBuyInf;
            can += myBuyCan;
        }
        if (inf > 0 || can > 0) {
            badges.push({ inf, can, color: colorOf(tile.owner) });
        }

        // 2. Phantom arrivals (Order 4 в оккупированной столице) —
        // из уже применённого состояния (movement-снимок или история).
        // В финале хода arrived пуст, поэтому «живых» фантомов тут нет.
        for (let i = 0; i < tile.neighbours.length; i++) {
            const g = tile.arrived[i];
            if (!g || !g.phantomOwner) continue;
            if (g.army.infantry === 0 && g.army.cannons === 0) continue;
            badges.push({
                inf: g.army.infantry,
                can: g.army.cannons,
                color: colorOf(g.phantomOwner),
            });
        }

        // 3. Live-превью фантома: pending Order 4 в оккупированной
        // столице, до применения хода.
        if (
            live
            && !myCapitalOwned
            && myCapitalId === tile.id
            && (myBuyInf > 0 || myBuyCan > 0)
            && yourCountryIdx != null
        ) {
            const me = state.countries[yourCountryIdx];
            badges.push({ inf: myBuyInf, can: myBuyCan, color: colorOf(me) });
        }

        if (badges.length > 0) byTileId.set(tile.id, badges);
    }
    mapView.setArmies(byTileId);
}

function renderLabels(): void {
    mapView.setTileLabels(tileNames);
}

function ownerColor(ownerIdx: number | undefined): string {
    if (ownerIdx == null) return '#e11d48';
    const override = countryColors.get(ownerIdx);
    if (override != null) {
      return '#' + (override >>> 0).toString(16).padStart(6, '0');
    }
    const info = mapView.loadedMapData?.info;
    if (!info || !currentState) return '#e11d48';
    const c = currentState.countries[ownerIdx];
    if (!c || c.capital == null) return '#e11d48';
    const col = info.colors[c.capital.id];
    if (col == null) return '#e11d48';
    return '#' + (col >>> 0).toString(16).padStart(6, '0');
}


// ==================== Завершение по соглашению ====================
function buildStandingRows(state: GameState | null): StandingRow[] {
	if (!state) return [];
	const rows: StandingRow[] = state.countries.map(c => {
		let eco = 0;
		for (const tile of c.tiles) eco += tile.economy;
		return {
			countryIdx: c.id,
			username: usernameOfCountry(c.id),
			economy: Math.round(eco * 1000) / 1000,
			tiles: c.tiles.length,
			treasury: c.treasury,
			rank: 0,
			color: ownerColor(c.id),
			label: t('game.country', { id: c.id }),
		};
	});
	rows.sort((a, b) => b.economy - a.economy || b.tiles - a.tiles || a.countryIdx - b.countryIdx);
	let prev: number | null = null;
	let rank = 0;
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i]!;
		if (prev === null || Math.abs(r.economy - prev) > 1e-9) { rank = i + 1; prev = r.economy; }
		r.rank = rank;
	}
	return rows;
}

function usernameOfCountry(idx: number): string | null {
	if (IS_TUTORIAL) {
		if (idx === TUTORIAL_PLAYER_IDX) return myUsername;
		if (idx === TUTORIAL_BOT_IDX) return t('game.bot');
		return null;
	}
	return countryOwners.get(idx) ?? null;
}

function rowsFromEntries(entries: StandingEntry[]): StandingRow[] {
	return entries.map(e => ({
		countryIdx: e.countryIdx,
		username: e.username,
		economy: e.economy,
		tiles: e.tiles,
		treasury: e.treasury,
		rank: e.rank,
		color: ownerColor(e.countryIdx),
		label: t('game.country', { id: e.countryIdx }),
	}));
}

function endVoteForced(): boolean {
	if (isAfk) return true;
	const me = currentState?.countries[yourCountryIdx ?? -1];
	return me != null && me.tiles.length === 0;
}

function renderEndGamePanel(): void {
	renderEndGame({
		visible: turns.length > 0,
		you: endYou,
		forced: endVoteForced(),
		pending: endPending,
		
		rows: buildStandingRows(currentState),
		yourCountryIdx,
		gameOver: gameIsOver,
	});
}

function tutorialRefreshEndVote(): void {
	const bot = currentState?.countries[TUTORIAL_BOT_IDX];
	const botAgreed = !bot || bot.tiles.length === 0;
	endYou = tutorialEndVote || endVoteForced();
	endPending = endYou && botAgreed;

}

function finishGame(rows: StandingRow[], turn: number): void {
	gameIsOver = true;
	pendingOrders = [];
	investmentTiles.clear();
	modeSelection.tiles = [];
	closeAllOrderModals();
	mapView.clearSelection();
	mapView.clearHighlight();
	mapView.setSelectionMode('none');
	mapView.setExternalSelectionMode(false);
	readyBtn.disabled = true;
	afkBtn.disabled = true;
	renderEndGamePanel();
	showGameOver(rows, turn);
}

async function sendEndVote(next: boolean): Promise<void> {
	if (gameIsOver) return;
	if (IS_TUTORIAL) {
		tutorialEndVote = next;
		tutorialRefreshEndVote();
		renderEndGamePanel();
		return;
	}
	try {
		const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/endvote`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ vote: next }),
		});
		if (!r.ok) {
			let msg = t('err.http', { status: r.status });
			try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
			mapStatus.textContent = msg;
		}
	} catch (err) {
		mapStatus.textContent = t('err.network', { msg: err instanceof Error ? err.message : String(err) });
	}
}

async function fetchStandings(): Promise<StandingsResponse | null> {
	try {
		const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/standings`);
		if (!r.ok) return null;
		return await r.json() as StandingsResponse;
	} catch { return null; }
}



/**
 * Палитра градиента экономик:
 *   0.0 — красный (худшая), 0.5 — жёлтый, 1.0 — зелёный (лучшая).
 * Возвращает упакованный 24-битный RGB (как в info.colors / setCountries).
 */
const ECO_RED    = { r: 220, g: 38,  b: 38  };
const ECO_YELLOW = { r: 234, g: 179, b: 8   };
const ECO_GREEN  = { r: 22,  g: 163, b: 74  };

function economyGradientColor(norm: number): number {
    const n = Math.max(0, Math.min(1, norm));
    let r: number, g: number, b: number;
    if (n < 0.5) {
        const t = n * 2;
        r = Math.round(ECO_RED.r    + (ECO_YELLOW.r - ECO_RED.r)    * t);
        g = Math.round(ECO_RED.g    + (ECO_YELLOW.g - ECO_RED.g)    * t);
        b = Math.round(ECO_RED.b    + (ECO_YELLOW.b - ECO_RED.b)    * t);
    } else {
        const t = (n - 0.5) * 2;
        r = Math.round(ECO_YELLOW.r + (ECO_GREEN.r  - ECO_YELLOW.r) * t);
        g = Math.round(ECO_YELLOW.g + (ECO_GREEN.g  - ECO_YELLOW.g) * t);
        b = Math.round(ECO_YELLOW.b + (ECO_GREEN.b  - ECO_YELLOW.b) * t);
    }
    return (r << 16) | (g << 8) | b;
}

/** Покрасить тайлы градиентом по экономике текущего отображаемого состояния. */
function renderEconomyColors(state: GameState): void {
    if (state.tiles.length === 0) {
        mapView.setCountries([]);
        return;
    }
    let minEco = Infinity, maxEco = -Infinity;
    for (const t of state.tiles) {
        if (t.economy < minEco) minEco = t.economy;
        if (t.economy > maxEco) maxEco = t.economy;
    }
    const range = maxEco - minEco;
    const list: Array<{ tileId: number; color: number }> = [];
    for (const t of state.tiles) {
        const norm = range < 1e-9 ? 0.5 : (t.economy - minEco) / range;
        list.push({ tileId: t.id, color: economyGradientColor(norm) });
    }
    mapView.setCountries(list);
}

/**
 * Превью прироста экономики ровно по шагу 5 applyTurn (shared/game.ts):
 * eco' = round3(eco * (2 - 1/(1 + I/(2*N*eco)))). Тайлы с eco≈0 сервер
 * пропускает. Учитываем только свой черновик: чужие инвестиции до
 * разрешения хода неизвестны. Order 1 кладёт полную сумму I в КАЖДЫЙ тайл.
 */
function previewEconomyDelta(economy: number, investments: number, tilescount: number): number {
	if (Math.abs(economy) < 1e-9 || investments <= 0) return 0;
	const denom = 2 * tilescount * economy;
	const next = Math.round(economy * (2 - 1 / (1 + investments / denom)) * 1000) / 1000;
	return Math.max(0, next - economy);
}

/** Числа экономик над тайлами + «+Δ» на инвестированных тайлах (вместо бейджей армий). */
function renderEconomyNumbers(state: GameState): void {
	const byTileId = new Map<number, { value: number; delta?: number }>();
	const amount = investedAmount();
	const withDelta = !isViewingHistory() && amount > 0 && investmentTiles.size > 0;
	for (const t of state.tiles) {
		const entry: { value: number; delta?: number } = { value: Math.round(t.economy) };
		if (withDelta && investmentTiles.has(t.id)) {
			const delta = previewEconomyDelta(t.economy, amount, state.tilescount);
			if (delta > 0) entry.delta = delta;
		}
		byTileId.set(t.id, entry);
	}
	mapView.setEconomies(byTileId);
}

function renderArrows(): void {
    const d = mapView.loadedMapData;
    if (!d) return;
    clearArrows(d.arrowOverlay);
    if (turns.length === 0) return;

    const pts = d.info.points;
    if (!pts) return;

    const getP = (id: number | undefined): { x: number; y: number } | null => {
        if (id == null) return null;
        const p = pts[id];
        return p ? { x: p.x, y: p.y } : null;
    };

    const drawOne = (o: SerializedOrder): void => {
        const color = ownerColor(o.owner);
        const inf = o.infantry ?? 0;
        const can = o.cannons ?? 0;

        if (o.type === 5) {
            const a = getP(o.tile), b = getP(o.retreat_province);
            if (!a || !b) return;
            drawRetreat(d.arrowOverlay, a.x, a.y, b.x, b.y, color);
        } else if (o.type === 6) {
            if (inf === 0 && can === 0) return;
            const a = getP(o.from), b = getP(o.to);
            if (!a || !b) return;
            drawArrow(d.arrowOverlay, a.x, a.y, b.x, b.y, inf, can, color);
        } else if (o.type === 7) {
            if (inf === 0 && can === 0) return;
            const a = getP(o.from), b = getP(o.target_from), c = getP(o.target_to);
            if (!a || !b || !c) return;
            drawSupportAttack(d.arrowOverlay, a.x, a.y, b.x, b.y, c.x, c.y, inf, can, color);
        } else if (o.type === 8) {
            if (inf === 0 && can === 0) return;
            const a = getP(o.from), b = getP(o.target);
            if (!a || !b) return;
            drawSupportDefense(d.arrowOverlay, a.x, a.y, b.x, b.y, inf, can, color);
        }
    };

    // Живой ход (не история): рисуем стрелки текущих черновиков игрока.
    // Сюда же попадает случай, когда игрок нажал «Готов» — черновики
    // остаются видны до прихода turnResult.
    //
    // Order 5 персистентен: точка отступления хранится в состоянии и
    // переживает ходы. Поэтому сначала собираем сохранённые точки
    // отступления своей страны из currentState, затем накладываем
    // черновики — они перекрывают сохранённое значение по тайлу-источнику.
    if (!isViewingHistory()) {
        // Режимы, в которых карта посвящена одной задаче и стрелки
        // перемещения/поддержек только мешают:
        //   «Отступление» — видны исключительно точки отступления;
        //   «Инвестиции»  — карта раскрашена экономиками, стрелок нет вовсе.
        // После «Готов» (blocked) режим считается неактивным, поэтому
        // отправленные приказы снова видны в ожидании других игроков.
        const modeActive = !isOrderingBlocked();
        const retreatFocus = modeActive && activeMode === 'retreat';
        const hideTroopArrows = modeActive
            && (activeMode === 'retreat' || activeMode === 'invest');

        // Order 5 персистентен: сохранённые точки из currentState,
        // поверх них — черновики (черновик перекрывает по тайлу-источнику).
        const retreatByTile = new Map<number, SerializedOrder>();
        if (retreatFocus) {
            const state = getDisplayState();
            if (state && yourCountryIdx != null) {
                for (const t of state.tiles) {
                    const rp = t.retreat_province[yourCountryIdx];
                    if (rp) {
                        retreatByTile.set(t.id, {
                            type: 5,
                            owner: yourCountryIdx,
                            tile: t.id,
                            retreat_province: rp.id,
                        });
                    }
                }
            }
        }

        const nonRetreatPending: SerializedOrder[] = [];
        for (const o of pendingOrders) {
            const so = orderToJSON(o);
            if (so.type === 5 && so.tile != null) {
                if (retreatFocus) retreatByTile.set(so.tile, so);
            } else if (!hideTroopArrows) {
                nonRetreatPending.push(so);
            }
        }

        for (const so of retreatByTile.values()) drawOne(so);
        for (const so of nonRetreatPending) drawOne(so);
        return;
    }
    // История: стрелки применённых приказов в фазе движения.
    if (currentPhase() !== 'movement') return;

    // Сначала — точки отступления из состояния этого хода: они
    // персистентны, и в entry.orders их может не быть для ходов, где
    // новый Order 5 не выдавался.
    const histState = getDisplayState();
    if (histState) {
        for (const t of histState.tiles) {
            for (let ci = 0; ci < t.retreat_province.length; ci++) {
                const rp = t.retreat_province[ci];
                if (!rp) continue;
                drawOne({
                    type: 5,
                    owner: ci,
                    tile: t.id,
                    retreat_province: rp.id,
                });
            }
        }
    }

    // Затем — все прочие применённые приказы этого хода (Order 5 пропускаем,
    // чтобы не дублировать уже нарисованное из состояния).
    const entry = turns[viewingIndex];
    if (!entry || !entry.orders || entry.orders.length === 0) return;
    for (const so of entry.orders) {
        if (so.type === 5) continue;
        drawOne(so);
    }
}

function renderTurnInfo(): void {
    if (turns.length === 0) { turnNumberEl.textContent = '—'; return; }
    const e = turns[viewingIndex];
    if (!e) { turnNumberEl.textContent = '—'; return; }
    let text = String(e.turn);
    if (currentPhase() === 'movement') text += t('game.movementSuffix');
    if (isViewingHistory()) text += t('game.historySuffix');
    turnNumberEl.textContent = text;
    updateTutorialBackground(e.turn);
}

function renderCountryInfo(): void {
    const state = getDisplayState();
    if (!state || yourCountryIdx == null) {
        countryNameEl.textContent = '—';
        countryTreasEl.textContent = t('game.treasuryEmpty');
        countryTilesEl.textContent = t('game.provincesEmpty');
        return;
    }
    const c = state.countries[yourCountryIdx];
    if (!c) {
        countryNameEl.textContent = '—';
        countryTreasEl.textContent = t('game.treasuryEmpty');
        countryTilesEl.textContent = t('game.provincesEmpty');
        return;
    }
    const income = Math.round(c.tiles.reduce((s, t) => s + t.economy, 0) * 1000) / 1000;

    // На живом ходу показываем остаток после pending-приказов, чтобы
    // поле реагировало на изменения инвестиций, покупок и подарков.
    // В истории (или в просмотре чужого хода) — «сырое» значение снапшота.
    let treasury = c.treasury;
    if (!isViewingHistory()) {
        treasury = Math.round((c.treasury - spentTreasury()) * 1000) / 1000;
    }

    countryTreasEl.textContent = t('game.treasury', { treasury, income });
    countryNameEl.textContent = t('game.country', { id: c.id });
    countryTilesEl.textContent = t('game.provinces', { count: c.tiles.length });
	
	// Синхронизируем пикер цвета (не трогаем, пока он открыт пользователем).
	const mapInfo = mapView.loadedMapData?.info;
	let myColor: number | undefined = countryColors.get(yourCountryIdx);
	if (myColor == null && c.capital && mapInfo) myColor = mapInfo.colors[c.capital.id];
	if (myColor != null && document.activeElement !== countryColorEl) {
	  countryColorEl.value = '#' + (myColor >>> 0).toString(16).padStart(6, '0');
	}
}

function renderParticipants(): void {
    countEl.textContent = String(lastParticipants.length);
    listEl.innerHTML = '';
    for (const name of lastParticipants) {
        const li = document.createElement('li');
        li.textContent = name;
        if (name === myUsername) li.style.fontWeight = 'bold';
        if (name === lastHost) li.textContent += t('game.hostSuffix');
        if (lastAfk.has(name)) {
            li.textContent += t('game.afkSuffix');
            li.classList.add('afk');
        }
        listEl.appendChild(li);
    }
}

function renderAfk(): void {
    afkBtn.classList.toggle('active', isAfk);
    afkBtn.textContent = isAfk ? t('game.returnFromAfk') : t('game.afk');
}

function isOrderingBlocked(): boolean {
	return gameIsOver || myReady || turns.length === 0 || isViewingHistory();
}
/** Экономический вид активен тогда и только тогда, когда игрок в режиме «Инвестиции» на живом ходу. */
function isEconomyViewActive(): boolean {
	return activeMode === 'invest' && !isOrderingBlocked();
}

function updateViewButtons(): void {
    const steps = viewSteps();
    const pos = currentStepPos(steps);
    const hasBack = pos > 0;
    const hasForward = pos < steps.length - 1;
    const pending = steps.length - 1 - pos;
    backBtn.hidden = !hasBack;
    forwardBtn.hidden = !hasForward;
    forwardBtn.textContent = pending > 1 ? t('game.forwardPlus', { n: pending }) : t('game.forward');
	turnViewBar.hidden = !gameIsOver && (steps.length <= 1 || (!hasBack && !hasForward));
}

function describeOrder(o: Order): string {
  switch (o.type) {
    case 1: {
      if (o.tiles.length === 0 && o.investments === 0) return t('order.investNone');
      return t('order.invest', { amount: o.investments, tiles: o.tiles.length });
    }
    case 3: return t('order.gift', { amount: o.gift, id: o.recipient.id });
    case 4: return t('order.buy', { inf: o.infantry, can: o.cannons });
    case 5: return t('order.retreat', { from: o.tile.id, to: o.retreat_province.id });
    case 6: return t('order.move', { from: o.from.id, to: o.to.id, inf: o.infantry, can: o.cannons });
    case 7: return t('order.sa', { from: o.from.id, tf: o.target_from.id, to: o.target_to.id, inf: o.infantry, can: o.cannons });
    case 8: return t('order.sd', { from: o.from.id, to: o.target.id, inf: o.infantry, can: o.cannons });
  }
}


function renderWarning(): void {
    if (!currentState || yourCountryIdx == null || isOrderingBlocked()) {
        ordersWarningEl.hidden = true;
        return;
    }
    const investing = investedAmount() > 0 && investmentTiles.size > 0;
    ordersWarningEl.hidden = investing;
}

function renderInvestStatus(): void {
    investStatusEl.hidden = false;
    investCountEl.textContent = t('game.tileCount', { n: investmentTiles.size });
    investAmountEl.readOnly = true;
    investAmountEl.value = String(investedAmount());

    const blocked = isOrderingBlocked();
    keepAmountEl.disabled = blocked;
    investClearEl.disabled = blocked;
}

function renderOrders(): void {
    const blocked = isOrderingBlocked();

    syncInvestOrder();
    renderWarning();

    ordersListEl.innerHTML = '';
    if (pendingOrders.length === 0) {
        const li = document.createElement('li');
        li.className = 'orders-empty';
        li.textContent = t('game.noOrders');
        ordersListEl.appendChild(li);
    } else {
        pendingOrders.forEach((o, i) => {
            const li = document.createElement('li');
			const tipKey = tipKeyForOrderType(o.type);
            if (tipKey) li.dataset.tip = tipKey;
            const span = document.createElement('span');
            span.textContent = describeOrder(o);
            li.appendChild(span);
            // Invest-черновик редактируется через #invest-status,
            // отдельной кнопки × у него нет.
            if (o.type !== 1) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.textContent = '×';
                btn.title = t('game.remove');
                btn.addEventListener('click', () => removeOrder(i));
                li.appendChild(btn);
            }
            ordersListEl.appendChild(li);
        });
    }

    ordersPanel.classList.toggle('locked', blocked);

    const movementView = currentPhase() === 'movement';
    ordersPanel.classList.toggle('viewing-movement', movementView);
    const viewBanner = document.getElementById('orders-view-banner');
    if (viewBanner) {
        viewBanner.textContent = movementView
		  ? t('game.movementBanner', { turn: turns[viewingIndex]?.turn ?? '—' })
		  : '';
    }

    renderHint();

    ordersResetBtn.disabled = blocked;

    renderCountryInfo();

    renderInvestStatus();
	// Вход/выход из режима «Инвестиции» (а также «Готов») переключает
	// раскраску карты: экономики ↔ цвета владельцев. renderOwners сам
	// обновляет paintedEconomyView; renderArmies ниже переключит числа/бейджи.
	if (isEconomyViewActive() !== paintedEconomyView) {
		renderOwners(getDisplayState());
	}
    applyModeHighlight();
    renderArrows();
    renderArmies(getDisplayState());
}



function hintForMode(mode: OrderMode, sel: number[]): string {
  switch (mode) {
    case 'move':
      return sel.length === 0 ? t('hint.move1') : t('hint.move2');
    case 'supportAttack':
      if (sel.length === 0) return t('hint.sa1');
      if (sel.length === 1) return t('hint.sa2');
      return t('hint.sa3');
    case 'supportDefense':
      return sel.length === 0 ? t('hint.sd1') : t('hint.sd2');
    case 'invest': return t('hint.invest');
    case 'gift': return t('hint.gift');
    case 'retreat':
      return sel.length === 0 ? t('hint.retreat1') : t('hint.retreat2');
    case 'rename': return t('hint.rename');
    case 'none': return t('hint.none');
  }
}

/**
 * Единственный рендер #orders-hint. Вызывается из applyModeHighlight
 * (то есть при ЛЮБОМ изменении выделения: выбор тайла, отмена шага,
 * Esc, закрытие модалки) и из renderOrders — текст всегда соответствует
 * текущему шагу режима.
 */
function renderHint(): void {
  if (isViewingHistory()) { ordersHintEl.textContent = t('hint.history'); return; }
  if (myReady) { ordersHintEl.textContent = t('hint.waiting'); return; }
  if (turns.length === 0) { ordersHintEl.textContent = t('hint.notStarted'); return; }
  ordersHintEl.textContent = hintForMode(activeMode, modeSelection.tiles);
}

function renderModeBar(): void {
    const blocked = isOrderingBlocked();
    const btns = ordersButtonsEl.querySelectorAll<HTMLButtonElement>('button[data-mode]');
    btns.forEach(btn => {
        const mode = btn.dataset.mode as OrderMode;
        btn.disabled = blocked;
        btn.classList.toggle('active', !blocked && mode === activeMode);
    });
    orderBuyBtn.disabled = blocked;
    ordersResetBtn.disabled = blocked || pendingOrders.length === 0;
}

function updateMapInteraction(): void {
    const blocked = isOrderingBlocked();
    if (blocked || activeMode === 'none') {
        mapView.setSelectionMode('none');
        mapView.setExternalSelectionMode(false);
        return;
    }
    // Во всех режимах подсветку тайлов ведёт game.ts (цветные слои),
    // MapView не должен рисовать собственную белую заливку.
    mapView.setSelectionMode('tile');
    mapView.setExternalSelectionMode(true);
}

function renderReadyBar(): void {
	if (gameIsOver) {
		readyBtn.disabled = true;
		readyBtn.textContent = t('game.readyOver');
		updateMapInteraction();
		return;
	}
	if (isViewingHistory()) {
		readyBtn.disabled = true;
		readyBtn.textContent = t('game.readyHistory');
	} else if (myReady) {
		readyBtn.disabled = true;
		readyBtn.textContent = t('game.readyDone');
	} else {
		readyBtn.disabled = false;
		readyBtn.textContent = t('game.ready');
	}
	updateMapInteraction();
}

function renderFromView(): void {
    const state = getDisplayState();
    renderOwners(state);
    renderLabels();
    renderTurnInfo();
    renderCountryInfo();
    updateViewButtons();
}

function renderAll(): void {
    renderFromView();
    renderParticipants();
    renderAfk();
    renderOrders();
    renderReadyBar();
    renderModeBar();
	renderEndGamePanel();
}

function removeOrder(index: number): void {
    if (isOrderingBlocked()) return;
    if (index < 0 || index >= pendingOrders.length) return;
    const o = pendingOrders[index]!;
    if (o.type === 1) {
        // Инвестиции всегда в списке; «удалить» = очистить их.
        clearInvest();
        return;
    }
    pendingOrders.splice(index, 1);
    renderOrders();
}

function undoLastOrder(): void {
    if (isOrderingBlocked()) return;
    if (pendingOrders.length === 0) return;
    pendingOrders.pop();
    renderOrders();
}

/**
 * Каскадная отмена по Esc / правому клику:
 *   1. открыта модалка → закрыть её;
 *   2. есть незавершённый шаг выбора → сбросить выделение;
 *   3. активен режим → выйти в `none`.
 * Возвращает true, если что-то реально отменили.
 */
function cancelCurrentStep(): boolean {
    if (anyModalOpen()) { closeAllOrderModals(); applyModeHighlight(); return true; }
    if (modeSelection.tiles.length > 0) {
        modeSelection.tiles = [];
        mapView.clearSelection();
        applyModeHighlight();
        return true;
    }
    if (!isOrderingBlocked() && activeMode !== 'none') {
        exitMode();
        return true;
    }
    return false;
}

// ==================== Общие helper'ы ====================

function claimedFrom(tileId: number): { inf: number; can: number } {
    if (!currentState) return { inf: 0, can: 0 };
    const tile = currentState.tiles[tileId];
    if (!tile) return { inf: 0, can: 0 };
    let inf = 0, can = 0;
    for (const o of pendingOrders) {
        if (o.type === 6 || o.type === 7 || o.type === 8) {
            if (o.from === tile) { inf += o.infantry; can += o.cannons; }
        }
    }
    return { inf, can };
}

function availableInTile(tileId: number): { inf: number; can: number } {
    if (!currentState) return { inf: 0, can: 0 };
    const tile = currentState.tiles[tileId];
    if (!tile) return { inf: 0, can: 0 };
    const c = claimedFrom(tileId);
    return {
        inf: Math.max(0, tile.defenders.army.infantry - c.inf),
        can: Math.max(0, tile.defenders.army.cannons - c.can),
    };
}

function isNeighbour(fromId: number, toId: number): boolean {
    if (!currentState) return false;
    const from = currentState.tiles[fromId];
    if (!from) return false;
    return from.neighbours.some(n => n.id === toId);
}

/**
 * Кандидаты на роль `target_from` для Order 7 (после выбора `from`).
 * Валидный target_from — такой тайл t, что у него с `from` есть общий
 * сосед (этот сосед станет target_to), либо t === from (спец-случай,
 * уже отображён зелёным, поэтому в белый список не попадает).
 */
function attackTargetFromCandidates(fromId: number): number[] {
    if (!currentState) return [];
    const from = currentState.tiles[fromId];
    if (!from) return [];
    const fromNbrs = new Set(from.neighbours.map(n => n.id));
    const result = new Set<number>();
    for (const n of from.neighbours) {
        for (const m of n.neighbours) {
            if (m.id === fromId) continue;
            if (result.has(m.id)) continue;
            if (m.neighbours.some(x => fromNbrs.has(x.id))) {
                result.add(m.id);
            }
        }
    }
    return [...result];
}

/**
 * Кандидаты на роль `target_to` для Order 7 (после выбора from и target_from).
 * target_to должен быть соседом и from, и target_from, и не совпадать
 * ни с одним из них.
 */
function attackTargetToCandidates(fromId: number, targetFromId: number): number[] {
    if (!currentState) return [];
    const from = currentState.tiles[fromId];
    if (!from) return [];
    if (fromId === targetFromId) {
        return from.neighbours.map(n => n.id);
    }
    const targetFrom = currentState.tiles[targetFromId];
    if (!targetFrom) return [];
    const tfNbrs = new Set(targetFrom.neighbours.map(n => n.id));
    return from.neighbours
        .map(n => n.id)
        .filter(id => tfNbrs.has(id) && id !== fromId && id !== targetFromId);
}

function computeCandidates(mode: OrderMode, sel: number[]): number[] {
    if (!currentState) return [];
    switch (mode) {
        case 'move':
        case 'supportDefense':
        case 'retreat': {
            if (sel.length !== 1) return [];
            const from = currentState.tiles[sel[0]!];
            if (!from) return [];
            return from.neighbours.map(n => n.id);
        }
        case 'supportAttack': {
            if (sel.length === 1) return attackTargetFromCandidates(sel[0]!);
            if (sel.length === 2) return attackTargetToCandidates(sel[0]!, sel[1]!);
            return [];
        }
        default:
            return [];
    }
}

function sanitizeNumericInput(el: HTMLInputElement): number {
    const cleaned = el.value.replace(/\D+/g, '');
    if (cleaned !== el.value) el.value = cleaned;
    if (cleaned === '') return 0;
    const n = parseInt(cleaned, 10);
    return Number.isFinite(n) ? n : 0;
}

/** Как sanitizeNumericInput, но разрешает одну десятичную точку. */
function sanitizeDecimalInput(el: HTMLInputElement): number {
    let v = el.value.replace(/[^\d.]/g, '');
    const parts = v.split('.');
    if (parts.length > 2) v = parts[0] + '.' + parts.slice(1).join('');
    if (v !== el.value) el.value = v;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
}

// ==================== Модалки: общие ====================

function anyModalOpen(): boolean {
    return !troopModal.hidden
        || !orderBuyModal.hidden
        || !moneyModal.hidden
        || !confirmModal.hidden
        || !renameModal.hidden;
}

function closeAllOrderModals(): void {
    closeTroopModal();
    closeOrderBuyModal();
    closeMoneyModal();
    closeConfirmModal();
    closeRenameModal();
}

// ==================== Режимы ====================

function setMode(mode: OrderMode): void {
    if (isOrderingBlocked()) return;

    if (mode === activeMode) {
        // Повторный клик/хоткей по активной кнопке — выход в 'none'.
        // investmentTiles при этом сохраняются.
        activeMode = 'none';
    } else {
        activeMode = mode;
    }

    modeSelection.tiles = [];
    mapView.clearSelection();
    applyModeHighlight();
    closeAllOrderModals();
    renderModeBar();
    renderOrders();
    updateMapInteraction();
}

function exitMode(): void {
    activeMode = 'none';
    modeSelection.tiles = [];
    mapView.clearSelection();
    applyModeHighlight();
    renderModeBar();
    renderOrders();
    updateMapInteraction();
}

/**
 * Перерисовать цветную подсветку тайлов по текущему состоянию
 * `activeMode` + `modeSelection.tiles`. Вызывается после любого
 * изменения выделения или закрытия модалки.
 */
function applyModeHighlight(): void {
    const layers: Array<{ tiles: number[]; color: string }> = [];

	// Инвестиционные тайлы подсвечиваются ТОЛЬКО в режиме «Инвестиции»
	// (белым поверх экономической раскраски) и только на живом ходу.
	// Сам persistent-выбор сохраняется при выходе из режима.
	if (!isOrderingBlocked() && activeMode === 'invest' && investmentTiles.size > 0) {
		layers.push({ tiles: [...investmentTiles], color: HL_INVEST });
	}

    // Подсветка шага текущего режима.
    if (!isOrderingBlocked() && activeMode !== 'none') {
        const sel = modeSelection.tiles;
        if (activeMode === 'supportAttack') {
            if (sel.length >= 1) layers.push({ tiles: [sel[0]!], color: HL_GREEN });
            if (sel.length >= 2) layers.push({ tiles: [sel[1]!], color: HL_ORANGE });
        } else if (activeMode !== 'invest') {
            if (sel.length >= 1) layers.push({ tiles: sel, color: HL_GREEN });
        }
        // Для invest дополнительный слой не нужен — уже покрыт выше.

        const candidates = computeCandidates(activeMode, sel);
        if (candidates.length > 0) {
            layers.push({ tiles: candidates, color: HL_CANDIDATE });
        }
    }

    if (layers.length === 0) {
        mapView.clearHighlight();
    } else {
        mapView.setHighlightLayers(layers);
    }
	
	// Подсказка — часть того же состояния выделения. Обновляем её здесь,
	// чтобы она переключалась на каждом шаге (выбор тайла / отмена / Esc),
	// а не только при полном renderOrders после submit приказа.
	renderHint();
}

ordersButtonsEl.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null;
    if (!target) return;
    const mode = target.dataset.mode as OrderMode;
    setMode(mode);
});

// ==================== Хоткеи ====================

window.addEventListener('keydown', (e) => {
    // Esc обрабатываем первым — независимо от блокировок и фокуса,
    // чтобы игрок мог закрыть модалку/отменить шаг в любой момент.
    if (e.code === 'Escape') {
        const t = document.activeElement;
        if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) {
            t.blur();
            e.preventDefault();
            return;
        }
        if (cancelCurrentStep()) e.preventDefault();
        return;
    }

    if (isOrderingBlocked()) return;
    if (anyModalOpen()) return;

    const t = document.activeElement;
    const inAnyInput =
        t instanceof HTMLInputElement
        || t instanceof HTMLTextAreaElement
        || t instanceof HTMLSelectElement
        || (t instanceof HTMLElement && t.isContentEditable);
    // «Числовые» поля — только цифры (sanitizeNumericInput), буквенные
    // хоткеи там не мешают вводу. Настоящие текстовые поля (rename) —
    // блокируют хоткеи полностью.
    const inNumericInput =
        t instanceof HTMLInputElement
        && (t.inputMode === 'numeric' || t.type === 'number');
    const inTextField = inAnyInput && !inNumericInput;

    // Ctrl+Z / Cmd+Z — откат последнего приказа, но не в полях ввода
    // (там браузерный undo важнее).
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        if (inAnyInput) return;
        e.preventDefault();
        undoLastOrder();
        return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (inTextField) return;

    switch (e.code) {
        case 'KeyA': e.preventDefault(); setMode('move'); break;
        case 'KeyS': e.preventDefault(); setMode('supportAttack'); break;
        case 'KeyD': e.preventDefault(); setMode('supportDefense'); break;
        case 'KeyE': e.preventDefault(); setMode('invest'); break;
        case 'KeyG': e.preventDefault(); setMode('gift'); break;
        case 'KeyR': e.preventDefault(); setMode('retreat'); break;
        case 'KeyN': e.preventDefault(); setMode('rename'); break;
		case 'KeyB': e.preventDefault(); openOrderBuyModal(); break;

    }
});

// ==================== Навигация по ходам ====================

function navigateBy(delta: number): void {
    const steps = viewSteps();
    if (steps.length === 0) return;
    const next = currentStepPos(steps) + delta;
    if (next < 0 || next >= steps.length) return;
    const step = steps[next]!;
    viewingIndex = step.index;
    viewingPhase = step.phase;
    modeSelection.tiles = [];
    closeAllOrderModals();
    mapView.clearSelection();
    mapView.clearHighlight();
    renderAll();
}

forwardBtn.addEventListener('click', () => navigateBy(+1));
backBtn.addEventListener('click', () => navigateBy(-1));

// ==================== Бюджет ====================

const INF_COST = 1;
const CAN_COST = 3;

function r3(x: number): number {
    return Math.round(x * 1000) / 1000;
}

/** Суммарная стоимость всех pending Order 4. */
function spentArmy(): number {
    let s = 0;
    for (const o of pendingOrders) {
        if (o.type === 4) s += o.infantry * INF_COST + o.cannons * CAN_COST;
    }
    return s;
}

/** Суммарная величина всех pending Order 3. */
function spentGifts(): number {
    let s = 0;
    for (const o of pendingOrders) {
        if (o.type === 3) s += o.gift;
    }
    return s;
}

/**
 * Сумма, которая реально пойдёт в провинции: всё, что осталось после
 * армии, подарков и зарезервированного keep. 0 при отсутствии страны.
 */
function investedAmount(): number {
    if (!currentState || yourCountryIdx == null) return 0;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return 0;
    const raw = me.treasury - spentArmy() - spentGifts() - keepAmount;
    return Math.max(0, r3(raw));
}

/**
 * Что фактически спишется из казны в этом ходу. Order 1 учитывается
 * только при наличии выбранных тайлов (иначе сервер его отбросит).
 */
function spentTreasury(): number {
    return spentArmy() + spentGifts()
        + (investmentTiles.size > 0 ? investedAmount() : 0);
}

/** Максимум на покупку войск (доп. расход, сверх уже купленного). */
function maxForArmy(): number {
    if (!currentState || yourCountryIdx == null) return 0;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return 0;
    return Math.max(0, r3(me.treasury - spentGifts() - keepAmount - spentArmy()));
}

/** Максимум на подарок (сверх уже выданных). */
function maxForGift(): number {
    if (!currentState || yourCountryIdx == null) return 0;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return 0;
    return Math.max(0, r3(me.treasury - spentArmy() - keepAmount - spentGifts()));
}

/**
 * Пересобирает Order 1: investments всегда производны от казны,
 * армии, подарков и keep. Вызывается из renderOrders и при каждом
 * изменении pendingOrders / keep.
 */
function syncInvestOrder(): void {
    for (let i = pendingOrders.length - 1; i >= 0; i--) {
        if (pendingOrders[i]!.type === 1) pendingOrders.splice(i, 1);
    }
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;

    const amount = investedAmount();
    const tiles: Tile[] = [];
    for (const id of investmentTiles) {
        const t = currentState.tiles[id];
        if (t) tiles.push(t);
    }
    pendingOrders.push({ type: 1, owner: me, investments: amount, tiles });
}

/** Очистить invest-черновик: тайлы + сумма. */
function clearInvest(): void {
    investmentTiles.clear();
    syncInvestOrder();
    applyModeHighlight();
    renderOrders();
}

/**
 * Приказы, уходящие на сервер. Тривиальный invest-черновик отбрасывается:
 * `applyTurn` списывает `investments` из казны даже при пустом `tiles`,
 * то есть пустой invest = сжигание денег.
 */
function ordersForSend(): Order[] {
    return pendingOrders.filter(o => {
        if (o.type === 1) return o.investments > 0 && o.tiles.length > 0;
        return true;
    });
}

/**
 * Защитная подрезка invest-суммы, если бюджет уменьшился из-за других
 * приказов (покупка войск, подарок). Вызывается из renderOrders перед
 * рендером списка.
 */
//function reconcileInvestBudget(): void {
//    if (isOrderingBlocked()) return;
//    const max = maxInvestAmount();
//    const raw = parseInt(investAmountEl.value, 10) || 0;
//    if (raw > max) {
//        investAmountEl.value = String(max);
//        for (let i = 0; i < pendingOrders.length; i++) {
//            const o = pendingOrders[i]!;
//            if (o.type === 1) {
//                pendingOrders[i] = { ...o, investments: max };
//                break;
//            }
//        }
//    }
//}

// ==================== Order 4 modal ====================

let orderBuyLastEdited: 'inf' | 'can' | null = null;

interface BuyClamped {
    inf: number;
    can: number;
}

/**
 * Локальный клэмп: уменьшаем только то поле, которое пользователь
 * редактировал последним (orderBuyLastEdited), относительно остатка
 * бюджета после стоимости другого поля. Если lastEdited = null —
 * приоритет у пехоты.
 */
function clampBuyValues(rawInf: number, rawCan: number): BuyClamped {
    const avail = maxForArmy();
    let inf = Math.max(0, Math.floor(rawInf));
    let can = Math.max(0, Math.floor(rawCan));

    if (inf * INF_COST + can * CAN_COST <= avail) {
        return { inf, can };
    }

    if (orderBuyLastEdited === 'can') {
        const remaining = Math.max(0, avail - inf * INF_COST);
        can = Math.min(can, Math.floor(remaining / CAN_COST));
    } else {
        const remaining = Math.max(0, avail - can * CAN_COST);
        inf = Math.min(inf, Math.floor(remaining / INF_COST));
    }

    return { inf, can };
}

function renderOrderBuyCost(): void {
    const rawInf = sanitizeNumericInput(orderBuyInfEl);
    const rawCan = sanitizeNumericInput(orderBuyCanEl);
    const { inf, can } = clampBuyValues(rawInf, rawCan);
    const cost = inf * INF_COST + can * CAN_COST;

    orderBuyCostEl.textContent = t('buy.total', { cost });
    orderBuyOkEl.disabled = (inf === 0 && can === 0);
}

function openOrderBuyModal(): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;

    const avail = maxForArmy();
    orderBuyBudgetEl.textContent = t('buy.available', { amount: avail });
    orderBuyInfEl.value = '0';
    orderBuyCanEl.value = '0';
    orderBuyLastEdited = null;
    renderOrderBuyCost();
    orderBuyModal.hidden = false;
    orderBuyInfEl.focus();
    orderBuyInfEl.select();
}

function closeOrderBuyModal(): void {
    orderBuyModal.hidden = true;
    orderBuyLastEdited = null;
}

function applyClampedBuyValues(): void {
    const rawInf = sanitizeNumericInput(orderBuyInfEl);
    const rawCan = sanitizeNumericInput(orderBuyCanEl);
    const { inf, can } = clampBuyValues(rawInf, rawCan);
    if (String(inf) !== orderBuyInfEl.value) orderBuyInfEl.value = String(inf);
    if (String(can) !== orderBuyCanEl.value) orderBuyCanEl.value = String(can);
    renderOrderBuyCost();
}

function submitOrderBuy(): void {
    if (!currentState || yourCountryIdx == null) { closeOrderBuyModal(); return; }
    const me = currentState.countries[yourCountryIdx];
    if (!me) { closeOrderBuyModal(); return; }

    const rawInf = sanitizeNumericInput(orderBuyInfEl);
    const rawCan = sanitizeNumericInput(orderBuyCanEl);
    const { inf, can } = clampBuyValues(rawInf, rawCan);

    if (inf === 0 && can === 0) { closeOrderBuyModal(); return; }

    pendingOrders.push({ type: 4, owner: me, infantry: inf, cannons: can });
    renderOrders();
    closeOrderBuyModal();
}

orderBuyInfEl.addEventListener('input', () => {
    sanitizeNumericInput(orderBuyInfEl);
    orderBuyLastEdited = 'inf';
    renderOrderBuyCost();
});
orderBuyCanEl.addEventListener('input', () => {
    sanitizeNumericInput(orderBuyCanEl);
    orderBuyLastEdited = 'can';
    renderOrderBuyCost();
});
orderBuyInfEl.addEventListener('blur', applyClampedBuyValues);
orderBuyCanEl.addEventListener('blur', applyClampedBuyValues);
orderBuyInfEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitOrderBuy(); }
});
orderBuyCanEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitOrderBuy(); }
});

orderBuyBtn.addEventListener('click', () => {
    if (isOrderingBlocked()) return;
    openOrderBuyModal();
});

ordersResetBtn.addEventListener('click', () => {
    if (isOrderingBlocked()) return;
    openConfirmModal({
        title: t('reset.title'),
        body: t('reset.body'),
		onConfirm: () => {
			pendingOrders = [];
			investmentTiles.clear();
			keepAmount = 0;
			keepAmountEl.value = '0';
			syncInvestOrder();
			modeSelection.tiles = [];
			mapView.clearSelection();
			mapView.clearHighlight();
			renderOrders();
			renderModeBar();
		},
    });
});
orderBuyOverlay.addEventListener('click', closeOrderBuyModal);
orderBuyCancelEl.addEventListener('click', closeOrderBuyModal);

orderBuyOkEl.addEventListener('click', submitOrderBuy);

investClearEl.addEventListener('click', clearInvest);
keepAmountEl.addEventListener('input', () => {
    let v = keepAmountEl.value.replace(/[^\d.]/g, '');
    const parts = v.split('.');
    if (parts.length > 2) v = parts[0] + '.' + parts.slice(1).join('');
    if (v !== keepAmountEl.value) keepAmountEl.value = v;

    const raw = parseFloat(v);
    keepAmount = Number.isFinite(raw) ? Math.max(0, raw) : 0;

    syncInvestOrder();
    renderOrders();
});

keepAmountEl.addEventListener('blur', clampKeepAmount);

keepAmountEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        clampKeepAmount();
        keepAmountEl.blur();
    }
});

function clampKeepAmount(): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;
    const max = Math.max(0, me.treasury - spentArmy() - spentGifts());
    let v = parseFloat(keepAmountEl.value);
    if (!Number.isFinite(v)) v = 0;
    if (v < 0) v = 0;
    if (v > max) v = max;
    v = r3(v);
    keepAmount = v;
    keepAmountEl.value = String(v);
    renderOrders();
}

// ==================== Troop modal (Orders 6/7/8) ====================

interface TroopModalConfig {
    title: string;
    subtitle: string;
    maxInf: number;    // свободная пехота (потолок поля «шт.»)
    maxCan: number;    // свободные пушки
    totalInf: number;  // всего пехоты в тайле (база для %)
    totalCan: number;  // всего пушек в тайле
    onSubmit: (inf: number, can: number) => void;
}

let troopModalConfig: TroopModalConfig | null = null;

function openTroopModal(cfg: TroopModalConfig): void {
    troopModalConfig = cfg;
    troopTitleEl.textContent = cfg.title;
    troopMaxEl.textContent = cfg.subtitle;

    troopInfGroupEl.hidden = cfg.totalInf <= 0;
    troopCanGroupEl.hidden = cfg.totalCan <= 0;

    // Дефолт: вся свободная пехота, если есть; иначе все свободные пушки.
    let inf = 0, can = 0;
    if (cfg.maxInf > 0) inf = cfg.maxInf;
    else if (cfg.maxCan > 0) can = cfg.maxCan;

    troopInfEl.value = String(inf);
    troopCanEl.value = String(can);

    syncTroopFromUnits('inf');
    syncTroopFromUnits('can');

    troopModal.hidden = false;
    // Фокус — на то поле, чей дефолт был выбран:
    // - при maxInf > 0 это пехота;
    // - при maxInf === 0, maxCan > 0 — пушки (даже если группа пехоты
    //   видима: totalInf > 0, но вся занята другими приказами).
    if (cfg.maxInf > 0) {
        troopInfEl.focus();
        troopInfEl.select();
    } else if (cfg.maxCan > 0) {
        troopCanEl.focus();
        troopCanEl.select();
    }
}

function closeTroopModal(): void {
    troopModalConfig = null;
    troopModal.hidden = true;
}

/** Обновляет % и slider по значению поля «шт.» (units — источник истины). */
function syncTroopFromUnits(which: 'inf' | 'can'): void {
    const cfg = troopModalConfig;
    if (!cfg) return;
    const total = which === 'inf' ? cfg.totalInf : cfg.totalCan;
    const free  = which === 'inf' ? cfg.maxInf   : cfg.maxCan;
    const unitsEl  = which === 'inf' ? troopInfEl       : troopCanEl;
    const pctEl    = which === 'inf' ? troopInfPctEl    : troopCanPctEl;
    const sliderEl = which === 'inf' ? troopInfSliderEl : troopCanSliderEl;

    const units = Math.max(0, Math.min(Math.floor(parseFloat(unitsEl.value) || 0), free));
    const pct = total > 0 ? units / total * 100 : 0;
    const freePct = total > 0 ? free / total * 100 : 0;

    pctEl.value = pct.toFixed(1);
    sliderEl.value = String(Math.min(pct, freePct));
    renderTroopCost();
}

/** Обновляет units и slider по значению поля «%». */
function syncTroopFromPct(which: 'inf' | 'can'): void {
    const cfg = troopModalConfig;
    if (!cfg) return;
    const total = which === 'inf' ? cfg.totalInf : cfg.totalCan;
    const free  = which === 'inf' ? cfg.maxInf   : cfg.maxCan;
    const unitsEl  = which === 'inf' ? troopInfEl       : troopCanEl;
    const pctEl    = which === 'inf' ? troopInfPctEl    : troopCanPctEl;
    const sliderEl = which === 'inf' ? troopInfSliderEl : troopCanSliderEl;

    const freePct = total > 0 ? free / total * 100 : 0;
    let pct = parseFloat(pctEl.value) || 0;
    if (pct < 0) pct = 0;
    if (pct > freePct) pct = freePct;

    const units = total > 0 ? Math.min(Math.floor(pct / 100 * total), free) : 0;
    const actualPct = total > 0 ? units / total * 100 : 0;

    unitsEl.value = String(units);
    sliderEl.value = String(Math.min(actualPct, freePct));
    renderTroopCost();
}

/** Обновляет units и % по значению слайдера. */
function syncTroopFromSlider(which: 'inf' | 'can'): void {
    const cfg = troopModalConfig;
    if (!cfg) return;
    const total = which === 'inf' ? cfg.totalInf : cfg.totalCan;
    const free  = which === 'inf' ? cfg.maxInf   : cfg.maxCan;
    const unitsEl  = which === 'inf' ? troopInfEl       : troopCanEl;
    const pctEl    = which === 'inf' ? troopInfPctEl    : troopCanPctEl;
    const sliderEl = which === 'inf' ? troopInfSliderEl : troopCanSliderEl;

    const freePct = total > 0 ? free / total * 100 : 0;
    let v = parseFloat(sliderEl.value) || 0;
    if (v < 0) v = 0;
    if (v > freePct) v = freePct;

    const units = total > 0 ? Math.min(Math.floor(v / 100 * total), free) : 0;
    const actualPct = total > 0 ? units / total * 100 : 0;

    unitsEl.value = String(units);
    pctEl.value = actualPct.toFixed(1);
    sliderEl.value = String(Math.min(actualPct, freePct));
    renderTroopCost();
}

/** OK дизейблится только если оба поля = 0. */
function renderTroopCost(): void {
    const inf = parseFloat(troopInfEl.value) || 0;
    const can = parseFloat(troopCanEl.value) || 0;
    troopOkEl.disabled = (inf === 0 && can === 0);
}

/** Клэмп поля «шт.» на blur / Enter. */
function commitTroopUnits(which: 'inf' | 'can'): void {
    const cfg = troopModalConfig;
    if (!cfg) return;
    const free = which === 'inf' ? cfg.maxInf : cfg.maxCan;
    const unitsEl = which === 'inf' ? troopInfEl : troopCanEl;
    let v = parseFloat(unitsEl.value) || 0;
    if (v < 0) v = 0;
    if (v > free) v = free;
    v = Math.floor(v);
    unitsEl.value = String(v);
    syncTroopFromUnits(which);
}

/** Клэмп поля «%» на blur / Enter. */
function commitTroopPct(which: 'inf' | 'can'): void {
    const cfg = troopModalConfig;
    if (!cfg) return;
    const total = which === 'inf' ? cfg.totalInf : cfg.totalCan;
    const free  = which === 'inf' ? cfg.maxInf   : cfg.maxCan;
    const pctEl = which === 'inf' ? troopInfPctEl : troopCanPctEl;
    const freePct = total > 0 ? free / total * 100 : 0;
    let v = parseFloat(pctEl.value) || 0;
    if (v < 0) v = 0;
    if (v > freePct) v = freePct;
    pctEl.value = v.toFixed(1);
    syncTroopFromPct(which);
}

function submitTroop(): void {
    if (!troopModalConfig) { closeTroopModal(); applyModeHighlight(); return; }
    commitTroopUnits('inf');
    commitTroopUnits('can');
    const inf = Math.floor(parseFloat(troopInfEl.value) || 0);
    const can = Math.floor(parseFloat(troopCanEl.value) || 0);
    if (inf === 0 && can === 0) { closeTroopModal(); applyModeHighlight(); return; }
    const cb = troopModalConfig.onSubmit;
    closeTroopModal();
    cb(inf, can);
    applyModeHighlight();
}

// --- Поле «шт.» пехоты ---
troopInfEl.addEventListener('input', () => {
    sanitizeNumericInput(troopInfEl);
    syncTroopFromUnits('inf');
});
troopInfEl.addEventListener('blur', () => commitTroopUnits('inf'));
troopInfEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitTroop(); }
});

// --- Поле «%» пехоты ---
troopInfPctEl.addEventListener('input', () => {
    sanitizeDecimalInput(troopInfPctEl);
    syncTroopFromPct('inf');
});
troopInfPctEl.addEventListener('blur', () => commitTroopPct('inf'));
troopInfPctEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitTroop(); }
});

// --- Слайдер пехоты ---
troopInfSliderEl.addEventListener('input', () => syncTroopFromSlider('inf'));

// --- Поле «шт.» пушек ---
troopCanEl.addEventListener('input', () => {
    sanitizeNumericInput(troopCanEl);
    syncTroopFromUnits('can');
});
troopCanEl.addEventListener('blur', () => commitTroopUnits('can'));
troopCanEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitTroop(); }
});

// --- Поле «%» пушек ---
troopCanPctEl.addEventListener('input', () => {
    sanitizeDecimalInput(troopCanPctEl);
    syncTroopFromPct('can');
});
troopCanPctEl.addEventListener('blur', () => commitTroopPct('can'));
troopCanPctEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitTroop(); }
});

// --- Слайдер пушек ---
troopCanSliderEl.addEventListener('input', () => syncTroopFromSlider('can'));

troopOkEl.addEventListener('click', submitTroop);
troopCancelEl.addEventListener('click', () => { closeTroopModal(); applyModeHighlight(); });
troopOverlayEl.addEventListener('click', () => { closeTroopModal(); applyModeHighlight(); });

// ==================== Money modal (Orders 1, 3) ====================

interface MoneyModalConfig {
    title: string;
    subtitle: string;
    max: number;
    label?: string;
    onSubmit: (value: number) => void;
}

let moneyModalConfig: MoneyModalConfig | null = null;

function openMoneyModal(cfg: MoneyModalConfig): void {
    moneyModalConfig = cfg;
    moneyTitleEl.textContent = cfg.title;
    moneyMaxEl.textContent = cfg.subtitle;
    moneyLabelEl.textContent = cfg.label ?? t('game.amountLabel');
    moneyInputEl.value = '0';
    moneyModal.hidden = false;
    moneyInputEl.focus();
    moneyInputEl.select();
}

function closeMoneyModal(): void {
    moneyModalConfig = null;
    moneyModal.hidden = true;
}

moneyInputEl.addEventListener('input', () => sanitizeNumericInput(moneyInputEl));
moneyInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); moneyOkEl.click(); }
});

moneyOkEl.addEventListener('click', () => {
    if (!moneyModalConfig) { closeMoneyModal(); return; }
    const v = Math.min(sanitizeNumericInput(moneyInputEl), moneyModalConfig.max);
    if (v <= 0) { closeMoneyModal(); return; }
    const cb = moneyModalConfig.onSubmit;
    closeMoneyModal();
    cb(v);
});

moneyCancelEl.addEventListener('click', closeMoneyModal);
moneyOverlayEl.addEventListener('click', closeMoneyModal);

// ==================== Confirm modal ====================

interface ConfirmModalConfig {
    title: string;
    body: string;
    onConfirm: () => void;
}

let confirmModalConfig: ConfirmModalConfig | null = null;

function openConfirmModal(cfg: ConfirmModalConfig): void {
	confirmModalConfig = cfg;
	confirmTitleEl.textContent = cfg.title;
	confirmBodyEl.textContent = cfg.body;
	confirmModal.hidden = false;
	confirmOkEl.focus({ preventScroll: true });
}

function closeConfirmModal(): void {
    confirmModalConfig = null;
    confirmModal.hidden = true;
}

confirmOkEl.addEventListener('click', () => {
    const cfg = confirmModalConfig;
    closeConfirmModal();
    if (cfg) cfg.onConfirm();
    applyModeHighlight();
});
confirmCancelEl.addEventListener('click', () => { closeConfirmModal(); applyModeHighlight(); });
confirmOverlay.addEventListener('click', () => { closeConfirmModal(); applyModeHighlight(); });

// ==================== Rename modal ====================

let renameTileId: number | null = null;

function openRenameModal(tileId: number): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;
    const tile = currentState.tiles[tileId];
    if (!tile || tile.owner !== me) return;

    renameTileId = tileId;
    renameInputEl.value = tileNames.get(tileId) ?? '';
    renameModal.hidden = false;
    renameInputEl.focus();
    renameInputEl.select();
}


function closeRenameModal(): void {
    renameTileId = null;
    renameModal.hidden = true;
}

renameOkEl.addEventListener('click', async () => {
    if (renameTileId == null) { 
		closeRenameModal();
		return; 
	}
    const tileId = renameTileId;
    const name = renameInputEl.value.trim();
    closeRenameModal();
	if (IS_TUTORIAL) {
		if (name === '') tileNames.delete(tileId);
		else tileNames.set(tileId, name);
		renderLabels();
		return;
	}
    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/rename`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tileId, name }),
        });
        if (!r.ok) {
            let msg = t('err.http', { status: r.status });
            try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
            mapStatus.textContent = msg;
        }
    } catch (err) {
        mapStatus.textContent = t('err.network', { msg: err instanceof Error ? err.message : String(err) });
    }
});

countryColorEl.addEventListener('change', async () => {
  const hex = countryColorEl.value;
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  if (IS_TUTORIAL) {
    if (yourCountryIdx != null) {
      countryColors.set(yourCountryIdx, parseInt(hex.slice(1), 16));
      renderAll();
    }
    return;
  }
  try {
    const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ color: hex }),
    });
    if (!r.ok) {
      let msg = t('err.http', { status: r.status });
      try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
      mapStatus.textContent = msg;
    }
  } catch (err) {
    mapStatus.textContent = t('err.network', { msg: err instanceof Error ? err.message : String(err) });
  }
});

renameCancelEl.addEventListener('click', closeRenameModal);
renameOverlay.addEventListener('click', closeRenameModal);

// ==================== Handlers по режимам ====================

// --- Order 6: движение ---
function handleMoveClick(tileId: number): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;
    const tile = currentState.tiles[tileId];
    if (!tile) return;

    const sel = modeSelection.tiles;

    if (sel.length === 0) {
        if (tile.owner !== me) return;
        const avail = availableInTile(tileId);
        if (avail.inf + avail.can === 0) return;
        sel.push(tileId);
        applyModeHighlight();
        return;
    }

    const fromId = sel[0]!;
    if (tileId === fromId) {
        sel.length = 0;
        applyModeHighlight();
        return;
    }

    if (isNeighbour(fromId, tileId)) {
        const avail = availableInTile(fromId);
        const fromTile = currentState.tiles[fromId]!;
        // Пока открыта модалка — [from] зелёным + [to] оранжевым.
        mapView.setHighlightLayers([
            { tiles: [fromId], color: HL_GREEN },
            { tiles: [tileId], color: HL_ORANGE },
        ]);
        openTroopModal({
            title: t('modal.moveTitle', { from: fromId, to: tileId }),
            subtitle: t('modal.troops', { inf: avail.inf, can: avail.can }),
            maxInf: avail.inf,
            maxCan: avail.can,
            totalInf: fromTile.defenders.army.infantry,
            totalCan: fromTile.defenders.army.cannons,
            onSubmit: (inf, can) => {
                pendingOrders.push({
                    type: 6, owner: me,
                    from: currentState!.tiles[fromId]!,
                    to: currentState!.tiles[tileId]!,
                    infantry: inf, cannons: can,
                });
                sel.length = 0;
                renderOrders();
            },
        });
        return;
    }

    if (tile.owner === me) {
        const avail = availableInTile(tileId);
        if (avail.inf + avail.can > 0) {
            sel.length = 0;
            sel.push(tileId);
            applyModeHighlight();
            return;
        }
    }
    sel.length = 0;
    applyModeHighlight();
}

// --- Order 8: поддержка обороны ---
function handleSupportDefenseClick(tileId: number): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;
    const tile = currentState.tiles[tileId];
    if (!tile) return;

    const sel = modeSelection.tiles;

    if (sel.length === 0) {
        if (tile.owner !== me) return;
        const avail = availableInTile(tileId);
        if (avail.inf + avail.can === 0) return;
        sel.push(tileId);
        applyModeHighlight();
        return;
    }

    const fromId = sel[0]!;
    if (tileId === fromId) { sel.length = 0; applyModeHighlight(); return; }
    if (!isNeighbour(fromId, tileId)) return;

    const avail = availableInTile(fromId);
    const fromTile = currentState.tiles[fromId]!;
    mapView.setHighlightLayers([
        { tiles: [fromId], color: HL_GREEN },
        { tiles: [tileId], color: HL_ORANGE },
    ]);
    openTroopModal({
        title: t('modal.sdTitle', { from: fromId, to: tileId }),
        subtitle: t('modal.troops', { inf: avail.inf, can: avail.can }),
        maxInf: avail.inf,
        maxCan: avail.can,
        totalInf: fromTile.defenders.army.infantry,
        totalCan: fromTile.defenders.army.cannons,
        onSubmit: (inf, can) => {
            pendingOrders.push({
                type: 8, owner: me,
                from: currentState!.tiles[fromId]!,
                target: currentState!.tiles[tileId]!,
                infantry: inf, cannons: can,
            });
            sel.length = 0;
            renderOrders();
        },
    });
}

// --- Order 7: поддержка атаки ---
function handleSupportAttackClick(tileId: number): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;
    const tile = currentState.tiles[tileId];
    if (!tile) return;

    const sel = modeSelection.tiles;

       if (sel.length === 0) {
        if (tile.owner !== me) return;
        const avail = availableInTile(tileId);
        if (avail.inf + avail.can === 0) return;
        sel.push(tileId);
        applyModeHighlight();
        return;
    }

    if (sel.length === 1) {
        // шаг 2: выбор target_from. Разрешено tileId === from (см. §validateOrders).
        // Отмена шага — правый клик или Esc.
        const fromId = sel[0]!;
        sel.push(tileId);
        applyModeHighlight();
        return;
    }

    const [fromId, targetFromId] = sel as [number, number];
    // target_to должен быть соседом и from, и target_from.
    // Совпадение с from/target_from запрещено (иначе это вырожденный случай).
    if (tileId === fromId || tileId === targetFromId) {
        sel.length = 0;
        applyModeHighlight();
        return;
    }
    if (!isNeighbour(targetFromId, tileId)) return;
    if (!isNeighbour(fromId, tileId)) return;

    const avail = availableInTile(fromId);
    const fromTile = currentState.tiles[fromId]!;
    // Preview-подсветка [from(green), target_from(orange), target_to(red)].
    // При from === target_from — тот же тайл: orange перекрывает green,
    // но red отдельный, поэтому визуально читается как «источник = цель атаки».
    const preview = new Map<number, string>();
    preview.set(fromId, HL_GREEN);
    preview.set(targetFromId, HL_ORANGE);
    preview.set(tileId, HL_RED);
    mapView.setHighlightLayers(
        [...preview.entries()].map(([id, color]) => ({ tiles: [id], color })),
    );
    openTroopModal({
        title: t('modal.saTitle', { from: fromId, tf: targetFromId, to: tileId }),
        subtitle: t('modal.troops', { inf: avail.inf, can: avail.can }),
        maxInf: avail.inf,
        maxCan: avail.can,
        totalInf: fromTile.defenders.army.infantry,
        totalCan: fromTile.defenders.army.cannons,
        onSubmit: (inf, can) => {
            pendingOrders.push({
                type: 7, owner: me,
                from: currentState!.tiles[fromId]!,
                target_from: currentState!.tiles[targetFromId]!,
                target_to: currentState!.tiles[tileId]!,
                infantry: inf, cannons: can,
            });
            sel.length = 0;
            renderOrders();
        },
    });
}

// --- Order 1: инвестиции ---
function handleInvestClick(tileId: number): void {
    if (!currentState) return;
    const tile = currentState.tiles[tileId];
    if (!tile) return;

    if (investmentTiles.has(tileId)) investmentTiles.delete(tileId);
    else investmentTiles.add(tileId);
    syncInvestOrder();
    renderOrders();
}

/**
 * Превращает текущий persistent-выбор invest в Order 1 и добавляет его
 * к pendingOrders. Вызывается в момент «Готов», до отправки на сервер.
 * Если тайлов нет или сумма = 0 — ничего не делает.
 */
function commitInvestDraft(): void {
    if (investmentTiles.size === 0) return;
    const amount = parseInt(investAmountEl.value, 10) || 0;
    if (amount <= 0) return;
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;

    pendingOrders.push({
        type: 1, owner: me,
        investments: amount,
        tiles: [...investmentTiles].map(id => currentState!.tiles[id]!),
    });
}

// --- Order 3: подарок ---
function handleGiftClick(tileId: number): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;

    const recipient = currentState.countries.find(
        c => c.capital != null && c.capital.id === tileId,
    );
    if (!recipient || recipient.id === me.id) return;

    const avail = maxForGift();
    if (avail <= 0) return;

    openMoneyModal({
        title: t('modal.giftTitle', { id: recipient.id }),
        subtitle: t('modal.money', { amount: avail }),
        max: avail,
        onSubmit: (gift) => {
            if (gift <= 0) return;
            pendingOrders.push({ type: 3, owner: me, recipient, gift });
            renderOrders();
            exitMode();
        },
    });
}

// --- Order 5: отступление ---
function handleRetreatClick(tileId: number): void {
    if (!currentState || yourCountryIdx == null) return;
    const me = currentState.countries[yourCountryIdx];
    if (!me) return;
    const tile = currentState.tiles[tileId];
    if (!tile) return;

    const sel = modeSelection.tiles;

    if (sel.length === 0) {
        // Order 5 допустим для любого тайла: retreat_province индексируется
        // по стране, и он релевантен не только для обороны своих тайлов,
        // но и для атаки на чужие — при провале атаки отступающие уходят
        // в retreat_province[своя страна] именно атакованного тайла.
        sel.push(tileId);
        applyModeHighlight();
        return;
    }

    const fromId = sel[0]!;
    if (tileId === fromId) { sel.length = 0; applyModeHighlight(); return; }
    if (!isNeighbour(fromId, tileId)) return;

    mapView.setHighlightLayers([
        { tiles: [fromId], color: HL_GREEN },
        { tiles: [tileId], color: HL_ORANGE },
    ]);
    openConfirmModal({
        title: t('modal.retreatTitle', { from: fromId, to: tileId }),
        body: t('modal.retreatBody'),
        onConfirm: () => {
            const fromTile = currentState!.tiles[fromId]!;
            for (let i = pendingOrders.length - 1; i >= 0; i--) {
                const o = pendingOrders[i]!;
                if (o.type === 5 && o.tile === fromTile) pendingOrders.splice(i, 1);
            }
            pendingOrders.push({
                type: 5, owner: me,
                tile: fromTile,
                retreat_province: currentState!.tiles[tileId]!,
            });
            sel.length = 0;
            renderOrders();
        },
    });
}

// --- Rename ---
function handleRenameClick(tileId: number): void {
    openRenameModal(tileId);
}

// ==================== Dispatcher кликов по карте ====================

mapView.onCancelStep(() => {
    cancelCurrentStep();
});

mapView.onTileClick((tileId) => {
    if (isOrderingBlocked()) return;

	if (tileId == null) {
		modeSelection.tiles = [];
		mapView.clearSelection();
		mapView.clearHighlight();
		renderHint();
		return;
	 }

    if (activeMode === 'none') return;

    switch (activeMode) {
        case 'move': handleMoveClick(tileId); break;
        case 'supportAttack': handleSupportAttackClick(tileId); break;
        case 'supportDefense': handleSupportDefenseClick(tileId); break;
        case 'invest': handleInvestClick(tileId); break;
        case 'gift': handleGiftClick(tileId); break;
        case 'retreat': handleRetreatClick(tileId); break;
        case 'rename': handleRenameClick(tileId); break;
    }
});

// ==================== Ready button ====================

readyBtn.addEventListener('click', async () => {
    if (myReady) return;
	if (IS_TUTORIAL) {
        runTutorialTurn();
        return;
    }
    readyBtn.disabled = true;
    readyBtn.textContent = t('game.sending');

    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/orders`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orders: ordersToJSON(ordersForSend()), ready: true }),
        });
		
        if (!r.ok) {
            let msg = t('err.http', { status: r.status });
            try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
            mapStatus.textContent = msg;
            readyBtn.disabled = false;
            readyBtn.textContent = t('game.ready');
            return;
        }
        myReady = true;
        modeSelection.tiles = [];
        closeAllOrderModals();
        mapView.clearSelection();
        mapView.clearHighlight();
        renderReadyBar();
        renderOrders();
        renderModeBar();
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        mapStatus.textContent = t('err.network', { msg });
        readyBtn.disabled = false;
        readyBtn.textContent = t('game.ready');
    }
});



const TUTORIAL_PLAYER_CAP = 0;
const TUTORIAL_PLAYER_IDX = 0;
const TUTORIAL_BOT_IDX = 1;
const MIDDLE_TILE_ID = 3;
const MIDDLE_ECO_TRIGGER = 100;
const ATTACK_ECO_ON_RATIO = 1.5;
const ATTACK_ECO_OFF_RATIO = 1.25;

function round3Down(x: number): number {
    return Math.floor(Math.max(0, x) * 1000) / 1000;
}

function holdsBattle(D2: number, D1: number, enemyInfEff: number, enemyCan: number): boolean {
    const d2Rem = Math.max(0, D2 - enemyCan);
    const overflow = Math.max(0, enemyCan - D2);
    const d1Rem = Math.max(0, D1 - overflow);
    return 2 * d2Rem + d1Rem > enemyInfEff;
}

function minExtraInfantryForBattle(
    D2: number,
    D1: number,
    enemyInfEff: number,
    enemyCan: number,
    addsTo: '1x' | '2x',
): number {
    if (holdsBattle(D2, D1, enemyInfEff, enemyCan)) return 0;

    if (addsTo === '1x') {
        const d2Rem = Math.max(0, D2 - enemyCan);
        const overflow = Math.max(0, enemyCan - D2);
        let b = Math.max(0, Math.ceil(enemyInfEff + 1 - 2 * d2Rem + overflow - D1));
        while (!holdsBattle(D2, D1 + b, enemyInfEff, enemyCan)) b += 1;
        return b;
    }

    let b: number;
    if (D1 > enemyInfEff) {
        b = Math.max(0, Math.ceil(enemyInfEff + 1 - D1 + enemyCan - D2));
    } else {
        b = Math.max(0, Math.ceil((enemyInfEff + 1 - D1) / 2) + enemyCan - D2);
    }
    while (!holdsBattle(D2 + b, D1, enemyInfEff, enemyCan)) b += 1;
    return b;
}

/**
 * Сколько пехоты докупить для удержания `defenseId` в горизонте `horizon`,
 * и насколько тайл недозащищён ПРЯМО СЕЙЧАС (earlyGap) — т.е. падёт раньше,
 * чем придут покупки. Сканируем ВСЕ ходы t=0..maxT (а не только t>=buyArrivalT),
 * иначе не видно ранней атаки соседа. Худший случай покупок игрока теперь
 * учитывает накопленный доход — бюджет защиты «ценой всего».
 */
function calcDefenseBuyNeed(
    state: GameState,
    bot: GameState['countries'][number],
    player: GameState['countries'][number],
    defenseId: number,
    horizon: number,
    includeWorstFutureBuys: boolean,
    extraEnemyCan = 0,
): { need: number; earlyGap: number } {
    const capId = state.tilescount - 1;
    const buyArrivalT = Math.max(0, capId - defenseId);

    const botInfAt = (id: number): number => {
        const t = state.tiles[id];
        return t && t.owner === bot ? t.defenders.army.infantry : 0;
    };
    const botCanAt = (id: number): number => {
        const t = state.tiles[id];
        return t && t.owner === bot ? t.defenders.army.cannons : 0;
    };

    const playerEco = player.tiles.reduce((s, t) => s + t.economy, 0);
    const maxT = includeWorstFutureBuys
        ? Math.max(horizon, buyArrivalT + 1)
        : Math.max(horizon - 1, buyArrivalT);

    let need = 0;
    let earlyGap = 0;

    for (let t = 0; t <= maxT; t++) {
        let enemyInf = 0;
        let enemyCan = extraEnemyCan;
        for (let j = 0; j < defenseId; j++) {
            const tile = state.tiles[j];
            if (!tile || tile.owner !== player) continue;
            if (defenseId - j <= t + 1) {
                enemyInf += tile.defenders.army.infantry;
                enemyCan += tile.defenders.army.cannons;
            }
        }
        if (includeWorstFutureBuys) {
            const playerCapDist = defenseId - TUTORIAL_PLAYER_CAP;
            if (t >= playerCapDist) {
                enemyInf += Math.floor(player.treasury);
                enemyInf += Math.floor(playerEco) * (t - playerCapDist);
            }
        }

        let existing2x = 0;
        for (let k = defenseId; k <= Math.min(capId, defenseId + t); k++) existing2x += botInfAt(k);
        const existing1x = defenseId + t + 1 <= capId ? botInfAt(defenseId + t + 1) : 0;
        let botCan = 0;
        for (let k = defenseId; k <= Math.min(capId, defenseId + t + 1); k++) botCan += botCanAt(k);
        const enemyInfEff = Math.max(0, enemyInf - botCan);

        if (t < buyArrivalT) {
            // Покупки ещё не успевают. Брешь гарнизона имеет смысл только если
            // на этом ходу действительно есть кого встречать: пустой тайл без
            // атакующих не «падает», и скупать всю казну не нужно.
            if (enemyInf > 0 || enemyCan > 0) {
                earlyGap = Math.max(earlyGap,
                    minExtraInfantryForBattle(existing2x, existing1x, enemyInfEff, enemyCan, '2x'));
            }
        } else {
            const addsTo: '1x' | '2x' = (defenseId === capId || t > buyArrivalT) ? '2x' : '1x';
            need = Math.max(need,
                minExtraInfantryForBattle(existing2x, existing1x, enemyInfEff, enemyCan, addsTo));
        }
    }
    return { need, earlyGap };
}

/** Минимальный гарнизон в `defenseId`, чтобы пережить атаку игрока на следующем ходу (тыл помогает как 1x). */
function garrisonToHoldNow(
    state: GameState,
    bot: GameState['countries'][number],
    player: GameState['countries'][number],
    defenseId: number,
): number {
    const capId = state.tilescount - 1;
    const botInfAt = (id: number): number => {
        const t = state.tiles[id];
        return t && t.owner === bot ? t.defenders.army.infantry : 0;
    };
    const botCanAt = (id: number): number => {
        const t = state.tiles[id];
        return t && t.owner === bot ? t.defenders.army.cannons : 0;
    };
    let enemyInf = 0, enemyCan = 0;
    for (let j = 0; j < defenseId; j++) {
        const tile = state.tiles[j];
        if (!tile || tile.owner !== player) continue;
        if (defenseId - j <= 1) {
            enemyInf += tile.defenders.army.infantry;
            enemyCan += tile.defenders.army.cannons;
        }
    }
    const cur = botInfAt(defenseId);
    const rear1x = defenseId + 1 <= capId ? botInfAt(defenseId + 1) : 0;
    const enemyInfEff = Math.max(0, enemyInf - botCanAt(defenseId));
    return cur + minExtraInfantryForBattle(cur, rear1x, enemyInfEff, enemyCan, '2x');
}

/** Совокупная угроза игрока центру в пределах `horizon` ходов (полевая армия + покупки). */
function playerReachableThreat(
    state: GameState,
    player: GameState['countries'][number],
    defenseId: number,
    horizon: number,
): { inf: number; can: number } {
    let inf = 0, can = 0;
    for (let j = 0; j < defenseId; j++) {
        const tile = state.tiles[j];
        if (!tile || tile.owner !== player) continue;
        if (defenseId - j <= horizon) {
            inf += tile.defenders.army.infantry;
            can += tile.defenders.army.cannons;
        }
    }
    const playerEco = player.tiles.reduce((s, t) => s + t.economy, 0);
    inf += Math.floor(player.treasury) + 2 * Math.floor(playerEco);
    return { inf, can };
}

function buildHardBotOrders(
    state: GameState,
    botIdx: number,
    targetTileId: number,
): Order[] {
    const bot = state.countries[botIdx];
    const player = state.countries[TUTORIAL_PLAYER_IDX];
    if (!bot || !player) return [];

    const orders: Order[] = [];
    const capId = state.tilescount - 1;

    // 0) Первый ход — отступления и стартовый план (без изменений).
    if (state.turn === 0) {
        for (const tile of state.tiles) {
            const retreatId = tile.id < targetTileId ? tile.id - 1 : tile.id + 1;
            const retreatTile = state.tiles[retreatId];
            if (!retreatTile || !tile.neighbours.includes(retreatTile)) continue;
            orders.push({ type: 5, owner: bot, tile, retreat_province: retreatTile });
        }
        const buyInf = bot.treasury >= 1 ? 1 : 0;
        if (buyInf > 0) orders.push({ type: 4, owner: bot, infantry: buyInf, cannons: 0 });
        const investAmount = round3Down(bot.treasury - buyInf);
        const initTiles = [4, 5, 6].map(id => state.tiles[id]).filter((t): t is Tile => Boolean(t));
        if (investAmount > 0 && initTiles.length > 0) {
            orders.push({ type: 1, owner: bot, investments: investAmount, tiles: initTiles });
        }
        return orders;
    }

    const botEco = bot.tiles.reduce((s, t) => s + t.economy, 0);
    const playerEco = player.tiles.reduce((s, t) => s + t.economy, 0);

    const middleTile = state.tiles[MIDDLE_TILE_ID];
    const contestMiddle = Boolean(middleTile && middleTile.economy >= MIDDLE_ECO_TRIGGER);
    const centerIsBot = Boolean(middleTile && middleTile.owner === bot);
    const centerInDanger = contestMiddle && !centerIsBot; // ценный центр ещё не наш

    // 1) Пока ценный центр не под нашим контролем — не гонимся к столице игрока.
    if (!botAttackMode) {
        const coreSafe = state.tiles[4]?.owner === bot || botEco >= 2 * Math.max(playerEco, 1);
        if (state.turn >= 2 && coreSafe && !centerInDanger
            && botEco >= ATTACK_ECO_ON_RATIO * Math.max(playerEco, 1)) {
            botAttackMode = true;
        }
    } else if (botEco < ATTACK_ECO_OFF_RATIO * Math.max(playerEco, 1) || centerInDanger) {
        botAttackMode = false;
    }

    // 2) Атака: ценный центр держим гарнизоном, вперёд идёт только излишек.
    if (botAttackMode) {
        const buyInf = Math.floor(bot.treasury);
        if (buyInf > 0) orders.push({ type: 4, owner: bot, infantry: buyInf, cannons: 0 });

        const ownedIds = bot.tiles.map(t => t.id);
        const frontId = ownedIds.length > 0 ? Math.min(...ownedIds) : capId;
        let rearInf = 0;
        for (const t of bot.tiles) if (t.id > frontId) rearInf += t.defenders.army.infantry;

        const holdForce = (contestMiddle && centerIsBot)
            ? garrisonToHoldNow(state, bot, player, MIDDLE_TILE_ID) : 0;

        for (const tile of state.tiles) {
            if (tile.owner !== bot) continue;
            const inf = tile.defenders.army.infantry;
            const can = tile.defenders.army.cannons;
            if (inf <= 0 && can <= 0) continue;
            if (tile.id <= targetTileId) continue;
            const nextTile = state.tiles[tile.id - 1];
            if (!nextTile || !tile.neighbours.includes(nextTile)) continue;

            let sendInf = inf;
            if (tile.id === MIDDLE_TILE_ID && contestMiddle && centerIsBot) {
                sendInf = Math.max(0, inf - holdForce);
                if (sendInf <= 0) continue;
            }

            if (tile.id > frontId && tile.id !== MIDDLE_TILE_ID) {
                orders.push({ type: 6, owner: bot, from: tile, to: nextTile, infantry: inf, cannons: can });
                continue;
            }

            const nInf = nextTile.owner === player ? nextTile.defenders.army.infantry : 0;
            const nCan = nextTile.owner === player ? nextTile.defenders.army.cannons : 0;
            const next2 = nextTile.id - 1 >= 0 ? state.tiles[nextTile.id - 1] : undefined;
            const n2Threat = next2 && next2.owner === player
                ? next2.defenders.army.infantry + next2.defenders.army.cannons : 0;
            const canBreakNext = sendInf > 2 * nInf + nCan;
            const safeFromEmptyWalkIn = nInf > 0 || nCan > 0 || sendInf > n2Threat || (rearInf + buyInf === 0);

            if (nextTile.owner !== player || (canBreakNext && safeFromEmptyWalkIn)) {
                orders.push({ type: 6, owner: bot, from: tile, to: nextTile, infantry: sendInf, cannons: can });
            }
        }
        return orders;
    }

    // 3) Долгосрочный режим: защита / оспаривание ключевого фронта.
    const desiredFrontId = contestMiddle ? MIDDLE_TILE_ID : 4;
    const desiredFrontTile = state.tiles[desiredFrontId];

    let ownedFrontId = capId;
    for (let id = desiredFrontId; id <= capId; id++) {
        if (state.tiles[id]?.owner === bot) { ownedFrontId = id; break; }
    }
    let totalBotInfRear = 0;
    for (let id = desiredFrontId; id <= capId; id++) {
        const t = state.tiles[id];
        if (t && t.owner === bot) totalBotInfRear += t.defenders.army.infantry;
    }

    let neededInf = 0;
    let earlyGap = 0;

    if (desiredFrontTile && desiredFrontTile.owner === player) {
        const targetInf = desiredFrontTile.defenders.army.infantry;
        const targetCan = desiredFrontTile.defenders.army.cannons;
        const breakNeed = 2 * targetInf + targetCan + 1;
        const holdHorizon = desiredFrontId <= MIDDLE_TILE_ID ? 4 : 3;
        const hold = calcDefenseBuyNeed(state, bot, player, desiredFrontId, holdHorizon,
            desiredFrontId <= MIDDLE_TILE_ID, targetCan);
        const rearDef = calcDefenseBuyNeed(state, bot, player, ownedFrontId, 3, false);
        // Захватываем, только если сможем и пробить, и удержать против контратаки.
        const holdAfter = garrisonToHoldNow(state, bot, player, desiredFrontId);
        const captureThreshold = breakNeed + holdAfter;
        const breakMissing = Math.max(0, captureThreshold - totalBotInfRear);
        neededInf = Math.max(hold.need, breakMissing, rearDef.need);
        earlyGap = Math.max(hold.earlyGap, rearDef.earlyGap);
    } else {
        const horizon = desiredFrontId <= MIDDLE_TILE_ID ? 4 : 3;
        const def = calcDefenseBuyNeed(state, bot, player, desiredFrontId, horizon,
            desiredFrontId <= MIDDLE_TILE_ID);
        neededInf = def.need;
        earlyGap = def.earlyGap;
        if (desiredFrontTile && desiredFrontTile.owner !== bot && totalBotInfRear === 0) {
            neededInf = Math.max(neededInf, 1);
        }
    }

    // «Ценой всего»: пока ценный центр наш, но не покрывает угрозу игрока,
    // покупаем пехоту на всю казну (без инвестиций), пока гарнизон не вырастет.
    if (contestMiddle && centerIsBot && middleTile) {
        const threat = playerReachableThreat(state, player, MIDDLE_TILE_ID, 4);
        const requiredGarrison = Math.ceil(threat.inf / 2) + threat.can + 1;
        if (middleTile.defenders.army.infantry < requiredGarrison) {
            neededInf = Math.floor(bot.treasury);
            earlyGap = Math.max(earlyGap, 1);
        }
    }
    // Если фронт падёт раньше прихода подкреплений — тоже покупаем всё.
    if (earlyGap > 0) neededInf = Math.max(neededInf, Math.floor(bot.treasury));

    const buyInf = Math.min(Math.floor(bot.treasury), Math.max(0, neededInf));
    if (buyInf > 0) orders.push({ type: 4, owner: bot, infantry: buyInf, cannons: 0 });

    const investAmount = round3Down(bot.treasury - buyInf);
    const investTiles: Tile[] = [];
    for (let id = 4; id <= capId; id++) {
        const t = state.tiles[id];
        if (!t) continue;
        if (t.owner === bot || (state.turn <= 2 && t.owner !== player)) investTiles.push(t);
    }
    // Не вкладываемся в центр, который вот-вот падёт (не дарим экономику врагу).
    if (contestMiddle && middleTile && middleTile.owner === bot && earlyGap === 0) {
        investTiles.push(middleTile);
    }
    if (investTiles.length === 0) for (const t of bot.tiles) investTiles.push(t);
    if (investAmount > 0 && investTiles.length > 0) {
        orders.push({ type: 1, owner: bot, investments: investAmount, tiles: investTiles });
    }

    for (const tile of state.tiles) {
        if (tile.owner !== bot) continue;
        if (tile.id <= desiredFrontId) continue;
        const inf = tile.defenders.army.infantry;
        const can = tile.defenders.army.cannons;
        if (inf <= 0 && can <= 0) continue;
        const nextTile = state.tiles[tile.id - 1];
        if (!nextTile || !tile.neighbours.includes(nextTile)) continue;
        if (nextTile.id === desiredFrontId && nextTile.owner === player) {
            const eInf = nextTile.defenders.army.infantry;
            const eCan = nextTile.defenders.army.cannons;
            const holdAfter = garrisonToHoldNow(state, bot, player, desiredFrontId);
            if (inf <= 2 * eInf + eCan + holdAfter) continue; // пробить И удержать, иначе ждём
        }
        orders.push({ type: 6, owner: bot, from: tile, to: nextTile, infantry: inf, cannons: can });
    }

    return orders;
}

function buildEasyBotOrders(
    state: GameState,
    botIdx: number,
    targetTileId: number,
): Order[] {
    const bot = state.countries[botIdx];
    if (!bot) return [];

    const orders: Order[] = [];

    if (state.turn === 0) {
        for (const tile of state.tiles) {
            const retreatId = tile.id < targetTileId ? tile.id - 1 : tile.id + 1;
            const retreatTile = state.tiles[retreatId];
            if (!retreatTile || !tile.neighbours.includes(retreatTile)) continue;
            orders.push({
                type: 5,
                owner: bot,
                tile,
                retreat_province: retreatTile,
            });
        }
    }

    // 1) Купить на все деньги пехоту (1 пехота = 1 ₵)
    const buyInf = Math.floor(bot.treasury);
    if (buyInf > 0) {
        orders.push({
            type: 4,
            owner: bot,
            infantry: buyInf,
            cannons: 0,
        });
    }

    // 2) Переместить всю пехоту на 1 клетку к столице игрока
    for (const tile of state.tiles) {
        if (tile.owner !== bot) continue;
        const inf = tile.defenders.army.infantry;
        if (inf <= 0) continue;
        if (tile.id === targetTileId) continue;

        const nextId = tile.id > targetTileId ? tile.id - 1 : tile.id + 1;
        const nextTile = state.tiles[nextId];
        if (!nextTile || !tile.neighbours.includes(nextTile)) continue;

        orders.push({
            type: 6,
            owner: bot,
            from: tile,
            to: nextTile,
            infantry: inf,
            cannons: 0,
        });
    }

    return orders;
}

function buildBotOrders(
    state: GameState,
    botIdx: number,
    targetTileId: number,
): Order[] {
    if (BOT_DIFFICULTY === 'easy') {
        return buildEasyBotOrders(state, botIdx, targetTileId);
    }
    return buildHardBotOrders(state, botIdx, targetTileId);
}

function runTutorialTurn(): void {
    if (!currentState) return;

    const playerOrders = ordersForSend();
    const botOrders = buildBotOrders(currentState, TUTORIAL_BOT_IDX, TUTORIAL_PLAYER_CAP);
    const allOrders = [...playerOrders, ...botOrders];

    const validOrders = validateOrders(currentState, allOrders);
    const appliedSerialized = ordersToJSON(validOrders);

    let movementSnapshot: SerializedGameState | null = null;
    const next = applyTurn(currentState, allOrders, {
        onMovementPhase: (s) => {
            movementSnapshot = toJSON(structuredClone(s));
        },
    });
    const finalState = toJSON(next);

    const wasAtEnd = isAtLive();
    turns.push({
        turn: next.turn,
        movement: movementSnapshot,
        final: finalState,
        orders: appliedSerialized,
    });

    currentState = fromJSON(finalState);
    parsedCache.clear();
    if (wasAtEnd) { viewingIndex = turns.length - 1; viewingPhase = 'final'; }

    accumulatedOrders = [];
    keepAmount = 0;
    keepAmountEl.value = '0';
    pendingOrders = pendingOrders.filter(o => o.type === 1);
    syncInvestOrder();
    myReady = false;
    modeSelection.tiles = [];
    closeAllOrderModals();
    mapView.clearSelection();
    mapView.clearHighlight();

    tutorialRefreshEndVote();
	if (endPending) {
		finishGame(buildStandingRows(currentState), currentState?.turn ?? 0);
		return;
	}
	renderAll();
}









// ==================== Хост: разрешение хода ====================

async function resolveTurn(): Promise<void> {
    if (!currentState) return;

    const rawOrders = accumulatedOrders.slice();

    let allOrders: Order[];
    try {
        allOrders = ordersFromJSON(rawOrders, currentState);
    } catch (err) {
        console.error('[host] resolveTurn: не удалось разобрать приказы', err);
        return;
    }

    // Провалидированный набор — именно он уйдёт в applyTurn и его же
    // мы отправим как `appliedOrders` (для стрелок в истории).
    const validOrders = validateOrders(currentState, allOrders);
    const appliedSerialized = ordersToJSON(validOrders);

    let movementSnapshot: SerializedGameState | null = null;
    const next = applyTurn(currentState, allOrders, {
        onMovementPhase: (s) => {
            movementSnapshot = toJSON(structuredClone(s));
        },
    });
    const finalState = toJSON(next);

    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/state`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                state: finalState,
                movementState: movementSnapshot,
                appliedOrders: appliedSerialized,
            }),
        });
        if (!r.ok) {
            console.warn('[host] resolveTurn: POST /state →', r.status);
            const recovered = await fetchStateRaw();
            if (recovered) {
                currentState = fromJSON(recovered);
                const last = turns[turns.length - 1];
                if (last && last.turn === recovered.turn) {
                    last.final = recovered;
                    parsedCache.clear();
                }
            }
            renderAll();
            return;
        }
    } catch (err) {
        console.error('[host] resolveTurn: network error', err);
    }
}

// ==================== AFK ====================

afkBtn.addEventListener('click', async () => {
    const next = !isAfk;
	if (IS_TUTORIAL) {
        isAfk = next;
        if (myUsername) {
            if (next) lastAfk.add(myUsername);
            else lastAfk.delete(myUsername);
        }
        renderAfk();
        renderParticipants();
		tutorialRefreshEndVote();
		renderEndGamePanel();
        return;
    }
    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/afk`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ afk: next }),
        });
        if (r.ok) { isAfk = next; renderAfk(); }
        else {
            let msg = t('err.http', { status: r.status });
            try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
            mapStatus.textContent = msg;
        }
    } catch (err) {
        mapStatus.textContent = t('err.network', { msg: err instanceof Error ? err.message : String(err) });
    }
});


// ==================== Сеть ====================

async function fetchMe(): Promise<string | null> {
    try {
        const r = await fetch('/me');
        if (!r.ok) return null;
        const j = await r.json() as { user?: { username?: string } };
        return j.user?.username ?? null;
    } catch { return null; }
}

async function fetchWhoami(): Promise<WhoamiResponse | null> {
    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/whoami`);
        if (!r.ok) return null;
        return await r.json() as WhoamiResponse;
    } catch { return null; }
}

async function fetchStateRaw(): Promise<SerializedGameState | null> {
    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/state`);
        if (!r.ok) { mapStatus.textContent = t('state.fetchFailed', { status: r.status }); return null; }
        const j = await r.json();
        const serialized = (j && typeof j === 'object' && 'state' in j) ? j.state : j;
        return serialized as SerializedGameState;
    } catch (err) {
        mapStatus.textContent = t('state.fetchError', { msg: err instanceof Error ? err.message : String(err) });
        return null;
    }
}

async function fetchHistory(): Promise<HistoryResponse | null> {
    try {
        const r = await fetch(`/lobby/${encodeURIComponent(CODE!)}/history`);
        if (!r.ok) return null;
        return await r.json() as HistoryResponse;
    } catch { return null; }
}

async function fetchMap(version: number): Promise<void> {
    try {
        const url = `/lobby/${encodeURIComponent(CODE!)}/map?v=${version}`;
        const r = await fetch(url);
        if (!r.ok) { mapStatus.textContent = t('map.downloadFailed', { status: r.status }); return; }
        const blob = await r.blob();
        await mapView.loadFromBlob(blob);
    } catch (err) {
        mapStatus.textContent = t('map.downloadError', { msg: err instanceof Error ? err.message : String(err) });
    }
}







async function bootstrapTutorial(): Promise<void> {
	participantsPanel.hidden = true;
    participantsPanel.style.display = 'none';
	afkPanel.hidden = true;
    afkPanel.style.display = 'none';
	botAttackMode = false;
	
	
	const bgEl = document.getElementById('bg');
    if (bgEl instanceof HTMLVideoElement) {
        bgEl.pause();
        bgEl.removeAttribute('src');
        bgEl.load();
		const img = document.createElement('img');
        img.id = 'bg';
        img.style.filter = 'none';
        img.style.opacity = '1';
        bgEl.replaceWith(img);
        bgEl.replaceWith(img);
        tutorialBgImg = img;
    } else if (bgEl instanceof HTMLImageElement) {
        tutorialBgImg = bgEl;
    }
    updateTutorialBackground(0);
	
	
    backToMainEl.textContent = t('game.exit');

    myUsername = (await fetchMe()) ?? t('game.player');
    youAreHost = true;
    yourCountryIdx = 0;
    lastParticipants = [myUsername, t('game.bot')];
    lastHost = myUsername;
    lastAfk = new Set();
    isAfk = false;
	
	tutorialEndVote = false;
	gameIsOver = false;
	
    try {
        const r = await fetch('/1v1.spielmap');
        if (!r.ok) {
            mapStatus.textContent = t('map.downloadFailed', { status: r.status });
            return;
        }
        const blob = await r.blob();
        await mapView.loadFromBlob(blob);
    } catch (err) {
        mapStatus.textContent = t('map.downloadError', { msg: err instanceof Error ? err.message : String(err) });
		return;
    }

    const info = mapView.loadedMapData?.info;
    if (!info) {
        mapStatus.textContent = t('map.readFailed');
        return;
    }

    const tilecount = info.tilecount as number;
    const neighbours = info.neighbours as number[][];
    const economies = info.economies as number[] | undefined;
    const botCap = tilecount - 1; // 6 на 1v1.spielmap

    const infoRecord = info as unknown as Record<string, unknown>;
    const startingTreasury =
        typeof infoRecord.startingTreasury === 'number' && Number.isFinite(infoRecord.startingTreasury)
            ? infoRecord.startingTreasury
            : typeof infoRecord.treasury === 'number' && Number.isFinite(infoRecord.treasury)
                ? infoRecord.treasury
                : Array.isArray(economies) && typeof economies[TUTORIAL_PLAYER_CAP] === 'number'
                    ? economies[TUTORIAL_PLAYER_CAP]
                    : INITIAL_TREASURY;

    currentState = createInitialState({
        tilecount,
        neighbours,
        capitals: [TUTORIAL_PLAYER_CAP, botCap],
        startingEconomy: INITIAL_ECONOMY,
        startingTreasury,
        tileEconomies: economies,
    });

    const initialSerialized = toJSON(currentState);
    turns = [{
        turn: initialSerialized.turn,
        movement: null,
        final: initialSerialized,
        orders: [],
    }];
    viewingIndex = 0;
	viewingPhase = 'final';
    syncInvestOrder();
    renderAll();
	tutorialRefreshEndVote();
	renderEndGamePanel();
}













// ==================== SSE ====================

let eventSource: EventSource | null = null;

async function bootstrap(): Promise<void> {
	if (IS_TUTORIAL) {
		await bootstrapTutorial();
		return;
	}
    myUsername = await fetchMe();
    if (!myUsername) { location.href = '../index.html'; return; }

    const who = await fetchWhoami();
    if (!who) { location.href = '../index.html'; return; }
    youAreHost = who.youAreHost;
    yourCountryIdx = who.yourCountryIdx;

    const hist = await fetchHistory();
    if (hist && Array.isArray(hist.entries) && hist.entries.length > 0) {
        turns = hist.entries.map(e => ({
            turn: e.turn,
            movement: e.movement,
            final: e.final,
            orders: e.orders,
        }));
        viewingIndex = turns.length - 1;
		viewingPhase = 'final';
        const last = turns[turns.length - 1]!;
        currentState = fromJSON(last.final);
    } else {
        const initialSerialized = await fetchStateRaw();
        if (initialSerialized) {
            currentState = fromJSON(initialSerialized);
            turns = [{
                turn: initialSerialized.turn,
                movement: null,
                final: initialSerialized,
                orders: [],
            }];
            viewingIndex = 0;
			viewingPhase = 'final';
        }
    }
    syncInvestOrder();
    renderAll();

	const st = await fetchStandings();
	if (st && st.gameOver) {
		finishGame(rowsFromEntries(st.standings), st.turn);
	}

    eventSource = new EventSource(`/lobby/${encodeURIComponent(CODE!)}/events`);
    eventSource.onmessage = (e: MessageEvent<string>) => {
        let data: SseEvent;
        try { data = JSON.parse(e.data) as SseEvent; }
        catch (err) { console.error('Не удалось разобрать SSE:', err); return; }

        switch (data.type) {
            case 'participants':
                lastParticipants = data.participants;
                lastHost = data.host;
                lastAfk = new Set(data.afk ?? []);
                isAfk = myUsername != null && lastAfk.has(myUsername);
                renderParticipants();
                renderAfk();
                break;

            case 'mapVersion':
                if (data.version !== lastMapVersion) {
                    lastMapVersion = data.version;
                    if (data.version > 0) {
                        void (async () => {
                            await fetchMap(data.version);
                            renderAll();
                        })();
                    }
                }
                break;

            case 'countries': {
				// Порядок стран на сервере — сортировка по username (см. /start).
				const sorted = data.countries.map(([u]) => u).sort((a, b) => a.localeCompare(b));
				countryOwners = new Map(sorted.map((u, i) => [i, u]));
				renderEndGamePanel();
				break;
			}

			case 'gameStart':
				void (async () => {
					const w = await fetchWhoami();
					if (w) {
						youAreHost = w.youAreHost;
						yourCountryIdx = w.yourCountryIdx;
						keepAmount = 0;            // ← добавлено
						keepAmountEl.value = '0';  // ← добавлено
						syncInvestOrder();
						renderAll();
					}
				})();
				break;

            case 'hostChanged':
                lastHost = data.host;
                void (async () => {
                    const w = await fetchWhoami();
                    if (w) { youAreHost = w.youAreHost; renderAll(); }
                })();
                break;

			case 'turnStarted':
				myReady = false;
				keepAmount = 0;
				keepAmountEl.value = '0';
				pendingOrders = pendingOrders.filter(o => o.type === 1);
				syncInvestOrder();
                modeSelection.tiles = [];
                closeAllOrderModals();
                mapView.clearSelection();
                mapView.clearHighlight();
                renderOrders();
                renderReadyBar();
                renderModeBar();
                break;

            case 'ordersBatch':
                accumulatedOrders = accumulatedOrders.concat(data.orders);
                break;

            case 'allReady':
                if (youAreHost) void resolveTurn();
                break;

            case 'turnResult': {
				const wasAtEnd = viewingIndex === turns.length - 1;

				turns.push({
					turn: data.turn,
					movement: data.movementState,
					final: data.state,
					orders: data.orders ?? [],
				});

				currentState = fromJSON(data.state);
				parsedCache.clear();                          // ← остаётся

				if (wasAtEnd) { viewingIndex = turns.length - 1; viewingPhase = 'final'; }

				accumulatedOrders = [];
				// Invest-черновик персистентен: сохраняем, пересинхронизируем
				// owner-ссылки (currentState уже заменён выше).
				// keep — НЕ персистентен, сбрасываем в 0.
				keepAmount = 0;                               // ← добавлено
				keepAmountEl.value = '0';                     // ← добавлено
				pendingOrders = pendingOrders.filter(o => o.type === 1);
				syncInvestOrder();
				myReady = false;
				modeSelection.tiles = [];
				closeAllOrderModals();
				mapView.clearSelection();
				mapView.clearHighlight();

				renderAll();
				break;
			}

            case 'historyInfo':
                break;

            case 'renames':
                tileNames = new Map(data.renames);
                renderLabels();
                break;
			case 'countryColors':
				countryColors = new Map(data.colors);
				renderAll();
				break;
			
			case 'endVoteState':
				endYou = data.you;
                endPending = data.pending;
                renderEndGamePanel();
                break;
			case 'gameEnded':
				endPending = true;
				finishGame(rowsFromEntries(data.standings), data.turn);
				break;
            default: {
                const _exhaustive: never = data;
                console.warn('Неизвестное SSE-событие:', _exhaustive);
            }
        }
    };
    eventSource.onerror = () => {
        console.warn('SSE: соединение потеряно, переподключение...');
    };
    window.addEventListener('beforeunload', () => {
        if (eventSource) eventSource.close();
    });
}





void bootstrap();