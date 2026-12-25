// client/game/tooltips.ts
// Всплывающие подсказки приказов. Карточка одна на весь документ,
// живёт в <body> (сайдбар скроллится и обрезал бы её), позиционируется
// fixed рядом с кнопкой. Наведение резолвится через elementFromPoint,
// поэтому подсказка работает и на disabled-кнопках (история / «Готов»).
import { t, onLangChange } from '../../shared/i18n/i18n';


type TipKey =
    | 'buy' | 'invest' | 'gift' | 'retreat'
    | 'move' | 'supportAttack' | 'supportDefense'
    | 'rename' | 'reset';

interface Tip {
    title: string;
    hotkey?: string;
    accent: string;
    icon: string[];
    lead: string;
    bullets: string[];
    note?: string;
}

const SHIELD = 'M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3z';

function buildTips(): Record<TipKey, Tip> {
  return {
    buy: {
      title: t('tip.buy.title'), hotkey: 'B', accent: '#fbbf24',
      icon: [SHIELD, 'M12 9.5v5M9.5 12h5'],
      lead: t('tip.buy.lead'),
      bullets: [t('tip.buy.b1'), t('tip.buy.b2'), t('tip.buy.b3')],
    },
    invest: {
      title: t('tip.invest.title'), hotkey: 'E', accent: '#4ade80',
      icon: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
      lead: t('tip.invest.lead'),
      bullets: [t('tip.invest.b1'), t('tip.invest.b2')],
      note: t('tip.invest.note'),
    },
    gift: {
      title: t('tip.gift.title'), hotkey: 'G', accent: '#c084fc',
      icon: [
        'M20 12v10H4V12', 'M2 7h20v5H2z', 'M12 22V7',
        'M12 7H7.5a2.5 2.5 0 010-5C11 2 12 7 12 7z',
        'M12 7h4.5a2.5 2.5 0 000-5C13 2 12 7 12 7z',
      ],
      lead: t('tip.gift.lead'),
      bullets: [t('tip.gift.b1')],
    },
    retreat: {
      title: t('tip.retreat.title'), hotkey: 'R', accent: '#fb923c',
      icon: ['M9 14l-5-5 5-5', 'M4 9h9a7 7 0 017 7v4'],
      lead: t('tip.retreat.lead'),
      bullets: [t('tip.retreat.b1'), t('tip.retreat.b2'), t('tip.retreat.b3')],
    },
    move: {
      title: t('tip.move.title'), hotkey: 'A', accent: '#22c55e',
      icon: ['M4 12h14', 'M13 6l6 6-6 6'],
      lead: t('tip.move.lead'),
      bullets: [t('tip.move.b1'), t('tip.move.b2')],
    },
    supportAttack: {
      title: t('tip.sa.title'), hotkey: 'S', accent: '#ef4444',
      icon: ['M5 6l6 6-6 6', 'M12 6l6 6-6 6'],
      lead: t('tip.sa.lead'),
      bullets: [t('tip.sa.b1')],
      note: t('tip.sa.note'),
    },
    supportDefense: {
      title: t('tip.sd.title'), hotkey: 'D', accent: '#38bdf8',
      icon: [SHIELD, 'M9 12l2.2 2.2L15.5 10'],
      lead: t('tip.sd.lead'),
      bullets: [t('tip.sd.b1')],
      note: t('tip.sd.note'),
    },
    rename: {
      title: t('tip.rename.title'), hotkey: 'N', accent: '#94a3b8',
      icon: ['M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L3 13V3h10l7.6 7.6a2 2 0 010 2.8z', 'M7.5 7.5h.01'],
      lead: t('tip.rename.lead'),
      bullets: [t('tip.rename.b1'), t('tip.rename.b2')],
    },
    reset: {
      title: t('tip.reset.title'), accent: '#f43f5e',
      icon: ['M2 5v6h6', 'M4.2 15a9 9 0 102.1-9.4L2 11'],
      lead: t('tip.reset.lead'),
      bullets: [t('tip.reset.b1'), t('tip.reset.b2')],
    },
  };
}
let TIPS = buildTips();
onLangChange(() => {
  TIPS = buildTips();
  if (currentKey) renderTip(currentKey);
});

const MODE_TO_TIP: Record<string, TipKey> = {
    move: 'move',
    supportAttack: 'supportAttack',
    supportDefense: 'supportDefense',
    invest: 'invest',
    gift: 'gift',
    retreat: 'retreat',
    rename: 'rename',
};

/** Тип приказа из списка `#orders-list` → ключ подсказки. */
export function tipKeyForOrderType(type: number): TipKey | null {
    switch (type) {
        case 1: return 'invest';
        case 3: return 'gift';
        case 4: return 'buy';
        case 5: return 'retreat';
        case 6: return 'move';
        case 7: return 'supportAttack';
        case 8: return 'supportDefense';
        default: return null;
    }
}

const SHOW_DELAY = 320;
const HIDE_DELAY = 70;
const GAP = 14;
const PAD = 10;

let tipEl: HTMLDivElement | null = null;
let iconEl: HTMLSpanElement | null = null;
let titleEl: HTMLSpanElement | null = null;
let keyEl: HTMLElement | null = null;
let leadEl: HTMLParagraphElement | null = null;
let listEl: HTMLUListElement | null = null;
let noteEl: HTMLDivElement | null = null;

let anchorEl: HTMLElement | null = null;
let currentKey: TipKey | null = null;
let showTimer = 0;
let hideTimer = 0;
let placeRaf = 0;
let initialized = false;

function esc(s: string): string {
    return s.replace(/[&<>"]/g, c => (
        c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'
    ));
}

/** Мини-разметка подсказок: **bold**, *italic*, `code`. */
function rich(s: string): string {
    return esc(s)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function buildTip(): void {
    const el = document.createElement('div');
    el.id = 'order-tooltip';
    el.setAttribute('role', 'tooltip');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML =
        '<span class="tip-rail"></span>' +
        '<div class="tip-head">' +
            '<span class="tip-icon"></span>' +
            '<span class="tip-title"></span>' +
            '<kbd class="tip-key" hidden></kbd>' +
        '</div>' +
        '<p class="tip-lead"></p>' +
        '<ul class="tip-list"></ul>' +
        '<div class="tip-note" hidden></div>';
    document.body.appendChild(el);

    tipEl   = el;
    iconEl  = el.querySelector<HTMLSpanElement>('.tip-icon');
    titleEl = el.querySelector<HTMLSpanElement>('.tip-title');
    keyEl   = el.querySelector<HTMLElement>('.tip-key');
    leadEl  = el.querySelector<HTMLParagraphElement>('.tip-lead');
    listEl  = el.querySelector<HTMLUListElement>('.tip-list');
    noteEl  = el.querySelector<HTMLDivElement>('.tip-note');
}

function renderTip(key: TipKey): void {
    const t = TIPS[key];
    if (!tipEl || !iconEl || !titleEl || !keyEl || !leadEl || !listEl || !noteEl) return;

    tipEl.style.setProperty('--tip-accent', t.accent);
    iconEl.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        t.icon.map(d => `<path d="${d}"/>`).join('') +
        '</svg>';
    titleEl.textContent = t.title;

    keyEl.hidden = !t.hotkey;
    keyEl.textContent = t.hotkey ?? '';

    leadEl.innerHTML = rich(t.lead);

    const frag = document.createDocumentFragment();
    for (const b of t.bullets) {
        const li = document.createElement('li');
        li.innerHTML = rich(b);
        frag.appendChild(li);
    }
    listEl.replaceChildren(frag);

    noteEl.hidden = !t.note;
    noteEl.innerHTML = t.note ? rich(t.note) : '';
}

function place(): void {
    if (!tipEl || !anchorEl || !anchorEl.isConnected) return;
    const r = anchorEl.getBoundingClientRect();
    const tw = tipEl.offsetWidth;
    const th = tipEl.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let side: 'right' | 'left' | 'bottom' | 'top' = 'right';
    let x = r.right + GAP;
    let y = r.top + r.height / 2 - th / 2;

    if (x + tw + PAD > vw) {
        x = r.left - GAP - tw;
        side = 'left';
        if (x < PAD) {
            side = 'bottom';
            x = Math.min(Math.max(PAD, r.left), Math.max(PAD, vw - tw - PAD));
            y = r.bottom + GAP;
            if (y + th + PAD > vh) {
                side = 'top';
                y = r.top - GAP - th;
            }
        }
    }
    y = Math.min(Math.max(PAD, y), Math.max(PAD, vh - th - PAD));
    x = Math.min(Math.max(PAD, x), Math.max(PAD, vw - tw - PAD));

    const origin =
        side === 'right' ? 'left center' :
        side === 'left' ? 'right center' :
        side === 'bottom' ? 'top center' : 'bottom center';

    tipEl.dataset.side = side;
    tipEl.style.setProperty('--tip-x', `${Math.round(x)}px`);
    tipEl.style.setProperty('--tip-y', `${Math.round(y)}px`);
    tipEl.style.setProperty('--tip-origin', origin);
}

function clearAnchor(): void {
    if (!anchorEl) return;
    anchorEl.classList.remove('tip-anchor');
    anchorEl.style.removeProperty('--tip-accent');
    anchorEl.removeAttribute('aria-describedby');
    anchorEl = null;
}

function show(anchor: HTMLElement, key: TipKey): void {
    if (!tipEl) return;
    if (currentKey !== key) { renderTip(key); currentKey = key; }
    if (anchorEl !== anchor) { clearAnchor(); anchorEl = anchor; }

    anchor.classList.add('tip-anchor');
    anchor.style.setProperty('--tip-accent', TIPS[key].accent);
    anchor.setAttribute('aria-describedby', 'order-tooltip');

    tipEl.setAttribute('aria-hidden', 'false');
    tipEl.classList.add('is-open');
    place();
}

function hide(): void {
    if (showTimer) { clearTimeout(showTimer); showTimer = 0; }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
    if (tipEl) {
        tipEl.classList.remove('is-open');
        tipEl.setAttribute('aria-hidden', 'true');
    }
    clearAnchor();
    currentKey = null;
}

function scheduleShow(anchor: HTMLElement, key: TipKey): void {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
    if (tipEl?.classList.contains('is-open')) { show(anchor, key); return; }
    if (showTimer) clearTimeout(showTimer);
    showTimer = window.setTimeout(() => { showTimer = 0; show(anchor, key); }, SHOW_DELAY);
}

function scheduleHide(): void {
    if (showTimer) { clearTimeout(showTimer); showTimer = 0; }
    if (!tipEl?.classList.contains('is-open')) return;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => { hideTimer = 0; hide(); }, HIDE_DELAY);
}

function resolveAnchor(x: number, y: number): { el: HTMLElement; key: TipKey } | null {
    const hit = document.elementFromPoint(x, y);
    if (!hit) return null;
    const host = hit.closest<HTMLElement>('[data-tip]');
    if (!host) return null;
    const key = host.dataset.tip as TipKey | undefined;
    if (!key || !(key in TIPS)) return null;
    return { el: host, key };
}

function requestPlace(): void {
    if (placeRaf) return;
    placeRaf = requestAnimationFrame(() => { placeRaf = 0; place(); });
}

export function initOrderTooltips(): void {
    if (initialized) return;
    const panel = document.getElementById('orders-panel');
    if (!panel) return;
    initialized = true;

    document.querySelectorAll<HTMLButtonElement>('#orders-buttons button[data-mode]')
        .forEach(btn => {
            const key = MODE_TO_TIP[btn.dataset.mode ?? ''];
            if (key) btn.dataset.tip = key;
        });
    const buy = document.getElementById('order-buy-btn');
    if (buy) buy.dataset.tip = 'buy';
    const reset = document.getElementById('orders-reset-btn');
    if (reset) reset.dataset.tip = 'reset';

    buildTip();

    panel.addEventListener('pointermove', (e: PointerEvent) => {
        if (e.pointerType === 'touch') { hide(); return; }
        const found = resolveAnchor(e.clientX, e.clientY);
        if (!found) { scheduleHide(); return; }
        if (anchorEl === found.el && tipEl?.classList.contains('is-open')) return;
        scheduleShow(found.el, found.key);
    });

    panel.addEventListener('pointerleave', () => scheduleHide());

    panel.addEventListener('focusin', (e: FocusEvent) => {
        const host = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tip]');
        const key = host?.dataset.tip as TipKey | undefined;
        if (host && key && key in TIPS) show(host, key);
    });
    panel.addEventListener('focusout', () => scheduleHide());

    document.addEventListener('pointerdown', () => hide(), true);
    document.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Escape') hide();
    }, true);

    window.addEventListener('scroll', () => {
        if (tipEl?.classList.contains('is-open')) requestPlace();
    }, true);
    window.addEventListener('resize', () => {
        if (tipEl?.classList.contains('is-open')) requestPlace();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) hide();
    });

    new MutationObserver(() => {
        if (anchorEl && !anchorEl.isConnected) hide();
    }).observe(panel, { childList: true, subtree: true });
}