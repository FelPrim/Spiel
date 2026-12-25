// client/game/endgame.ts
// «Договориться о завершении»: голос, таблица экономик по наведению,
// полноэкранный итог партии. Весь DOM строится здесь — game.html не меняется.
import { t, onLangChange } from '../../shared/i18n/i18n';

export interface StandingRow {
	countryIdx: number;
	username: string | null;
	economy: number;
	tiles: number;
	treasury: number;
	rank: number;
	color: string;
	label: string;
}

export interface EndGameView {
	visible: boolean;
	you: boolean;
	forced: boolean;
	pending: boolean;
	rows: StandingRow[];
	yourCountryIdx: number | null;
	gameOver: boolean;
}

let onVote: (next: boolean) => void = () => {};
let exitHref = '../index.html';

let onReviewTurns: () => void = () => {};
let resultsBtn: HTMLButtonElement | null = null;
let finalRows: StandingRow[] = [];
let finalTurn = 0;
let finalShown = false;


let panel: HTMLDivElement;
let btn: HTMLButtonElement;
let btnLabel: HTMLSpanElement;
let peekBtn: HTMLButtonElement;
let noteEl: HTMLDivElement;
let bannerEl: HTMLDivElement;
let card: HTMLDivElement;
let cardScroll: HTMLDivElement;
let finalEl: HTMLDivElement;
let finalScroll: HTMLDivElement;

let view: EndGameView = {
	visible: false, you: false, forced: false, pending: false,
	rows: [], yourCountryIdx: null, gameOver: false,
};
let pinned = false;
let hovering = false;
let hideTimer = 0;
let placeRaf = 0;
let built = false;

const MEDALS = ['🥇', '🥈', '🥉'];

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K, cls?: string, text?: string,
): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text != null) e.textContent = text;
	return e;
}

function fmtEco(n: number): string {
	if (n >= 1000) return String(Math.round(n));
	if (n >= 100) return n.toFixed(1).replace(/\.0$/, '');
	return n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function share(row: StandingRow, total: number): number {
	return total > 0 ? row.economy / total : 0;
}

function totalEco(rows: StandingRow[]): number {
	let s = 0;
	for (const r of rows) s += r.economy;
	return s;
}

// ==================== Построение DOM ====================
function build(): void {
	if (built) return;
	built = true;

	// ---- Панель в сайдбаре ----
	panel = el('div', 'endgame-panel');
	panel.id = 'endgame-panel';
	panel.hidden = true;

	const row = el('div', 'endgame-row');
	btn = el('button', 'endgame-btn');
	btn.type = 'button';
	btn.id = 'endgame-btn';
	btn.setAttribute('aria-pressed', 'false');
	const icon = el('span', 'endgame-icon');
	icon.innerHTML =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
		'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
		'<path d="M3 11l4-4 5 3 5-3 4 4"/>' +
		'<path d="M7 7v7a2 2 0 002 2h1l2 2 2-2h1a2 2 0 002-2V7"/>' +
		'<path d="M12 10v4"/></svg>';
	btnLabel = el('span', 'endgame-label');
	btn.append(icon, btnLabel);

	peekBtn = el('button', 'endgame-peek');
	peekBtn.type = 'button';
	peekBtn.id = 'endgame-peek';
	peekBtn.textContent = '📊';
	row.append(btn, peekBtn);

	noteEl = el('div', 'endgame-note');
	bannerEl = el('div', 'endgame-banner');
	bannerEl.hidden = true;
	panel.append(row, noteEl, bannerEl);

	const readyBar = document.getElementById('ready-bar');
	if (readyBar && readyBar.parentNode) {
		readyBar.parentNode.insertBefore(panel, readyBar.nextSibling);
	} else {
		document.getElementById('sidebar')?.appendChild(panel);
	}

	// ---- Карточка: цель игры + таблица ----
	card = el('div', 'endgame-card');
	card.id = 'endgame-card';
	card.setAttribute('role', 'dialog');
	card.setAttribute('aria-hidden', 'true');
	card.append(el('span', 'endgame-card-rail'));
	cardScroll = el('div', 'endgame-card-scroll');
	card.append(cardScroll);
	document.body.appendChild(card);

	// ---- Полноэкранный итог ----
	finalEl = el('div', 'endgame-final');
	finalEl.id = 'endgame-final';
	finalEl.hidden = true;
	finalEl.append(el('div', 'endgame-final-veil'));
	finalScroll = el('div', 'endgame-final-scroll');
	finalEl.append(finalScroll);
	document.body.appendChild(finalEl);


	// Кнопка возврата к итогам — живёт в панели навигации по ходам.
	const bar = document.getElementById('turn-view-bar');
	if (bar) {
		resultsBtn = el('button', 'endgame-results-btn');
		resultsBtn.type = 'button';
		resultsBtn.id = 'endgame-results-btn';
		resultsBtn.hidden = true;
		resultsBtn.addEventListener('click', () => openResults());
		bar.appendChild(resultsBtn);
	}

	// ---- События ----
	btn.addEventListener('click', () => {
		if (btn.disabled) return;
		onVote(!view.you);
	});
	peekBtn.addEventListener('click', (e) => {
		e.stopPropagation();
		pinned = !pinned;
		if (pinned) openCard(); else if (!hovering) closeCard();
	});

	const enter = () => { hovering = true; openCard(); };
	const leave = () => { hovering = false; scheduleClose(); };
	panel.addEventListener('pointerenter', (e: PointerEvent) => {
		if (e.pointerType === 'touch') return;
		enter();
	});
	panel.addEventListener('pointerleave', leave);
	panel.addEventListener('focusin', enter);
	panel.addEventListener('focusout', leave);
	card.addEventListener('pointerenter', () => { hovering = true; if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; } });
	card.addEventListener('pointerleave', leave);

	document.addEventListener('pointerdown', (e) => {
		if (!card.classList.contains('is-open')) return;
		const target = e.target as Node;
		if (card.contains(target) || panel.contains(target)) return;
		pinned = false; hovering = false; closeCard();
	}, true);
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape' && card.classList.contains('is-open')) {
			pinned = false; hovering = false; closeCard();
		}
	}, true);
	window.addEventListener('resize', () => { if (card.classList.contains('is-open')) requestPlace(); });
	window.addEventListener('scroll', () => { if (card.classList.contains('is-open')) requestPlace(); }, true);

	onLangChange(() => {
		render();
		if (card.classList.contains('is-open')) renderCard();
		if (finalShown) renderFinal();
	});
}

// ==================== Позиционирование карточки ====================
function place(): void {
	if (!card.classList.contains('is-open')) return;
	const r = panel.getBoundingClientRect();
	const cw = card.offsetWidth;
	const ch = card.offsetHeight;
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const GAP = 14, PAD = 10;
	let x = r.right + GAP;
	let origin = 'left center';
	if (x + cw + PAD > vw) {
		x = r.left - GAP - cw;
		origin = 'right center';
		if (x < PAD) {
			x = Math.min(Math.max(PAD, r.left), Math.max(PAD, vw - cw - PAD));
			origin = 'top center';
		}
	}
	let y = r.top + r.height / 2 - ch / 2;
	y = Math.min(Math.max(PAD, y), Math.max(PAD, vh - ch - PAD));
	x = Math.min(Math.max(PAD, x), Math.max(PAD, vw - cw - PAD));
	card.style.setProperty('--eg-x', `${Math.round(x)}px`);
	card.style.setProperty('--eg-y', `${Math.round(y)}px`);
	card.style.setProperty('--eg-origin', origin);
}

function requestPlace(): void {
	if (placeRaf) return;
	placeRaf = requestAnimationFrame(() => { placeRaf = 0; place(); });
}

function openCard(): void {
	if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
	renderCard();
	card.classList.add('is-open');
	card.setAttribute('aria-hidden', 'false');
	place();
}

function scheduleClose(): void {
	if (pinned) return;
	if (hideTimer) clearTimeout(hideTimer);
	hideTimer = window.setTimeout(() => { hideTimer = 0; if (!hovering && !pinned) closeCard(); }, 90);
}

function closeCard(): void {
	if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
	card.classList.remove('is-open');
	card.setAttribute('aria-hidden', 'true');
}

// ==================== Таблица ====================
function buildTable(rows: StandingRow[], compact: boolean): HTMLElement {
	const total = totalEco(rows);
	const wrap = el('div', 'eg-table' + (compact ? ' is-compact' : ''));

	const head = el('div', 'eg-tr eg-head');
	head.append(el('span', 'eg-c-rank', t('end.rank')));
	head.append(el('span', 'eg-c-country', t('end.tableTitle')));
	head.append(el('span', 'eg-c-eco', t('end.economy')));
	head.append(el('span', 'eg-c-tiles', t('end.provinces')));
	wrap.append(head);

	for (const r of rows) {
		const line = el('div', 'eg-tr');
		if (r.countryIdx === view.yourCountryIdx) line.classList.add('is-you');
		if (r.rank === 1) line.classList.add('is-leader');

		const rank = el('span', 'eg-c-rank');
		rank.textContent = r.rank <= 3 ? MEDALS[r.rank - 1]! : String(r.rank);
		line.append(rank);

		const country = el('span', 'eg-c-country');
		const sw = el('i', 'eg-swatch');
		sw.style.background = r.color;
		const nameWrap = el('span', 'eg-name');
		nameWrap.append(el('span', 'eg-name-main', r.username ?? r.label));
		if (r.username) nameWrap.append(el('span', 'eg-name-sub', r.label));
		if (r.countryIdx === view.yourCountryIdx) nameWrap.append(el('b', 'eg-you-tag', t('end.you')));
		country.append(sw, nameWrap);
		line.append(country);

		const eco = el('span', 'eg-c-eco');
		eco.append(el('b', 'eg-eco-num', fmtEco(r.economy)));
		const bar = el('span', 'eg-bar');
		const fill = el('i', 'eg-bar-fill');
		fill.style.width = `${Math.max(2, share(r, total) * 100).toFixed(1)}%`;
		fill.style.background = r.color;
		bar.append(fill);
		eco.append(bar);
		eco.append(el('span', 'eg-share', `${(share(r, total) * 100).toFixed(1)}%`));
		line.append(eco);

		line.append(el('span', 'eg-c-tiles', String(r.tiles)));
		wrap.append(line);
	}
	return wrap;
}

function renderCard(): void {
	const frag = document.createDocumentFragment();

	const goal = el('section', 'eg-block');
	goal.append(el('h4', 'eg-h', t('end.goalTitle')));
	goal.append(el('p', 'eg-p', t('end.goal')));
	frag.append(goal);

	const when = el('section', 'eg-block');
	when.append(el('h4', 'eg-h', t('end.whenTitle')));
	when.append(el('p', 'eg-p', t('end.when')));
	frag.append(when);

	if (view.rows.length > 0) {
		const tbl = el('section', 'eg-block');
		tbl.append(buildTable(view.rows, true));
		frag.append(tbl);
	}

	const foot = el('div', 'eg-foot');
	foot.textContent = t('end.secret');
	frag.append(foot);

	cardScroll.replaceChildren(frag);
}

// ==================== Полноэкранный итог ====================
export function showGameOver(rows: StandingRow[], turn: number): void {
	build();
	finalRows = rows;
	finalTurn = turn;
	renderFinal();
}

function openResults(): void {
	if (!view.gameOver || finalRows.length === 0) return;
	renderFinal();
}

export function hideGameOver(): void {
	if (!finalShown) return;
	finalShown = false;
	finalEl.classList.remove('is-open');
	finalEl.hidden = true;
	document.body.classList.remove('eg-locked');
	render();
}

export function gameOverScreenOpen(): boolean { return finalShown; }

function renderFinal(): void {
	const rows = finalRows;
	const total = totalEco(rows);
	closeCard();
	const frag = document.createDocumentFragment();

	const head = el('header', 'eg-final-head');
	head.append(el('div', 'eg-final-kicker', t('end.finalTitle')));
	head.append(el('h1', 'eg-final-title', rows[0] ? (rows[0].username ?? rows[0].label) : '—'));
	head.append(el('div', 'eg-final-sub', t('end.finalSub', { turn: finalTurn })));
	frag.append(head);

	const top = rows.slice(0, 3);
	if (top.length > 0) {
		const podium = el('div', 'eg-podium');
		const order = top.length >= 3 ? [top[1]!, top[0]!, top[2]!] : top;
		for (const r of order) {
			const step = el('div', `eg-step eg-place-${r.rank}`);
			const cap = el('div', 'eg-step-cap');
			cap.append(el('span', 'eg-step-medal', MEDALS[r.rank - 1] ?? String(r.rank)));
			const sw = el('i', 'eg-step-swatch');
			sw.style.background = r.color;
			cap.append(sw);
			step.append(cap);
			step.append(el('div', 'eg-step-name', r.username ?? r.label));
			step.append(el('div', 'eg-step-eco', fmtEco(r.economy)));
			step.append(el('div', 'eg-step-share', `${(share(r, total) * 100).toFixed(1)}%`));
			const col = el('div', 'eg-step-col');
			col.style.setProperty('--eg-h', `${Math.max(18, share(r, total) * 100).toFixed(1)}%`);
			col.style.setProperty('--eg-c', r.color);
			step.append(col);
			if (r.countryIdx === view.yourCountryIdx) step.classList.add('is-you');
			podium.append(step);
		}
		frag.append(podium);
	}

	if (rows.length > 0) {
		const tbl = el('section', 'eg-final-table');
		tbl.append(buildTable(rows, false));
		frag.append(tbl);
	}

	const actions = el('div', 'eg-final-actions');
	const review = el('button', 'eg-review', t('end.reviewTurns'));
	review.type = 'button';
	review.addEventListener('click', () => {
		hideGameOver();
		onReviewTurns();
	});
	const exit = el('a', 'eg-exit', t('end.exit'));
	exit.href = exitHref;
	actions.append(review, exit);
	frag.append(actions);

	finalScroll.replaceChildren(frag);
	finalEl.hidden = false;
	finalShown = true;
	requestAnimationFrame(() => finalEl.classList.add('is-open'));
	document.body.classList.add('eg-locked');
	render();
}

// ==================== Рендер панели ====================
function render(): void {
	if (!built) return;
	if (resultsBtn) {
		resultsBtn.hidden = !view.gameOver || finalShown;
		resultsBtn.textContent = t('end.backToResults');
	}
	panel.hidden = !view.visible || view.gameOver;
	if (panel.hidden) { closeCard(); return; }

	btn.classList.toggle('is-on', view.you);
	btn.classList.toggle('is-forced', view.forced);
	btn.disabled = view.forced || view.gameOver;
	btn.setAttribute('aria-pressed', String(view.you));
	btnLabel.textContent = view.you ? t('end.buttonOn') : t('end.button');

	noteEl.textContent = view.forced ? t('end.forced') : t('end.hint');
	bannerEl.hidden = !view.pending;
	bannerEl.textContent = t('end.pending');
	peekBtn.title = t('end.peek');
	peekBtn.setAttribute('aria-label', t('end.peek'));

	if (card.classList.contains('is-open')) { renderCard(); requestPlace(); }
}

// ==================== Публичный API ====================
export function initEndGame(opts: {
	onVote: (next: boolean) => void;
	onReviewTurns: () => void;
	exitHref?: string;
}): void {
	onVote = opts.onVote;
	onReviewTurns = opts.onReviewTurns;
	if (opts.exitHref) exitHref = opts.exitHref;
	build();
	render();
}
export function renderEndGame(next: EndGameView): void {
	view = next;
	build();
	render();
}

export function endGameIsOver(): boolean {
	return view.gameOver;
}