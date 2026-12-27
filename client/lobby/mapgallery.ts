// client/lobby/mapgallery.ts
// Галерея карт, лежащих на сервере в data/maps. Весь DOM строится здесь —
// lobby.html менять не нужно. Права на выбор карты те же, что у «Загрузить карту».
import { t, onLangChange, localizeServerMessage } from '../../shared/i18n/i18n';
import type { MapListEntry, MapListResponse } from '../../shared/protocol';

type SortKey = 'name' | 'tiles' | 'size';

let openBtn: HTMLButtonElement;
let root: HTMLDivElement;
let gridEl: HTMLDivElement;
let stateEl: HTMLDivElement;
let searchEl: HTMLInputElement;
let sortEl: HTMLSelectElement;
let countEl: HTMLSpanElement;
let footNameEl: HTMLSpanElement;
let applyBtn: HTMLButtonElement;
let titleEl: HTMLHeadingElement;
let closeBtn: HTMLButtonElement;
let refreshBtn: HTMLButtonElement;
let cancelBtn: HTMLButtonElement;

let code = '';
let report: (text: string) => void = () => {};
let items: MapListEntry[] = [];
let visible: MapListEntry[] = [];
let selected: string | null = null;
let query = '';
let sort: SortKey = 'name';
let loading = false;
let failed = false;
let applying = false;
let built = false;
let isOpen = false;
let lastFocus: HTMLElement | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K, cls?: string, text?: string,
): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text != null) e.textContent = text;
	return e;
}

function fmtBytes(n: number): string {
	if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} ${t('unit.mb')}`;
	return `${Math.max(1, Math.round(n / 1024))} ${t('unit.kb')}`;
}

// ==================== DOM ====================
function build(): void {
	if (built) return;
	built = true;

	openBtn = el('button', 'mg-open');
	openBtn.type = 'button';
	openBtn.id = 'server-maps-btn';
	const ico = el('span', 'mg-open-ico');
	ico.innerHTML =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
		'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
		'<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>';
	openBtn.append(ico, el('span', 'mg-open-label'));
	openBtn.addEventListener('click', () => open());

	root = el('div', 'mg-root');
	root.id = 'map-gallery';
	root.hidden = true;
	root.setAttribute('role', 'dialog');
	root.setAttribute('aria-modal', 'true');
	root.setAttribute('aria-labelledby', 'mg-title');

	const scrim = el('div', 'mg-scrim');
	scrim.addEventListener('click', close);
	root.appendChild(scrim);

	const panel = el('div', 'mg-panel');

	const head = el('header', 'mg-head');
	titleEl = el('h2', 'mg-title');
	titleEl.id = 'mg-title';
	countEl = el('span', 'mg-count');
	refreshBtn = el('button', 'mg-icon-btn');
	refreshBtn.type = 'button';
	refreshBtn.innerHTML =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
		'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
		'<path d="M20 11a8 8 0 10-2.3 6.3"/><path d="M20 5v6h-6"/></svg>';
	refreshBtn.addEventListener('click', () => { void load(true); });
	closeBtn = el('button', 'mg-icon-btn mg-close');
	closeBtn.type = 'button';
	closeBtn.textContent = '×';
	closeBtn.addEventListener('click', close);
	head.append(titleEl, countEl, refreshBtn, closeBtn);

	const toolbar = el('div', 'mg-toolbar');
	const searchWrap = el('div', 'mg-search');
	const sIco = el('span', 'mg-search-ico');
	sIco.innerHTML =
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
		'stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6"/>' +
		'<path d="M20 20l-4.2-4.2"/></svg>';
	searchEl = el('input', 'mg-search-input');
	searchEl.type = 'search';
	searchEl.autocomplete = 'off';
	searchEl.spellcheck = false;
	searchEl.addEventListener('input', () => { query = searchEl.value; applyFilters(); });
	searchWrap.append(sIco, searchEl);
	sortEl = el('select', 'mg-sort');
	for (const k of ['name', 'tiles', 'size'] as SortKey[]) {
		const o = el('option', undefined, '');
		o.value = k;
		sortEl.appendChild(o);
	}
	sortEl.addEventListener('change', () => { sort = sortEl.value as SortKey; applyFilters(); });
	toolbar.append(searchWrap, sortEl);

	const body = el('div', 'mg-body');
	gridEl = el('div', 'mg-grid');
	stateEl = el('div', 'mg-state');
	stateEl.hidden = true;
	body.append(gridEl, stateEl);

	const foot = el('footer', 'mg-foot');
	footNameEl = el('span', 'mg-foot-name');
	cancelBtn = el('button', 'mg-btn mg-btn-ghost');
	cancelBtn.type = 'button';
	cancelBtn.addEventListener('click', close);
	applyBtn = el('button', 'mg-btn mg-btn-apply');
	applyBtn.type = 'button';
	applyBtn.addEventListener('click', () => { void apply(); });
	foot.append(footNameEl, cancelBtn, applyBtn);

	panel.append(head, toolbar, body, foot);
	root.appendChild(panel);
	document.body.appendChild(root);

	root.addEventListener('keydown', (e: KeyboardEvent) => {
		if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
		if (e.key === 'Enter' && selected && document.activeElement !== cancelBtn
			&& document.activeElement !== closeBtn && document.activeElement !== refreshBtn) {
			e.preventDefault(); void apply(); return;
		}
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			const cards = [...gridEl.querySelectorAll<HTMLButtonElement>('.mg-card')];
			if (cards.length === 0) return;
			const i = cards.indexOf(document.activeElement as HTMLButtonElement);
			if (i < 0) return;
			e.preventDefault();
			const next = e.key === 'ArrowRight' ? i + 1 : i - 1;
			cards[Math.max(0, Math.min(cards.length - 1, next))]!.focus();
		}
	});

	onLangChange(() => { localize(); if (isOpen) { applyFilters(); renderFooter(); } });
	localize();
}

function localize(): void {
	openBtn.querySelector<HTMLElement>('.mg-open-label')!.textContent = t('lobby.serverMaps');
	openBtn.title = t('lobby.serverMaps');
	titleEl.textContent = t('lobby.galleryTitle');
	searchEl.placeholder = t('lobby.gallerySearch');
	sortEl.setAttribute('aria-label', t('lobby.gallerySort'));
	const labels: Record<SortKey, string> = {
		name: t('lobby.gallerySortName'),
		tiles: t('lobby.gallerySortTiles'),
		size: t('lobby.gallerySortSize'),
	};
	for (const o of [...sortEl.options]) o.textContent = labels[o.value as SortKey];
	refreshBtn.title = t('lobby.galleryRefresh');
	refreshBtn.setAttribute('aria-label', t('lobby.galleryRefresh'));
	closeBtn.title = t('lobby.galleryClose');
	closeBtn.setAttribute('aria-label', t('lobby.galleryClose'));
	cancelBtn.textContent = t('lobby.galleryClose');
}

// ==================== Данные ====================
async function load(force: boolean): Promise<void> {
	if (loading) return;
	if (items.length > 0 && !force) { applyFilters(); return; }
	loading = true; failed = false;
	renderState();
	try {
		const r = await fetch('/maps', { cache: 'no-store' });
		if (!r.ok) {
			let msg = t('err.http', { status: r.status });
			try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
			throw new Error(msg);
		}
		const j = await r.json() as MapListResponse;
		items = Array.isArray(j.maps) ? j.maps : [];
		if (selected && !items.some(m => m.name === selected)) selected = null;
	} catch (err) {
		failed = true;
		items = [];
		stateEl.dataset.error = err instanceof Error ? err.message : String(err);
	} finally {
		loading = false;
		applyFilters();
		renderFooter();
	}
}

function applyFilters(): void {
	const q = query.trim().toLowerCase();
	visible = items.filter(m => q === '' || m.name.toLowerCase().includes(q));
	visible.sort((a, b) => {
		if (sort === 'tiles') return (b.tiles ?? -1) - (a.tiles ?? -1) || a.name.localeCompare(b.name);
		if (sort === 'size') return b.bytes - a.bytes || a.name.localeCompare(b.name);
		return a.name.localeCompare(b.name);
	});
	countEl.textContent = t('lobby.galleryCount', { n: visible.length });
	renderState();
	renderGrid();
}

function renderState(): void {
	if (loading) {
		stateEl.hidden = false; gridEl.hidden = true;
		stateEl.replaceChildren(spinner(), el('p', 'mg-state-text', t('lobby.galleryLoading')));
		return;
	}
	if (failed) {
		stateEl.hidden = false; gridEl.hidden = true;
		const box = el('div', 'mg-state-box');
		box.append(el('div', 'mg-state-glyph', '!'));
		box.append(el('p', 'mg-state-text', t('lobby.galleryError')));
		if (stateEl.dataset.error) box.append(el('p', 'mg-state-sub', stateEl.dataset.error));
		const retry = el('button', 'mg-btn mg-btn-ghost', t('lobby.galleryRetry'));
		retry.type = 'button';
		retry.addEventListener('click', () => { void load(true); });
		box.append(retry);
		stateEl.replaceChildren(box);
		return;
	}
	if (visible.length === 0) {
		stateEl.hidden = false; gridEl.hidden = true;
		const box = el('div', 'mg-state-box');
		box.append(el('div', 'mg-state-glyph', '◍'));
		if (items.length === 0) {
			box.append(el('p', 'mg-state-text', t('lobby.galleryEmpty')));
			box.append(el('p', 'mg-state-sub', t('lobby.galleryEmptyHint')));
		} else {
			box.append(el('p', 'mg-state-text', t('lobby.galleryNoMatch')));
		}
		stateEl.replaceChildren(box);
		return;
	}
	stateEl.hidden = true;
	gridEl.hidden = false;
}

function spinner(): HTMLElement {
	const s = el('div', 'mg-spinner');
	s.innerHTML = '<span></span><span></span><span></span>';
	return s;
}

function renderGrid(): void {
	const frag = document.createDocumentFragment();
	visible.forEach((m, i) => {
		const card = el('button', 'mg-card');
		card.type = 'button';
		card.dataset.name = m.name;
		card.style.setProperty('--i', String(i));
		if (m.name === selected) card.classList.add('is-selected');
		card.setAttribute('aria-pressed', String(m.name === selected));

		const thumb = el('span', 'mg-thumb');
		const img = el('img');
		img.loading = 'lazy';
		img.decoding = 'async';
		img.alt = t('lobby.galleryPreviewAlt', { name: m.name });
		img.src = `/maps/preview?name=${encodeURIComponent(m.name)}`;
		img.addEventListener('error', () => {
			img.remove();
			thumb.classList.add('is-missing');
			thumb.append(el('span', 'mg-thumb-fallback', t('lobby.galleryNoPreview')));
		});
		thumb.append(img);
		const mark = el('span', 'mg-mark', '✓');
		thumb.append(mark);

		const name = el('span', 'mg-name', m.name);
		const meta = el('span', 'mg-meta');
		if (m.tiles != null) meta.append(el('i', 'mg-chip', t('lobby.galleryTiles', { n: m.tiles })));
		if (m.world != null) meta.append(el('i', 'mg-chip mg-chip-eco', t('lobby.galleryWorld', { n: m.world })));
		meta.append(el('i', 'mg-chip mg-chip-dim', fmtBytes(m.bytes)));

		card.append(thumb, name, meta);
		card.addEventListener('click', () => select(m.name));
		card.addEventListener('dblclick', () => { select(m.name); void apply(); });
		frag.appendChild(card);
	});
	gridEl.replaceChildren(frag);
}

function select(name: string): void {
	selected = name;
	for (const c of gridEl.querySelectorAll<HTMLButtonElement>('.mg-card')) {
		const on = c.dataset.name === name;
		c.classList.toggle('is-selected', on);
		c.setAttribute('aria-pressed', String(on));
	}
	renderFooter();
}

function renderFooter(): void {
	footNameEl.textContent = selected
		? t('lobby.gallerySelected', { name: selected })
		: t('lobby.galleryNothingSelected');
	footNameEl.classList.toggle('is-empty', !selected);
	applyBtn.textContent = applying ? t('lobby.galleryApplying') : t('lobby.galleryApply');
	applyBtn.disabled = !selected || applying;
}

async function apply(): Promise<void> {
	if (!selected || applying || !code) return;
	applying = true;
	renderFooter();
	report(t('lobby.galleryApplying'));
	const name = selected;
	try {
		const r = await fetch(`/lobby/${encodeURIComponent(code)}/map-pick`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name }),
		});
		if (!r.ok) {
			let msg = t('err.http', { status: r.status });
			try { const j = await r.json() as { error?: string }; if (j.error) msg = localizeServerMessage(j.error); } catch { /* */ }
			report(msg);
			return;
		}
		report(t('lobby.galleryApplied', { name }));
		close();
	} catch (err) {
		report(t('err.network', { msg: err instanceof Error ? err.message : String(err) }));
	} finally {
		applying = false;
		renderFooter();
	}
}

// ==================== Открытие / закрытие ====================
function open(): void {
	build();
	if (isOpen) return;
	isOpen = true;
	lastFocus = document.activeElement as HTMLElement | null;
	root.hidden = false;
	requestAnimationFrame(() => root.classList.add('is-open'));
	renderFooter();
	void load(false);
	setTimeout(() => searchEl.focus({ preventScroll: true }), 40);
}

function close(): void {
	if (!isOpen) return;
	isOpen = false;
	root.classList.remove('is-open');
	root.hidden = true;
	if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
	else openBtn.focus({ preventScroll: true });
}

// ==================== Публичный API ====================
export function initMapGallery(opts: {
	code: string;
	anchor: HTMLElement;
	onStatus: (text: string) => void;
}): void {
	code = opts.code;
	report = opts.onStatus;
	build();
	opts.anchor.after(openBtn);
}