// tools/genmap.ts — запуск: bun run tools/genmap.ts
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import JSZip from 'jszip';

// ---------- PNG без зависимостей ----------
const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
function crc32(buf: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, data.length);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}
function encodePNG(w: number, h: number, rgb: Uint8Array): Uint8Array {
	const stride = 1 + w * 3;
	const raw = new Uint8Array(h * stride);
	for (let y = 0; y < h; y++) {
		raw[y * stride] = 0;
		raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * stride + 1);
	}
	const ihdr = new Uint8Array(13);
	const dv = new DataView(ihdr.buffer);
	dv.setUint32(0, w); dv.setUint32(4, h);
	ihdr[8] = 8; ihdr[9] = 2;   // 8 бит, truecolor RGB
	const parts = [
		new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 9 }))),
		chunk('IEND', new Uint8Array(0)),
	];
	const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
	let o = 0;
	for (const p of parts) { out.set(p, o); o += p.length; }
	return out;
}

// ---------- Шрифт 5×7 ----------
const GLYPHS: Record<string, string[]> = {
	'0': ['01110','10001','10011','10101','11001','10001','01110'],
	'1': ['00100','01100','00100','00100','00100','00100','01110'],
	'2': ['01110','10001','00001','00010','00100','01000','11111'],
	'3': ['11111','00010','00100','00010','00001','10001','01110'],
	'4': ['00010','00110','01010','10010','11111','00010','00010'],
	'5': ['11111','10000','11110','00001','00001','10001','01110'],
	'6': ['00110','01000','10000','11110','10001','10001','01110'],
	'7': ['11111','00001','00010','00100','01000','01000','01000'],
	'8': ['01110','10001','10001','01110','10001','10001','01110'],
	'9': ['01110','10001','10001','01111','00001','00010','01100'],
};
function drawText(rgb: Uint8Array, W: number, H: number, text: string,
	cx: number, cy: number, scale: number, color: [number, number, number]): void {
	const gw = 6 * scale;
	let x0 = Math.round(cx - (text.length * gw - scale) / 2);
	const y0 = Math.round(cy - 3.5 * scale);
	for (const ch of text) {
		const g = GLYPHS[ch];
		if (g) {
			for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
				if (g[r]![c] !== '1') continue;
				for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
					const x = x0 + c * scale + dx, y = y0 + r * scale + dy;
					if (x < 0 || y < 0 || x >= W || y >= H) continue;
					const p = (y * W + x) * 3;
					rgb[p] = color[0]; rgb[p + 1] = color[1]; rgb[p + 2] = color[2];
				}
			}
		}
		x0 += gw;
	}
}


type RGB = [number, number, number];
const GOLD: RGB = [255, 205, 90];
const INK: RGB = [26, 20, 8];
const RIM_OFFSETS: Array<[number, number]> = (() => {
	const out: Array<[number, number]> = [];
	for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
		if (Math.max(Math.abs(dx), Math.abs(dy)) === 3) out.push([dx, dy]);
	}
	return out;
})();

function disk(rgb: Uint8Array, W: number, H: number,
	cx: number, cy: number, r: number, col: RGB): void {
	const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
	const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
	const r2 = r * r;
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
		const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
		if (dx * dx + dy * dy > r2) continue;
		const p = (y * W + x) * 3;
		rgb[p] = col[0]; rgb[p + 1] = col[1]; rgb[p + 2] = col[2];
	}
}

function fillPoly(rgb: Uint8Array, W: number, H: number,
	poly: Array<[number, number]>, col: RGB): void {
	let lo = Infinity, hi = -Infinity;
	for (const [, y] of poly) { if (y < lo) lo = y; if (y > hi) hi = y; }
	const y0 = Math.max(0, Math.floor(lo)), y1 = Math.min(H - 1, Math.ceil(hi));
	for (let y = y0; y <= y1; y++) {
		const yc = y + 0.5;
		const xs: number[] = [];
		for (let i = 0; i < poly.length; i++) {
			const [ax, ay] = poly[i]!;
			const [bx, by] = poly[(i + 1) % poly.length]!;
			if ((ay <= yc && yc < by) || (by <= yc && yc < ay)) {
				xs.push(ax + (yc - ay) / (by - ay) * (bx - ax));
			}
		}
		xs.sort((a, b) => a - b);
		for (let k = 0; k + 1 < xs.length; k += 2) {
			const xa = Math.max(0, Math.ceil(xs[k]! - 0.5));
			const xb = Math.min(W - 1, Math.floor(xs[k + 1]! - 0.5));
			for (let x = xa; x <= xb; x++) {
				const p = (y * W + x) * 3;
				rgb[p] = col[0]; rgb[p + 1] = col[1]; rgb[p + 2] = col[2];
			}
		}
	}
}

function strokePoly(rgb: Uint8Array, W: number, H: number,
	poly: Array<[number, number]>, r: number, col: RGB): void {
	for (let i = 0; i < poly.length; i++) {
		const [ax, ay] = poly[i]!;
		const [bx, by] = poly[(i + 1) % poly.length]!;
		const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
		for (let k = 0; k <= n; k++) {
			const t = k / n;
			disk(rgb, W, H, ax + (bx - ax) * t, ay + (by - ay) * t, r, col);
		}
	}
}

interface CapitalMark { ax: number; ay: number; bw: number; bh: number; }

const CROWN: Array<[number, number]> = [
	[0.00, 1.00], [1.00, 1.00], [1.00, 0.22],
	[0.76, 0.60], [0.50, 0.02], [0.24, 0.60], [0.00, 0.22],
];
const CROWN_TIPS: Array<[number, number]> = [[0.00, 0.22], [0.50, 0.02], [1.00, 0.22]];

function drawCrown(rgb: Uint8Array, W: number, H: number, m: CapitalMark): void {
	const poly: Array<[number, number]> = CROWN.map(([u, v]) =>
		[m.ax - m.bw / 2 + u * m.bw, m.ay - m.bh / 2 + v * m.bh]);
	const r = Math.max(1, m.bw * 0.045);
	strokePoly(rgb, W, H, poly, r * 1.9, INK);
	fillPoly(rgb, W, H, poly, GOLD);
	strokePoly(rgb, W, H, poly, r, INK);
	for (const [u, v] of CROWN_TIPS) {
		const cx = m.ax - m.bw / 2 + u * m.bw;
		const cy = m.ay - m.bh / 2 + v * m.bh;
		disk(rgb, W, H, cx, cy, r * 1.75, INK);
		disk(rgb, W, H, cx, cy, r * 1.05, GOLD);
	}
}

/**
 * Якорь метки: сдвигаем от seed к центру карты (столицы стоят у края,
 * вниз/наружу метка вылезла бы за картинку) и уменьшаем, пока весь
 * бокс не окажется внутри своей провинции.
 */
function placeCapitalMark(
	pts: Pt[], label: Int32Array, W: number, H: number, tileId: number,
): CapitalMark | null {
	const p = pts[tileId]!;
	const cx = W / 2, cy = H / 2;
	const dx = p.x - cx, dy = p.y - cy;
	const len = Math.hypot(dx, dy);
	const ux = len > 1e-6 ? dx / len : 0;
	const uy = len > 1e-6 ? dy / len : 0;
	const side = Math.min(W, H);
	const base = Math.max(18, Math.round(side * 0.046));
	const fits = (ax: number, ay: number, bw: number, bh: number): boolean => {
		const probes: Array<[number, number]> = [
			[ax, ay],
			[ax - bw / 2, ay - bh / 2], [ax + bw / 2, ay - bh / 2],
			[ax - bw / 2, ay + bh / 2], [ax + bw / 2, ay + bh / 2],
			[ax - bw / 2, ay], [ax + bw / 2, ay],
			[ax, ay - bh / 2], [ax, ay + bh / 2],
		];
		for (const [x, y] of probes) {
			const xi = Math.round(x), yi = Math.round(y);
			if (xi < 0 || yi < 0 || xi >= W || yi >= H) return false;
			if (label[yi * W + xi] !== tileId) return false;
		}
		return true;
	};
	for (const k of [1, 0.82, 0.66, 0.54, 0.44]) {
		const bw = base * k, bh = bw * 0.74;
		for (const sh of [0.045 * side, 0.075 * side, 0.02 * side, 0]) {
			const ax = Math.min(Math.max(p.x - ux * sh, bw / 2 + 1), W - bw / 2 - 1);
			const ay = Math.min(Math.max(p.y - uy * sh, bh / 2 + 1), H - bh / 2 - 1);
			if (fits(ax, ay, bw, bh)) return { ax, ay, bw, bh };
		}
	}
	return null;
}


// ---------- Спецификация ----------
export interface MapSpec {
	name: string;
	players: number;
	size?: number;
	rings: Array<{
		perPlayer: number;      // точек на одного игрока в этом кольце
		radius: number;         // доля полуширины картинки
		phase: number;          // угловой сдвиг в долях полного оборота
		economies: number[];    // длина ОБЯЗАНА быть = perPlayer
	}>;
	center?: number;
	jitter?: number;
	seed?: number;
	labelEconomies?: boolean; 
}

interface Pt { x: number; y: number; ring: number; slot: number; sector: number; }

function mulberry32(a: number): () => number {
	let s = a | 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function buildPoints(spec: MapSpec, W: number, H: number) {
	if (spec.rings.length === 0) throw new Error(`${spec.name}: пустой rings`);
	const rnd = mulberry32(spec.seed ?? 1);
	const P = spec.players;
	const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2;
	const j = spec.jitter ?? 0;
	const pts: Pt[] = [];
	const eco: number[] = [];
	const index = new Map<string, number>();
	const key = (r: number, s: number, k: number) => `${r}:${s}:${k}`;

	if (spec.center !== undefined) {
		index.set(key(-1, 0, 0), pts.length);
		pts.push({ x: cx, y: cy, ring: -1, slot: 0, sector: 0 });
		eco.push(spec.center);
	}
	spec.rings.forEach((ring, ri) => {
		if (ring.economies.length !== ring.perPlayer) {
			throw new Error(`${spec.name}: ring ${ri} economies.length=${ring.economies.length} != perPlayer=${ring.perPlayer}`);
		}
		for (const e of ring.economies) {
			if (!Number.isFinite(e) || e < 0) throw new Error(`${spec.name}: ring ${ri} плохая экономика ${e}`);
		}
		const count = ring.perPlayer * P;
		// Джиттер генерируем на ОДНУ орбиту и копируем — симметрия сохраняется.
		const base: Array<{ da: number; dr: number }> = [];
		for (let s = 0; s < ring.perPlayer; s++) {
			base.push({ da: (rnd() - 0.5) * j / count, dr: (rnd() - 0.5) * j });
		}
		for (let i = 0; i < count; i++) {
			const s = i % ring.perPlayer;
			const sector = Math.floor(i / ring.perPlayer);
			const a = 2 * Math.PI * (i / count + ring.phase + base[s]!.da);
			const r = R * ring.radius * (1 + base[s]!.dr);
			index.set(key(ri, s, sector), pts.length);
			pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), ring: ri, slot: s, sector });
			eco.push(ring.economies[s]!);
		}
	});
	return { pts, eco, index };
}

function rasterize(pts: Pt[], W: number, H: number) {
	const label = new Int32Array(W * H);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			let best = 0, bestD = Infinity;
			for (let i = 0; i < pts.length; i++) {
				const dx = x + 0.5 - pts[i]!.x, dy = y + 0.5 - pts[i]!.y;
				const d = dx * dx + dy * dy;
				if (d < bestD) { bestD = d; best = i; }
			}
			label[y * W + x] = best;
		}
	}
	const adj: Array<Set<number>> = pts.map(() => new Set<number>());
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
		const a = label[y * W + x]!;
		if (x + 1 < W) { const b = label[y * W + x + 1]!; if (a !== b) { adj[a]!.add(b); adj[b]!.add(a); } }
		if (y + 1 < H) { const b = label[(y + 1) * W + x]!; if (a !== b) { adj[a]!.add(b); adj[b]!.add(a); } }
	}
	return { label, adj };
}

/** Точный поворот на k·2π/P: (ring, slot, sector) → (ring, slot, sector+k). */
function symmetrize(
	adj: Array<Set<number>>, pts: Pt[], P: number, index: Map<string, number>,
): number[][] {
	const rot = (i: number, k: number): number => {
		const p = pts[i]!;
		if (p.ring < 0) return i;
		const j = index.get(`${p.ring}:${p.slot}:${(p.sector + k) % P}`);
		if (j === undefined) throw new Error('symmetrize: битая орбита');
		return j;
	};
	const out = adj.map(s => new Set(s));
	for (let a = 0; a < pts.length; a++) for (const b of adj[a]!) {
		if (b <= a) continue;
		for (let k = 0; k < P; k++) {
			const aa = rot(a, k), bb = rot(b, k);
			out[aa]!.add(bb); out[bb]!.add(aa);
		}
	}
	return out.map(s => [...s].sort((x, y) => x - y));
}

function bfsDist(adj: number[][], from: number): Array<number | null> {
	const d: Array<number | null> = new Array(adj.length).fill(null);
	d[from] = 0;
	const q = [from];
	while (q.length) {
		const u = q.shift()!;
		for (const v of adj[u]!) if (d[v] === null) { d[v] = d[u]! + 1; q.push(v); }
	}
	return d;
}

function getColors(n: number): number[] {
	const out: number[] = [];
	for (let i = 0; i < n; i++) {
		const r = 30 + ((i * 71) % 200);
		const g = 30 + ((i * 113 + 40) % 200);
		const b = 30 + ((i * 179 + 90) % 200);
		out.push((r << 16) | (g << 8) | b);
	}
	if (new Set(out).size !== n) throw new Error('коллизия цветов провинций');
	return out;
}

export async function generate(spec: MapSpec): Promise<void> {
	const S = spec.size ?? 640;
	const { pts, eco, index } = buildPoints(spec, S, S);
	const { label, adj } = rasterize(pts, S, S);
	const neighbours = symmetrize(adj, pts, spec.players, index);
	const colors = getColors(pts.length);

	// --- Отчёт честности ---
	const capRing = spec.rings.length - 1;
	const caps = pts.map((p, i) => ({ p, i })).filter(o => o.p.ring === capRing).map(o => o.i);
	const sigs = caps.map(c => {
		const d = bfsDist(neighbours, c);
		const near = neighbours[c]!.map(v => eco[v]!).sort((a, b) => a - b).join(',');
		// ВАЖНО: расстояния сортируем — порядок соседей у каждого игрока свой.
		const others = caps.filter(x => x !== c).map(x => d[x]!).sort((a, b) => a - b).join(',');
		return `deg=${neighbours[c]!.length} nbEco=[${near}] distToCaps=[${others}]`;
	});
	const k = Math.floor(pts.length / spec.players);
	const report = [
		`тайлов: ${pts.length}, мировая экономика: ${eco.reduce((a, b) => a + b, 0)}`,
		`окупаемость инвестиций при k=${k}: ${(2 * pts.length / k).toFixed(1)} ходов`,
		...caps.map((c, i) => `  столица #${c} (eco ${eco[c]}): ${sigs[i]}`),
		new Set(sigs).size === 1 ? '✓ позиции симметричны' : '✗ АСИММЕТРИЯ — правь rings/phase',
		bfsDist(neighbours, 0).every(d => d !== null) ? '✓ граф связен' : '✗ граф НЕ связен',
	];
	
	console.log(`\n=== ${spec.name} ===\n` + report.join('\n'));

	// --- voronoj.png: точные цвета, без AA ---
	const vor = new Uint8Array(S * S * 3);
	for (let i = 0; i < label.length; i++) {
		const c = colors[label[i]!]!;
		vor[i * 3] = (c >> 16) & 255; vor[i * 3 + 1] = (c >> 8) & 255; vor[i * 3 + 2] = c & 255;
	}

	// --- map.png: пастель + границы + метки столиц ---
	const pic = new Uint8Array(S * S * 3);
	const capSet = new Set(caps);
	for (let i = 0; i < label.length; i++) {
		const id = label[i]!;
		const e = eco[id]!;
		let r: number, g: number, b: number;
		if (capSet.has(id)) {
			r = 246; g = 232; b = 196;                 // тёплый пергамент
		} else if (e === 0) {
			r = 205; g = 205; b = 205;                 // пустошь
		} else {
			const sh = Math.max(150, 245 - Math.min(70, Math.log10(e + 1) * 18));
			r = sh; g = sh + 6; b = sh - 10;
		}
		pic[i * 3] = r; pic[i * 3 + 1] = g; pic[i * 3 + 2] = b;
	}

	const edgeMask = new Uint8Array(S * S);
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
		const a = label[y * S + x]!;
		const isEdge = (x + 1 < S && label[y * S + x + 1] !== a)
			|| (y + 1 < S && label[(y + 1) * S + x] !== a);
		if (!isEdge) continue;
		edgeMask[y * S + x] = 1;
		const p = (y * S + x) * 3;
		pic[p] = 20; pic[p + 1] = 20; pic[p + 2] = 20;
	}

	// Золотой кант в 3px внутрь от границы столичной провинции.
	for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
		const idx = y * S + x;
		const id = label[idx]!;
		if (!capSet.has(id) || edgeMask[idx]) continue;
		let near = false;
		for (const [dx, dy] of RIM_OFFSETS) {
			const nx = x + dx, ny = y + dy;
			if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
			if (label[ny * S + nx] !== id) { near = true; break; }
		}
		if (!near) continue;
		const p = idx * 3;
		pic[p] = 196; pic[p + 1] = 150; pic[p + 2] = 44;
	}

	let marks = 0;
	for (const c of caps) {
		const m = placeCapitalMark(pts, label, S, S, c);
		if (!m) continue;
		drawCrown(pic, S, S, m);
		marks++;
	}
	report.push(`меток столиц нарисовано: ${marks}/${caps.length}`);

	if (spec.labelEconomies) {
		pts.forEach((p, i) => {
			drawText(pic, S, S, String(Math.round(eco[i]!)), p.x, p.y, 3,
				eco[i] === 0 ? [110, 110, 110] : [20, 40, 90]);
		});
	}

	const info = {
		tilecount: pts.length,
		neighbours_len: neighbours.reduce((s, a) => s + a.length, 0),
		points: pts.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })),
		colors, neighbours, economies: eco,
	};
	const zip = new JSZip();
	zip.file('map.png', encodePNG(S, S, pic));
	zip.file('voronoj.png', encodePNG(S, S, vor));
	zip.file('info.json', JSON.stringify(info, null, 2));
	mkdirSync('data/maps', { recursive: true });
	writeFileSync(`data/maps/${spec.name}.spielmap`, await zip.generateAsync({ type: 'nodebuffer' }));
	console.log(`→ data/maps/${spec.name}.spielmap`);
}

// ======================= Пресеты =======================
const PRESETS: MapSpec[] = [
	{	// Твоя карта, воспроизведённая по шаблону (столица-столица = 3)
		name: 'ffa3-ring', players: 3, center: 1000,
		rings: [
			{ perPlayer: 1, radius: 0.30, phase: 0.00, economies: [100] },
			{ perPlayer: 2, radius: 0.62, phase: 0.08, economies: [600, 300] },
			{ perPlayer: 1, radius: 0.92, phase: 0.16, economies: [1000] },
		],
	},
	{	// Подступы к центру — пустошь: приз остаётся, держать его дороже
		name: 'ffa3-hollow', players: 3, center: 1500,
		rings: [
			{ perPlayer: 1, radius: 0.30, phase: 0.00, economies: [0] },
			{ perPlayer: 2, radius: 0.62, phase: 0.08, economies: [700, 250] },
			{ perPlayer: 1, radius: 0.92, phase: 0.16, economies: [900] },
		],
	},
	{	// Столица-столица = 4: 3P тайлов в предпоследнем кольце
		name: 'ffa3-deep', players: 3, center: 1500,
		rings: [
			{ perPlayer: 1, radius: 0.24, phase: 0.00, economies: [0] },
			{ perPlayer: 2, radius: 0.46, phase: 0.04, economies: [300, 150] },
			{ perPlayer: 3, radius: 0.72, phase: 0.09, economies: [600, 250, 0] },
			{ perPlayer: 1, radius: 0.95, phase: 0.1667, economies: [1000] },
		],
	},
	{	// Дуэль: два независимых коридора, столица-столица = 4
		name: 'duel-two-lanes', players: 2, center: 800,
		rings: [
			{ perPlayer: 2, radius: 0.34, phase: 0.00, economies: [0, 0] },
			{ perPlayer: 3, radius: 0.66, phase: 0.06, economies: [500, 200, 200] },
			{ perPlayer: 1, radius: 0.94, phase: 0.25, economies: [1000] },
		],
	},
	{	// Четверо: широкие пустоши => длинная манёвренная партия
		name: 'ffa4-waste', players: 4, center: 2000,
		rings: [
			{ perPlayer: 1, radius: 0.26, phase: 0.00, economies: [0] },
			{ perPlayer: 3, radius: 0.58, phase: 0.05, economies: [600, 0, 250] },
			{ perPlayer: 1, radius: 0.90, phase: 0.12, economies: [1000] },
		],
	},
	{	// Шестеро: короткая экономическая гонка
		name: 'ffa6-boom', players: 6, center: 1200,
		rings: [
			{ perPlayer: 1, radius: 0.32, phase: 0.00, economies: [150] },
			{ perPlayer: 2, radius: 0.66, phase: 0.07, economies: [450, 300] },
			{ perPlayer: 1, radius: 0.93, phase: 0.14, economies: [800] },
		],
	},
];

for (const p of PRESETS) await generate(p);