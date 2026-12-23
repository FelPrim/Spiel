// client/game/arrow.ts
// Стрелки приказов: геометрия — SVG с viewBox-камерой, подписи численности —
// DOM в текстовом слое. Ни то, ни другое не масштабируется CSS-трансформом,
// поэтому и линии, и цифры чёткие на любом зуме.
//
// Геометрия тела:
//   Order 6 (перемещение), 8 (поддержка обороны), 5 (отступление) — ПРЯМОЕ тело;
//   Order 7 (поддержка атаки) — КРИВАЯ через три точки:
//     from → target_from → target_to, с узлом на target_from.
//
// Hover: стрелка (и её подпись) всплывают на передний план, остальные
// приглушаются; после ухода курсора подъём держится ещё HOVER_LINGER мс.

const SVG_NS = 'http://www.w3.org/2000/svg';

const HEAD_MOVE = { len: 27, wid: 21 };
const HEAD_DEF = { len: 23, wid: 18 };
const HEAD_SUP = { len: 19, wid: 17, gap: 12 };
const HEAD_RET = { len: 16, wid: 13 };

const LANE = 7;
const LANE_STEP = 15;
const LABEL_OFFSET = 26;
const HOVER_LINGER = 420;

function r2(n: number): number { return Math.round(n * 100) / 100; }

// ==================== Hover-подъём HTML-подписей ====================

interface LayerHot { el: HTMLElement | null; timer: number; }
const layerHot = new WeakMap<HTMLElement, LayerHot>();

function layerState(layer: HTMLElement): LayerHot {
    let s = layerHot.get(layer);
    if (!s) { s = { el: null, timer: 0 }; layerHot.set(layer, s); }
    return s;
}

export function raiseWithin(layer: HTMLElement, el: HTMLElement): void {
    const s = layerState(layer);
    if (s.timer) { clearTimeout(s.timer); s.timer = 0; }
    if (s.el && s.el !== el) s.el.classList.remove('is-hot');
    s.el = el;
    el.classList.add('is-hot');
    layer.classList.add('has-hot');
}

export function resetHoverLayer(layer: HTMLElement): void {
    const s = layerState(layer);
    if (s.timer) { clearTimeout(s.timer); s.timer = 0; }
    if (s.el) s.el.classList.remove('is-hot');
    s.el = null;
    layer.classList.remove('has-hot');
}

export function scheduleLower(layer: HTMLElement, linger = HOVER_LINGER): void {
    const s = layerState(layer);
    if (s.timer) clearTimeout(s.timer);
    s.timer = window.setTimeout(() => {
        s.timer = 0;
        if (s.el) s.el.classList.remove('is-hot');
        s.el = null;
        layer.classList.remove('has-hot');
    }, linger);
}

/** Навешивает hover-подъём на DOM-бейдж внутри слоя `layer`. */
export function attachHoverRaise(el: HTMLElement, layer: HTMLElement, linger = HOVER_LINGER): void {
    el.addEventListener('pointerenter', () => raiseWithin(layer, el));
    el.addEventListener('pointerleave', () => scheduleLower(layer, linger));
}

// ==================== Состояние слоя стрелок ====================

interface ArrowLayerState {
    root: SVGGElement;
    front: SVGGElement;
    labels: HTMLDivElement | null;
    edge: Map<string, number>;
    hot: { g: SVGGElement; anchor: ChildNode | null } | null;
    timer: number;
}
const arrowLayers = new WeakMap<SVGSVGElement, ArrowLayerState>();

export function createArrowOverlay(mapDisplay: HTMLElement, W: number, H: number): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'map-arrow-overlay';
    svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.position = 'absolute';
    svg.style.top = '0';
    svg.style.left = '0';
    svg.style.pointerEvents = 'none';
    svg.style.overflow = 'visible';

    const host = mapDisplay.parentElement;
    const textLayer = host ? host.querySelector<HTMLElement>('#map-text-layer') : null;

    if (textLayer) {
        svg.dataset.camera = '1';
        svg.style.width = '100%';
        svg.style.height = '100%';
        textLayer.insertBefore(svg, textLayer.firstChild);
    } else {
        svg.setAttribute('width', String(W));
        svg.setAttribute('height', String(H));
        mapDisplay.appendChild(svg);
    }

    const root = document.createElementNS(SVG_NS, 'g');
    root.setAttribute('class', 'arrow-lines');
    const front = document.createElementNS(SVG_NS, 'g');
    front.setAttribute('class', 'arrow-front');
    svg.appendChild(root);
    svg.appendChild(front);

    arrowLayers.set(svg, { root, front, labels: null, edge: new Map(), hot: null, timer: 0 });
    return svg;
}

export function setArrowCamera(
    overlay: SVGSVGElement,
    scale: number, tx: number, ty: number,
    vw: number, vh: number,
): void {
    if (overlay.dataset.camera !== '1') return;
    if (vw <= 0 || vh <= 0) return;
    const s = Math.max(scale, 1e-6);
    overlay.setAttribute(
        'viewBox',
        `${r2(-tx / s)} ${r2(-ty / s)} ${r2(vw / s)} ${r2(vh / s)}`,
    );
}

export function clearArrows(overlay: SVGSVGElement): void {
    const st = arrowLayers.get(overlay);
    if (!st) { overlay.replaceChildren(); return; }
    if (st.timer) { clearTimeout(st.timer); st.timer = 0; }
    st.hot = null;
    st.root.replaceChildren();
    st.front.replaceChildren();
    st.edge.clear();
    overlay.classList.remove('has-hot');
    if (st.labels) {
        st.labels.replaceChildren();
        resetHoverLayer(st.labels);
    }
}

function ensureLabels(overlay: SVGSVGElement, st: ArrowLayerState): HTMLDivElement | null {
    if (st.labels && st.labels.isConnected) return st.labels;
    const viewport = overlay.closest('#viewport');
    const layer = viewport ? viewport.querySelector<HTMLElement>('#map-text-layer') : null;
    const parent = layer ?? overlay.parentElement;
    if (!(parent instanceof HTMLElement)) return null;
    const host = document.createElement('div');
    host.className = 'map-arrow-labels';
    parent.appendChild(host);
    st.labels = host;
    return host;
}

function restoreArrow(st: ArrowLayerState): void {
    if (!st.hot) return;
    const { g, anchor } = st.hot;
    g.classList.remove('is-hot');
    if (anchor && anchor.parentNode === st.root) st.root.insertBefore(g, anchor);
    else st.root.appendChild(g);
}

function raiseArrow(
    overlay: SVGSVGElement, st: ArrowLayerState,
    g: SVGGElement, label: HTMLElement | null,
): void {
    if (st.timer) { clearTimeout(st.timer); st.timer = 0; }
    if (st.hot && st.hot.g !== g) { restoreArrow(st); st.hot = null; }
    if (!st.hot) {
        st.hot = { g, anchor: g.nextSibling };
        st.front.appendChild(g);
    }
    g.classList.add('is-hot');
    overlay.classList.add('has-hot');
    if (label && st.labels) raiseWithin(st.labels, label);
}

function scheduleArrowLower(overlay: SVGSVGElement, st: ArrowLayerState): void {
    if (st.timer) clearTimeout(st.timer);
    st.timer = window.setTimeout(() => {
        st.timer = 0;
        restoreArrow(st);
        st.hot = null;
        overlay.classList.remove('has-hot');
        if (st.labels) resetHoverLayer(st.labels);
    }, HOVER_LINGER);
}

// ==================== Геометрия ====================

interface Leg {
    path: string;
    hit: string;
    tipX: number; tipY: number;
    ux: number; uy: number;
    labelX: number; labelY: number;
    node: { x: number; y: number } | null;
}

function cubicAt(
    x0: number, y0: number, x1: number, y1: number,
    x2: number, y2: number, x3: number, y3: number, t: number,
): { x: number; y: number } {
    const u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return { x: a * x0 + b * x1 + c * x2 + d * x3, y: a * y0 + b * y1 + c * y2 + d * y3 };
}

function cubicTan(
    x0: number, y0: number, x1: number, y1: number,
    x2: number, y2: number, x3: number, y3: number, t: number,
): { x: number; y: number } {
    const u = 1 - t;
    return {
        x: 3 * u * u * (x1 - x0) + 6 * u * t * (x2 - x1) + 3 * t * t * (x3 - x2),
        y: 3 * u * u * (y1 - y0) + 6 * u * t * (y2 - y1) + 3 * t * t * (y3 - y2),
    };
}

/** Прямое тело со сдвигом в свою полосу; остриё смотрит на центр цели. */
function buildStraightLeg(
    ax: number, ay: number, bx: number, by: number,
    lane: number, trimA: number, trimB: number, endInset: number,
): Leg | null {
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    const ux = dx / len, uy = dy / len;
    const nx = -uy, ny = ux;
    const ox = nx * lane, oy = ny * lane;

    const tA = Math.min(trimA, len * 0.30);
    const tB = Math.min(trimB, len * 0.30);
    const sx = ax + ux * tA + ox, sy = ay + uy * tA + oy;
    const tipX = bx - ux * tB + ox, tipY = by - uy * tB + oy;

    const room = Math.max(0, len - tA - tB);
    const inset = Math.min(endInset, Math.max(0, room - 2));
    const ex = tipX - ux * inset, ey = tipY - uy * inset;

    const side = lane >= 0 ? 1 : -1;
    const midX = (sx + ex) / 2, midY = (sy + ey) / 2;
    const path = `M ${r2(sx)} ${r2(sy)} L ${r2(ex)} ${r2(ey)}`;

    return {
        path,
        hit: `${path} L ${r2(tipX)} ${r2(tipY)}`,
        tipX, tipY, ux, uy,
        labelX: midX + nx * side * LABEL_OFFSET,
        labelY: midY + ny * side * LABEL_OFFSET,
        node: null,
    };
}

/**
 * Кривая через три точки: from → target_from → target_to.
 * Catmull-Rom по [S, B, E] с фантомами 2S−B и 2E−B: стартует в сторону B,
 * проходит точно через B и приходит в остриё строго вдоль B→C.
 * При from === target_from вырождается в прямую from → target_to.
 */
function buildSupportLeg(
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
    lane: number,
): Leg | null {
    const abLen = Math.hypot(bx - ax, by - ay);
    const same = abLen < 0.5;
    const lastDx = same ? cx - ax : cx - bx;
    const lastDy = same ? cy - ay : cy - by;
    const lastLen = Math.hypot(lastDx, lastDy);
    if (lastLen < 1e-6) return null;

    const ux = lastDx / lastLen, uy = lastDy / lastLen;
    const nx = -uy, ny = ux;
    const ox = nx * lane, oy = ny * lane;

    const tB = Math.min(26, lastLen * 0.30);
    const tipX = cx - ux * tB + ox, tipY = cy - uy * tB + oy;
    const inset = Math.min(HEAD_SUP.gap + 2, Math.max(0, lastLen - tB - 2));
    const ex = tipX - ux * inset, ey = tipY - uy * inset;

    if (same) {
        const acLen = Math.hypot(cx - ax, cy - ay);
        if (acLen < 1e-6) return null;
        const sx0 = (cx - ax) / acLen, sy0 = (cy - ay) / acLen;
        const tA = Math.min(20, acLen * 0.30);
        const sx = ax + sx0 * tA + ox, sy = ay + sy0 * tA + oy;
        const path = `M ${r2(sx)} ${r2(sy)} L ${r2(ex)} ${r2(ey)}`;
        return {
            path,
            hit: `${path} L ${r2(tipX)} ${r2(tipY)}`,
            tipX, tipY, ux: sx0, uy: sy0,
            labelX: (sx + ex) / 2 - sy0 * LABEL_OFFSET,
            labelY: (sy + ey) / 2 + sx0 * LABEL_OFFSET,
            node: null,
        };
    }

    const tA = Math.min(20, abLen * 0.30);
    const sx = ax + (bx - ax) / abLen * tA + ox;
    const sy = ay + (by - ay) / abLen * tA + oy;
    const mx = bx + ox, my = by + oy;

    const c1x = sx + (mx - sx) / 3, c1y = sy + (my - sy) / 3;
    const c2x = mx - (ex - sx) / 6, c2y = my - (ey - sy) / 6;
    const c3x = mx + (ex - sx) / 6, c3y = my + (ey - sy) / 6;
    const c4x = ex - (ex - mx) / 3, c4y = ey - (ey - my) / 3;

    const path =
        `M ${r2(sx)} ${r2(sy)} ` +
        `C ${r2(c1x)} ${r2(c1y)} ${r2(c2x)} ${r2(c2y)} ${r2(mx)} ${r2(my)} ` +
        `C ${r2(c3x)} ${r2(c3y)} ${r2(c4x)} ${r2(c4y)} ${r2(ex)} ${r2(ey)}`;

    const p = cubicAt(sx, sy, c1x, c1y, c2x, c2y, mx, my, 0.5);
    const t = cubicTan(sx, sy, c1x, c1y, c2x, c2y, mx, my, 0.5);
    const tl = Math.hypot(t.x, t.y) || 1;
    let lnx = -t.y / tl, lny = t.x / tl;
    if (lnx * (cx - p.x) + lny * (cy - p.y) > 0) { lnx = -lnx; lny = -lny; }

    return {
        path,
        hit: `${path} L ${r2(tipX)} ${r2(tipY)}`,
        tipX, tipY, ux, uy,
        labelX: p.x + lnx * LABEL_OFFSET,
        labelY: p.y + lny * LABEL_OFFSET,
        node: { x: mx, y: my },
    };
}

function group(st: ArrowLayerState, cls: string): SVGGElement {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', `arrow ${cls}`);
    st.root.appendChild(g);
    return g;
}

function addPath(g: SVGGElement, d: string, color: string, dash?: string): void {
    const casing = document.createElementNS(SVG_NS, 'path');
    casing.setAttribute('class', 'arrow-case');
    casing.setAttribute('d', d);
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('class', 'arrow-line');
    line.setAttribute('d', d);
    line.setAttribute('stroke', color);
    if (dash) {
        casing.setAttribute('stroke-dasharray', dash);
        line.setAttribute('stroke-dasharray', dash);
    }
    g.appendChild(casing);
    g.appendChild(line);
}

function addDart(g: SVGGElement, leg: Leg, color: string, len: number, wid: number): void {
    const { tipX: x, tipY: y, ux, uy } = leg;
    const nx = -uy, ny = ux;
    const bx = x - ux * len, by = y - uy * len;
    const p = document.createElementNS(SVG_NS, 'polygon');
    p.setAttribute('class', 'arrow-head');
    p.setAttribute('fill', color);
    p.setAttribute('points', [
        `${r2(x)},${r2(y)}`,
        `${r2(bx + nx * wid / 2)},${r2(by + ny * wid / 2)}`,
        `${r2(x - ux * len * 0.60)},${r2(y - uy * len * 0.60)}`,
        `${r2(bx - nx * wid / 2)},${r2(by - ny * wid / 2)}`,
    ].join(' '));
    g.appendChild(p);
}

function addChevronAt(
    g: SVGGElement, leg: Leg, color: string,
    back: number, len: number, wid: number,
): void {
    const { tipX, tipY, ux, uy } = leg;
    const nx = -uy, ny = ux;
    const x = tipX - ux * back, y = tipY - uy * back;
    const d = `M ${r2(x - ux * len + nx * wid / 2)} ${r2(y - uy * len + ny * wid / 2)} `
            + `L ${r2(x)} ${r2(y)} `
            + `L ${r2(x - ux * len - nx * wid / 2)} ${r2(y - uy * len - ny * wid / 2)}`;
    const casing = document.createElementNS(SVG_NS, 'path');
    casing.setAttribute('class', 'arrow-case');
    casing.setAttribute('d', d);
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('class', 'arrow-line');
    line.setAttribute('d', d);
    line.setAttribute('stroke', color);
    g.appendChild(casing);
    g.appendChild(line);
}

function addBar(g: SVGGElement, leg: Leg, color: string, back: number, half: number): void {
    const { tipX, tipY, ux, uy } = leg;
    const nx = -uy, ny = ux;
    const bx = tipX - ux * back, by = tipY - uy * back;
    const d = `M ${r2(bx + nx * half)} ${r2(by + ny * half)} L ${r2(bx - nx * half)} ${r2(by - ny * half)}`;
    const casing = document.createElementNS(SVG_NS, 'path');
    casing.setAttribute('class', 'arrow-case');
    casing.setAttribute('d', d);
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('class', 'arrow-line');
    line.setAttribute('d', d);
    line.setAttribute('stroke', color);
    g.appendChild(casing);
    g.appendChild(line);
}

/** Узел на target_from — «кому оказывается поддержка». */
function addNode(g: SVGGElement, leg: Leg, color: string): void {
    if (!leg.node) return;
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('class', 'arrow-node');
    c.setAttribute('cx', String(r2(leg.node.x)));
    c.setAttribute('cy', String(r2(leg.node.y)));
    c.setAttribute('r', '6');
    c.setAttribute('fill', color);
    g.appendChild(c);
}

function laneFor(
    st: ArrowLayerState,
    ax: number, ay: number, bx: number, by: number,
    sign: 1 | -1 = 1,
): number {
    const k1 = `${Math.round(ax)},${Math.round(ay)}`;
    const k2 = `${Math.round(bx)},${Math.round(by)}`;
    const key = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    const n = st.edge.get(key) ?? 0;
    st.edge.set(key, n + 1);
    return sign * (LANE + n * LANE_STEP);
}

/** Первая поддержка идёт точно через три точки; повторы разводятся полосами. */
function supportLaneFor(
    st: ArrowLayerState,
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
): number {
    const key = `${Math.round(ax)},${Math.round(ay)}|${Math.round(bx)},${Math.round(by)}|${Math.round(cx)},${Math.round(cy)}`;
    const n = st.edge.get(key) ?? 0;
    st.edge.set(key, n + 1);
    return n * LANE_STEP;
}

// ==================== Подписи численности ====================

function addCountLabel(
    overlay: SVGSVGElement, st: ArrowLayerState,
    x: number, y: number,
    inf: number, can: number,
    color: string,
    kind: 'move' | 'sup' | 'def',
): HTMLDivElement | null {
    if (inf <= 0 && can <= 0) return null;
    const host = ensureLabels(overlay, st);
    if (!host) return null;

    const el = document.createElement('div');
    el.className = `map-arrow-badge is-${kind}`;
    el.style.setProperty('--mx', String(r2(x)));
    el.style.setProperty('--my', String(r2(y)));
    el.style.setProperty('--own', color);

    const both = inf > 0 && can > 0;
    if (inf > 0) {
        const i = document.createElement('span');
        i.className = 'inf-icon';
        i.textContent = '●';
        const n = document.createElement('span');
        n.className = 'num';
        n.textContent = String(inf);
        el.append(i, n);
    }
    if (both) {
        const s = document.createElement('span');
        s.className = 'slash';
        s.textContent = '/';
        el.appendChild(s);
    }
    if (can > 0) {
        const c = document.createElement('span');
        c.className = 'can-icon';
        c.textContent = '▲';
        const n = document.createElement('span');
        n.className = 'num';
        n.textContent = String(can);
        el.append(c, n);
    }
    host.appendChild(el);
    return el;
}

/** Прозрачная толстая обводка для наведения + подписка на hover-подъём. */
function finalize(
    overlay: SVGSVGElement, st: ArrowLayerState,
    g: SVGGElement, leg: Leg, label: HTMLDivElement | null,
): void {
    const hit = document.createElementNS(SVG_NS, 'path');
    hit.setAttribute('class', 'arrow-hit');
    hit.setAttribute('d', leg.hit);
    g.appendChild(hit);
    hit.addEventListener('pointerenter', () => raiseArrow(overlay, st, g, label));
    hit.addEventListener('pointerleave', () => scheduleArrowLower(overlay, st));
    if (label) {
        label.addEventListener('pointerenter', () => raiseArrow(overlay, st, g, label));
        label.addEventListener('pointerleave', () => scheduleArrowLower(overlay, st));
    }
}

// ==================== Публичные стрелки ====================

/** Order 6 — перемещение: прямая сплошная линия + крупный дротик. */
export function drawArrow(
    overlay: SVGSVGElement,
    ax: number, ay: number, bx: number, by: number,
    inf: number, can: number, color: string,
): void {
    const st = arrowLayers.get(overlay);
    if (!st) return;
    const g = group(st, 'a-move');
    const leg = buildStraightLeg(
        ax, ay, bx, by, laneFor(st, ax, ay, bx, by),
        20, 24, HEAD_MOVE.len * 0.56,
    );
    if (!leg) { g.remove(); return; }
    addPath(g, leg.path, color);
    addDart(g, leg, color, HEAD_MOVE.len, HEAD_MOVE.wid);
    const label = addCountLabel(overlay, st, leg.labelX, leg.labelY, inf, can, color, 'move');
    finalize(overlay, st, g, leg, label);
}

/**
 * Order 7 — поддержка атаки: КРИВАЯ через from → target_from → target_to,
 * штрих-пунктир, узел на target_from и двойной шеврон у цели.
 */
export function drawSupportAttack(
    overlay: SVGSVGElement,
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
    inf: number, can: number, color: string,
): void {
    const st = arrowLayers.get(overlay);
    if (!st) return;
    const g = group(st, 'a-sup');
    const leg = buildSupportLeg(
        ax, ay, bx, by, cx, cy,
        supportLaneFor(st, ax, ay, bx, by, cx, cy),
    );
    if (!leg) { g.remove(); return; }
    addPath(g, leg.path, color, '15 6 3 6');
    addNode(g, leg, color);
    addChevronAt(g, leg, color, HEAD_SUP.gap, HEAD_SUP.len, HEAD_SUP.wid);
    addChevronAt(g, leg, color, 0, HEAD_SUP.len, HEAD_SUP.wid);
    const label = addCountLabel(overlay, st, leg.labelX, leg.labelY, inf, can, color, 'sup');
    finalize(overlay, st, g, leg, label);
}

/** Order 8 — поддержка обороны: прямая пунктирная линия + дротик + планка. */
export function drawSupportDefense(
    overlay: SVGSVGElement,
    ax: number, ay: number, bx: number, by: number,
    inf: number, can: number, color: string,
): void {
    const st = arrowLayers.get(overlay);
    if (!st) return;
    const g = group(st, 'a-def');
    const leg = buildStraightLeg(
        ax, ay, bx, by, laneFor(st, ax, ay, bx, by),
        20, 26, HEAD_DEF.len * 0.56,
    );
    if (!leg) { g.remove(); return; }
    addPath(g, leg.path, color, '11 7');
    addBar(g, leg, color, HEAD_DEF.len + 7, 11);
    addDart(g, leg, color, HEAD_DEF.len, HEAD_DEF.wid);
    const label = addCountLabel(overlay, st, leg.labelX, leg.labelY, inf, can, color, 'def');
    finalize(overlay, st, g, leg, label);
}

/** Order 5 — точка отступления: прямая редким пунктиром, шеврон, без цифр. */
export function drawRetreat(
    overlay: SVGSVGElement,
    ax: number, ay: number, bx: number, by: number,
    color: string,
): void {
    const st = arrowLayers.get(overlay);
    if (!st) return;
    const g = group(st, 'a-ret');
    const leg = buildStraightLeg(
        ax, ay, bx, by, laneFor(st, ax, ay, bx, by, -1),
        16, 20, 3,
    );
    if (!leg) { g.remove(); return; }
    addPath(g, leg.path, color, '2 8');
    addChevronAt(g, leg, color, 0, HEAD_RET.len, HEAD_RET.wid);
    finalize(overlay, st, g, leg, null);
}