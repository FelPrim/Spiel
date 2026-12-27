// server/server.ts — Bun + HTTP/3 (TypeScript)
//
// Run:     bun server/server.ts
// Test:    bun test server/server.test.ts
// Compile: bun build server/server.ts --compile --outfile server/server

import { randomBytes } from "crypto";
import { file } from "bun";
import { readFileSync, existsSync, writeFileSync, renameSync, readdirSync, statSync } from "fs";
import JSZip from "jszip";
import { dirname, join, resolve } from "path";

import type {
  SseEvent,
  HistoryEntry,
  HistoryResponse,
  WhoamiResponse,
  StandingEntry, StandingsResponse,
  MapListEntry, MapListResponse
} from "../shared/protocol";
import type {
  SerializedGameState,
  SerializedOrder,
} from "../shared/game";

// ======================= Конфигурация =======================

const isCompiled = (import.meta.dir || "").includes("$bunfs");

function getAppDir(): string {
  if (isCompiled) return dirname(process.execPath);
  return resolve(import.meta.dir || process.cwd(), "..");
}

const SCRIPT_DIR = isCompiled
  ? dirname(process.execPath)
  : (import.meta.dir || process.cwd());

const APP_DIR = process.env.APP_ROOT
  ? resolve(process.env.APP_ROOT)
  : getAppDir();

const CLIENT_DIR = join(APP_DIR, "client");
const DATA_DIR = join(APP_DIR, "data");

const USERS_FILE = process.env.USERS_FILE
  ? resolve(process.env.USERS_FILE)
  : join(DATA_DIR, "users.json");

interface DefaultsConfig {
  PORT: number;
  HTTP_PORT: number;
  HOST: string;
  TLS_KEY: string;
  TLS_CERT: string;
}

const DEFAULTS: DefaultsConfig = isCompiled
  ? {
      PORT: 443,
      HTTP_PORT: 80,
      HOST: "0.0.0.0",
      TLS_KEY: "/etc/letsencrypt/live/spiel.crabdance.com/privkey.pem",
      TLS_CERT: "/etc/letsencrypt/live/spiel.crabdance.com/fullchain.pem",
    }
  : {
      PORT: 8443,
      HTTP_PORT: 8080,
      HOST: "localhost",
      TLS_KEY: join(SCRIPT_DIR, "localhost-key.pem"),
      TLS_CERT: join(SCRIPT_DIR, "localhost.pem"),
    };

const PORT = Number(process.env.PORT || DEFAULTS.PORT);
const HTTP_PORT = Number(process.env.HTTP_PORT || DEFAULTS.HTTP_PORT);
const HOST = process.env.HOST || DEFAULTS.HOST;

const TLS_KEY_PATH = process.env.TLS_KEY || DEFAULTS.TLS_KEY;
const TLS_CERT_PATH = process.env.TLS_CERT || DEFAULTS.TLS_CERT;

// ======================= Типы =======================

type SseController = ReadableStreamDefaultController<string>;

interface UserRecord {
  passwordHash: string;
}
type UsersMap = Record<string, UserRecord>;

interface SessionData {
  user: { username: string };
}

export interface Lobby {
  code: string;
  participants: Map<string, Set<SseController>>;
  reaper: Timer | null;
  mapBuffer: ArrayBuffer | null;
  mapVersion: number;

  host: string | null;
  started: boolean;
  history: SerializedGameState[];
  historyOrders: SerializedOrder[][];
  movementStates: (SerializedGameState | null)[];
  renames: Map<number, string>;
  countryColors: Map<number, number>;
  currentTurn: number;
  ordersByUser: Map<string, SerializedOrder[]>;
  ready: Set<string>;
  resolving: boolean;
  gameOver: boolean;

  countriesByUser: Map<string, number>;
  playersByCountryIdx: Map<number, string>;
  afk: Set<string>;
  	endVotes: Set<string>;
	endPending: boolean;
}

// Request body shapes. All fields are `unknown` because the wire format
// is JSON and we validate at the use site (the original JS did the same).
type AuthBody = { username?: unknown; password?: unknown };
type CreateLobbyBody = { code?: unknown };
type CountryBody = { tileId?: unknown };
type StartBody = { state?: unknown };
type StateBody = {
  state?: unknown;
  appliedOrders?: unknown;
  movementState?: unknown;
  gameOver?: unknown;
};
type OrdersBody = { orders?: unknown; ready?: unknown };
type AfkBody = { afk?: unknown };
type RenameBody = { tileId?: unknown; name?: unknown };

// ======================= Пользователи =======================

function loadUsers(): UsersMap {
	if (!existsSync(USERS_FILE)) return Object.create(null) as UsersMap;
	let data: string;
	try {
		data = readFileSync(USERS_FILE, "utf8");
	} catch {
		return Object.create(null) as UsersMap;
	}
	try {
		// Null-прототип: "__proto__" и "constructor" становятся обычными ключами.
		return Object.assign(Object.create(null) as UsersMap, JSON.parse(data));
	} catch (err) {
		// НЕ возвращаем {} молча — иначе следующий saveUsers затрёт всю базу.
		const backup = `${USERS_FILE}.corrupt-${Date.now()}`;
		try { renameSync(USERS_FILE, backup); } catch { /* ignore */ }
		console.error(`users.json повреждён, сохранён как ${backup}`, err);
		return Object.create(null) as UsersMap;
	}
}

function saveUsers(users: UsersMap): void {
	const tmp = `${USERS_FILE}.tmp`;
	writeFileSync(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
	renameSync(tmp, USERS_FILE);   // атомарная подмена
}

// ======================= Лобби =======================

const lobbies = new Map<string, Lobby>();

const LOBBY_CODE_RE = /^[A-Z]{6}$/;
const EMPTY_LOBBY_TTL_MS = 5 * 60 * 1000;

function makeLobby(code: string): Lobby {
  return {
    code,
    participants: new Map(),
    reaper: null,
    mapBuffer: null,
    mapVersion: 0,
    host: null,
    started: false,
    history: [],
    historyOrders: [],
    movementStates: [],
    renames: new Map(),
	countryColors: new Map(),
    currentTurn: 0,
    ordersByUser: new Map(),
    ready: new Set(),
    resolving: false,
    gameOver: false,
    countriesByUser: new Map(),
    playersByCountryIdx: new Map(),
    afk: new Set(),
			endVotes: new Set(),
		endPending: false,
  };
}

function getLobbyNames(lobby: Lobby): string[] {
  return Array.from(lobby.participants.keys());
}

// -------- SSE helpers --------

/** Сериализует одно SseEvent в формат SSE. */
export function sseFormat(event: SseEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** Является ли username членом лобби: либо открытый SSE, либо (после старта)
 *  закреплённая за ним страна. */
export function isLobbyMember(lobby: Lobby, username: string): boolean {
  if (lobby.participants.has(username)) return true;
  if (lobby.started) {
    for (const u of lobby.playersByCountryIdx.values()) {
      if (u === username) return true;
    }
  }
  return false;
}

/** Шлёт событие всем участникам лобби. */
function sendEvent(lobby: Lobby, event: SseEvent): void {
  const payload = sseFormat(event);
  for (const conns of lobby.participants.values()) {
    for (const controller of conns) {
      try { controller.enqueue(payload); } catch { /* клиент уже отвалился */ }
    }
  }
}

/** Шлёт событие одному пользователю (всем его соединениям). */
function sendEventToUser(lobby: Lobby, username: string, event: SseEvent): void {
  const conns = lobby.participants.get(username);
  if (!conns) return;
  const payload = sseFormat(event);
  for (const controller of conns) {
    try { controller.enqueue(payload); } catch { /* клиент уже отвалился */ }
  }
}

/** Персонализированная рассылка (сейчас не используется, оставлена на будущее). */
function sendPersonalized(
  lobby: Lobby,
  eventFactory: (username: string) => SseEvent,
): void {
  for (const [username, conns] of lobby.participants) {
    const payload = sseFormat(eventFactory(username));
    for (const controller of conns) {
      try { controller.enqueue(payload); } catch { /* клиент уже отвалился */ }
    }
  }
}

/** Обновление состава участников + текущей версии карты. */
function broadcastLobby(lobby: Lobby): void {
  sendEvent(lobby, {
    type: 'participants',
    participants: getLobbyNames(lobby),
    host: lobby.host,
    afk: [...lobby.afk],
  });
  sendEvent(lobby, {
    type: 'mapVersion',
    version: lobby.mapVersion,
  });
  sendEvent(lobby, {
    type: 'countries',
    countries: Array.from(lobby.countriesByUser),
  });
  sendEvent(lobby, {
    type: 'renames',
    renames: Array.from(lobby.renames),
  });
  sendEvent(lobby, {
    type: 'countryColors',
    colors: Array.from(lobby.countryColors),
  });
}

function broadcastCountries(lobby: Lobby): void {
  sendEvent(lobby, {
    type: 'countries',
    countries: Array.from(lobby.countriesByUser),
  });
}



// ======================= Карты на сервере =======================
const MAPS_DIR = join(DATA_DIR, "maps");
const MAX_SERVER_MAP_BYTES = 20 * 1024 * 1024;
const PREVIEW_CACHE_MAX = 24;
const PREVIEW_CACHE_MAX_BYTES = 4 * 1024 * 1024;

interface ServerMapMeta {
	mtimeMs: number;
	tiles: number | null;
	world: number | null;
}
const mapMetaCache = new Map<string, ServerMapMeta>();
const mapPreviewCache = new Map<string, { mtimeMs: number; buf: ArrayBuffer; mime: string }>();

function imageMime(entryName: string): string {
	const ext = entryName.slice(entryName.lastIndexOf(".") + 1).toLowerCase();
	switch (ext) {
		case "png": return "image/png";
		case "jpg": case "jpeg": return "image/jpeg";
		case "webp": return "image/webp";
		case "gif": return "image/gif";
		case "bmp": return "image/bmp";
		case "avif": return "image/avif";
		default: return "application/octet-stream";
	}
}

interface MapFile { fname: string; name: string; bytes: number; mtimeMs: number; }

/** Только реальные файлы каталога — имя из запроса сверяется со списком,
 *  поэтому path traversal невозможен в принципе. */
function listMapFiles(): MapFile[] {
	let entries: string[];
	try { entries = readdirSync(MAPS_DIR); } catch { return []; }
	const out: MapFile[] = [];
	for (const fname of entries) {
		if (!fname.toLowerCase().endsWith(".spielmap")) continue;
		let st;
		try { st = statSync(join(MAPS_DIR, fname)); } catch { continue; }
		if (!st.isFile()) continue;
		out.push({
			fname,
			name: fname.slice(0, -".spielmap".length),
			bytes: st.size,
			mtimeMs: st.mtimeMs,
		});
	}
	out.sort((a, b) => a.name.localeCompare(b.name));
	return out;
}

async function mapMeta(f: MapFile): Promise<ServerMapMeta> {
	const cached = mapMetaCache.get(f.fname);
	if (cached && cached.mtimeMs === f.mtimeMs) return cached;
	let tiles: number | null = null;
	let world: number | null = null;
	try {
		const zip = await JSZip.loadAsync(await file(join(MAPS_DIR, f.fname)).arrayBuffer());
		const infoEntry = zip.file("info.json");
		if (infoEntry) {
			const info = JSON.parse(await infoEntry.async("text")) as
				{ tilecount?: unknown; economies?: unknown };
			if (typeof info.tilecount === "number" && Number.isFinite(info.tilecount)) {
				tiles = info.tilecount;
			}
			if (Array.isArray(info.economies)) {
				let sum = 0;
				let ok = true;
				for (const v of info.economies) {
					if (typeof v !== "number" || !Number.isFinite(v)) { ok = false; break; }
					sum += v;
				}
				if (ok) world = Math.round(sum);
			}
		}
	} catch { /* битый архив — карточка покажется без метаданных */ }
	const meta: ServerMapMeta = { mtimeMs: f.mtimeMs, tiles, world };
	mapMetaCache.set(f.fname, meta);
	return meta;
}

async function mapPreview(f: MapFile): Promise<{ buf: ArrayBuffer; mime: string } | null> {
	const cached = mapPreviewCache.get(f.fname);
	if (cached && cached.mtimeMs === f.mtimeMs) return cached;
	try {
		const zip = await JSZip.loadAsync(await file(join(MAPS_DIR, f.fname)).arrayBuffer());
		const entryName = Object.keys(zip.files)
			.find(n => n.startsWith("map.") && !zip.files[n]!.dir);
		if (!entryName) return null;
		const entry = zip.file(entryName);
		if (!entry) return null;
		const buf = await entry.async("arraybuffer");
		const out = { buf, mime: imageMime(entryName) };
		if (buf.byteLength <= PREVIEW_CACHE_MAX_BYTES) {
			mapPreviewCache.set(f.fname, { mtimeMs: f.mtimeMs, ...out });
			while (mapPreviewCache.size > PREVIEW_CACHE_MAX) {
				const oldest = mapPreviewCache.keys().next().value;
				if (oldest === undefined) break;
				mapPreviewCache.delete(oldest);
			}
		}
		return out;
	} catch {
		return null;
	}
}




// ======================= Завершение по соглашению =======================
/** Экономика страны = сумма экономик её провинций. */
export function computeStandings(lobby: Lobby): StandingEntry[] {
	const latest = lobby.history[lobby.history.length - 1];
	if (!latest) return [];
	const rows: StandingEntry[] = latest.countries.map(c => {
		let eco = 0;
		for (const tid of c.tiles) eco += latest.tiles[tid]?.economy ?? 0;
		return {
			countryIdx: c.id,
			username: lobby.playersByCountryIdx.get(c.id) ?? null,
			economy: Math.round(eco * 1000) / 1000,
			tiles: c.tiles.length,
			treasury: c.treasury,
			rank: 0,
		};
	});
	rows.sort((a, b) =>
		b.economy - a.economy || b.tiles - a.tiles || a.countryIdx - b.countryIdx);
	let prev: number | null = null;
	let rank = 0;
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i]!;
		if (prev === null || Math.abs(r.economy - prev) > 1e-9) {
			rank = i + 1;
			prev = r.economy;
		}
		r.rank = rank;
	}
	return rows;
}

/** Явный голос ИЛИ авто-голос: АФК, нет SSE, ноль провинций. */
function hasEffectiveEndVote(lobby: Lobby, username: string, countryIdx: number): boolean {
	if (lobby.endVotes.has(username)) return true;
	if (lobby.afk.has(username)) return true;
	if (!lobby.participants.has(username)) return true;
	const latest = lobby.history[lobby.history.length - 1];
	const c = latest?.countries[countryIdx];
	if (c && c.tiles.length === 0) return true;
	return false;
}

function allAgreed(lobby: Lobby): boolean {
	if (lobby.playersByCountryIdx.size === 0) return false;
	if (!lobby.history.length) return false;
	for (const [idx, u] of lobby.playersByCountryIdx) {
		if (!hasEffectiveEndVote(lobby, u, idx)) return false;
	}
	return true;
}

function refreshEndVote(lobby: Lobby): void {
	if (!lobby.started || lobby.gameOver) return;
	if (!lobby.history.length) return;
	let all = lobby.playersByCountryIdx.size > 0;
	for (const [idx, u] of lobby.playersByCountryIdx) {
		if (!hasEffectiveEndVote(lobby, u, idx)) { all = false; break; }
	}
	lobby.endPending = all;
	sendPersonalized(lobby, (username): SseEvent => {
		let own = false;
		for (const [idx, u] of lobby.playersByCountryIdx) {
			if (u === username) { own = hasEffectiveEndVote(lobby, u, idx); break; }
		}
		return { type: 'endVoteState', you: own, pending: all };
	});
}


/** Центральная проверка «все готовы». AFK-игроки не блокируют. */
export function checkAllReady(lobby: Lobby): void {
  if (!lobby.started || lobby.resolving || lobby.gameOver) return;
  if (lobby.participants.size === 0) return;
  for (const username of lobby.participants.keys()) {
    if (lobby.afk.has(username)) continue;
    if (lobby.ready.has(username)) continue;
    return;
  }
  lobby.resolving = true;
  const allReadyEvent: SseEvent = { type: 'allReady', turn: lobby.currentTurn + 1 };
  if (lobby.host) {
    sendEventToUser(lobby, lobby.host, allReadyEvent);
  } else {
    sendEvent(lobby, allReadyEvent);
  }
}

function destroyLobby(code: string): void {
  const lobby = lobbies.get(code);
  if (!lobby) return;
  if (lobby.reaper) clearTimeout(lobby.reaper);
  lobbies.delete(code);
}

// -------- Валидация SerializedGameState --------

export function looksLikeState(s: unknown): s is SerializedGameState {
  if (s == null || typeof s !== "object") return false;
  const o = s as Record<string, unknown>;
  return (
    typeof o.turn === "number" &&
    Array.isArray(o.tiles) &&
    Array.isArray(o.countries) &&
    typeof o.tilescount === "number" &&
    typeof o.countriescount === "number" &&
    o.tiles.length === o.tilescount &&
    o.countries.length === o.countriescount
  );
}

// ======================= Сессии =======================

const SESSION_COOKIE = "session";
const SESSION_MAX_AGE = 365 * 24 * 60 * 60;

const SESSION_SECRET_FILE = join(DATA_DIR, "session.secret");

function loadOrCreateSessionSecret(): string {
  if (process.env.SESSION_SECRET) {
    return process.env.SESSION_SECRET;
  }
  if (existsSync(SESSION_SECRET_FILE)) {
    const secret = readFileSync(SESSION_SECRET_FILE, "utf8").trim();
    if (secret.length >= 32) {
      return secret;
    }
    console.warn(`SESSION_SECRET_FILE повреждён (длина ${secret.length}), генерирую новый`);
  }
  const secret = randomBytes(32).toString("hex");
  writeFileSync(SESSION_SECRET_FILE, secret, { mode: 0o600 });
  console.log(`Сгенерирован новый session.secret → ${SESSION_SECRET_FILE}`);
  return secret;
}

const SESSION_SECRET = loadOrCreateSessionSecret();

export function b64encode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function b64decode(b64: string): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function signSession(data: SessionData): Promise<string> {
  const json = JSON.stringify(data);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(json));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return `${b64encode(json)}.${sigB64}`;
}

export async function verifySession(
  token: string | null | undefined,
): Promise<SessionData | null> {
  if (!token) return null;
  const [payloadB64, sigB64] = token.split(".");
  if (!payloadB64 || !sigB64) return null;

  let json: string;
  try {
    json = b64decode(payloadB64);
  } catch {
    return null;
  }

  let sig: Uint8Array<ArrayBuffer>;
  try {
    const sigRaw = atob(sigB64);
    sig = new Uint8Array(sigRaw.length);
    for (let i = 0; i < sigRaw.length; i++) {
      sig[i] = sigRaw.charCodeAt(i);
    }
  } catch {
    return null;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    sig,
    new TextEncoder().encode(json),
  );
  if (!valid) return null;

  try {
    return JSON.parse(json) as SessionData;
  } catch {
    return null;
  }
}

async function getSession(req: Request): Promise<SessionData | null> {
  const cookie = req.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!match || !match[1]) return null;
  return verifySession(decodeURIComponent(match[1]));
}

const SECURE_COOKIE = isCompiled || process.env.NODE_ENV === "production";

async function sessionCookie(
  user: SessionData | null,
  maxAge: number = SESSION_MAX_AGE,
): Promise<string> {
  const secure = SECURE_COOKIE ? "; Secure" : "";
  if (user === null) {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  }
  const token = await signSession(user);
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// ======================= HTTP/3 + TLS =======================

const tls = {
  key: file(TLS_KEY_PATH),
  cert: file(TLS_CERT_PATH),
};

// ======================= Хелперы =======================

function json(
  data: unknown,
  status: number = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

async function parseBody(req: Request): Promise<unknown> {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    try { return await req.json(); } catch { return {}; }
  }
  if (ct.includes("application/x-www-form-urlencoded")) {
    const text = await req.text();
    const params = new URLSearchParams(text);
    const obj: Record<string, string> = {};
    for (const [k, v] of params) obj[k] = v;
    return obj;
  }
  return {};
}

async function requireAuth(req: Request): Promise<SessionData | null> {
  const session = await getSession(req);
  if (!session || !session.user) return null;
  return session;
}

const MAX_USERNAME_LEN = 32;
const MAX_AUTH_BYTES = 4 * 1024;

function normalizeUsername(raw: string): string | null {
	const name = raw.trim();
	if (name.length === 0 || name.length > MAX_USERNAME_LEN) return null;
	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f]/.test(name)) return null;
	return name;
}

let usersLock: Promise<unknown> = Promise.resolve();
function withUsersLock<T>(fn: () => Promise<T>): Promise<T> {
	const run = usersLock.then(fn, fn);
	usersLock = run.catch(() => {});
	return run;
}


// ======================= Роутер =======================

async function handleRequest(req: Request): Promise<Response> {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  const { pathname } = url;
  const method = req.method;

  // ---------- Отдача статики из client/ ----------
  	const isApi =
		pathname === "/auth" ||
		pathname === "/me" ||
		pathname === "/logout" ||
		pathname === "/lobby" ||
		pathname === "/maps" ||
		pathname === "/maps/preview" ||
		/^\/lobby\/[A-Za-z0-9]+\/(join|events|map|map-pick|start|state|orders|country|whoami|afk|rename|history|color|endvote|standings)$/.test(pathname);

  if (!isApi) {
    if (pathname === "/video.webm") {
      const f = file(join(DATA_DIR, "video.webm"));
      if (!(await f.exists())) return new Response("Not Found", { status: 404 });
      return new Response(f, {
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
      });
    }
    if (pathname === "/climbing.webm") {
      const f = file(join(DATA_DIR, "climbing.webm"));
      if (!(await f.exists())) return new Response("Not Found", { status: 404 });
      return new Response(f, {
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
      });
    }
    if (pathname === "/1v1.spielmap") {
      const f = file(join(DATA_DIR, "1v1.spielmap"));
      if (!(await f.exists())) return new Response("Not Found", { status: 404 });
      return new Response(f, {
        headers: { "Content-Type": "application/octet-stream" },
      });
    }
    if (pathname === "/tutorial.png" || pathname === "/tutorial2.png" || pathname === "/tutorial3.png") {
      const dataFile = file(join(DATA_DIR, pathname.slice(1)));
      if (await dataFile.exists()) {
        return new Response(dataFile);
      }
    }

    const filePath = resolve(CLIENT_DIR, pathname === "/" ? "index.html" : "." + pathname);
    if (!filePath.startsWith(CLIENT_DIR + "/") && filePath !== join(CLIENT_DIR, "index.html")) {
      return new Response("Not Found", { status: 404 });
    }
    const f = file(filePath);
    if (await f.exists()) {
      return new Response(f);
    }
    return new Response("Not Found", { status: 404 });
  }

  // ---------- POST /auth ----------
  if (method === "POST" && pathname === "/auth") {
    const declared = Number(req.headers.get("content-length") || 0);
	if (declared && declared > MAX_AUTH_BYTES) {
		return json({ error: "Слишком большой запрос" }, 413);
	}
	const body = (await parseBody(req)) as AuthBody;
	if (typeof body.username !== "string" || typeof body.password !== "string" || !body.password) {
		return json({ error: "Заполните все поля" }, 400);
	}
	const username = normalizeUsername(body.username);
	if (!username) return json({ error: "Некорректное имя пользователя" }, 400);
	const password = body.password;

    if (typeof username !== "string" || typeof password !== "string"
        || !username || !password) {
      return json({ error: "Заполните все поля" }, 400);
    }

return withUsersLock(async () => {
    const users = loadUsers();

    const existing = users[username];
    if (existing) {
      const hash = existing.passwordHash;
      const match = await Bun.password.verify(password, hash);

      if (match) {
        return json(
          { success: true, user: { username } },
          200,
          { "Set-Cookie": await sessionCookie({ user: { username } }) },
        );
      } else {
        return json({ error: "Неверный пароль" }, 401);
      }
    } else {
      const passwordHash = await Bun.password.hash(password, {
        algorithm: "bcrypt",
        cost: 10,
      });

      users[username] = { passwordHash };
      saveUsers(users);
      return json(
        { success: true, user: { username } },
        200,
        { "Set-Cookie": await sessionCookie({ user: { username } }) },
      );
    }
});
  }

  // ---------- GET /me ----------
  if (method === "GET" && pathname === "/me") {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);
    return json(
      { user: session.user },
      200,
      { "Set-Cookie": await sessionCookie(session) },
    );
  }

  // ---------- POST /logout ----------
  if (method === "POST" && pathname === "/logout") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Set-Cookie": await sessionCookie(null, 0),
      },
    });
  }

  // ---------- POST /lobby ----------
  if (method === "POST" && pathname === "/lobby") {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const body = (await parseBody(req)) as CreateLobbyBody;
    const code = String(body.code || "").toUpperCase();

    if (!LOBBY_CODE_RE.test(code)) {
      return json(
        { error: "Код должен состоять из 6 заглавных латинских букв" },
        400,
      );
    }
    if (lobbies.has(code)) {
      return json({ error: "Лобби с таким кодом уже существует" }, 409);
    }

    const lobby = makeLobby(code);

    const reaper = setTimeout(() => {
      const l = lobbies.get(code);
      if (l && l.participants.size === 0) destroyLobby(code);
    }, EMPTY_LOBBY_TTL_MS);
    reaper.unref();
    lobby.reaper = reaper;

    lobbies.set(code, lobby);
    return json({ success: true, code });
  }

  // ---------- POST /lobby/:code/join ----------
  const joinMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/join$/);
  if (method === "POST" && joinMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = joinMatch[1]!.toUpperCase();
    if (!LOBBY_CODE_RE.test(code)) {
      return json({ error: "Некорректный код лобби" }, 400);
    }
    if (!lobbies.has(code)) {
      return json({ error: "Лобби с таким кодом не найдено" }, 404);
    }
    return json({ success: true, code });
  }

  // ---------- /lobby/:code/map — загрузка/скачивание карты ----------
  const mapMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/map$/);
  if (method === "POST" && mapMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = mapMatch[1]!.toUpperCase();
    if (!LOBBY_CODE_RE.test(code)) {
      return json({ error: "Некорректный код лобби" }, 400);
    }
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);
	if (lobby.started) return json({ error: "Игра уже началась" }, 409);
	if (lobby.gameOver) return json({ error: "Игра завершена" }, 409);

    const MAX_MAP_BYTES = 20 * 1024 * 1024;
    const declared = Number(req.headers.get("content-length") || 0);
    if (declared && declared > MAX_MAP_BYTES) {
      return json({ error: "Файл слишком большой" }, 413);
    }

    let buf: ArrayBuffer;
    try {
      buf = await req.arrayBuffer();
    } catch {
      return json({ error: "Не удалось прочитать тело запроса" }, 400);
    }
    if (buf.byteLength === 0) {
      return json({ error: "Пустой файл" }, 400);
    }
    if (buf.byteLength > MAX_MAP_BYTES) {
      return json({ error: "Файл слишком большой" }, 413);
    }

    lobby.mapBuffer = buf;
	// Смена карты обнуляет выбор стран: старые tileId могут не существовать.
	lobby.countriesByUser.clear();
    lobby.mapVersion += 1;
    broadcastLobby(lobby);

    return json({ success: true, version: lobby.mapVersion });
  }

  if (method === "GET" && mapMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = mapMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);
    if (!lobby.mapBuffer) {
      return json({ error: "Карта ещё не загружена" }, 404);
    }

    return new Response(lobby.mapBuffer, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(lobby.mapBuffer.byteLength),
        "Cache-Control": "private, max-age=86400",
        "X-Map-Version": String(lobby.mapVersion),
      },
    });
  }

	// ---------- GET /maps — список карт на сервере ----------
	if (method === "GET" && pathname === "/maps") {
		const session = await requireAuth(req);
		if (!session) return json({ error: "Не авторизован" }, 401);
		const maps: MapListEntry[] = [];
		for (const f of listMapFiles()) {
			const meta = await mapMeta(f);
			maps.push({ name: f.name, bytes: f.bytes, tiles: meta.tiles, world: meta.world });
		}
		const response: MapListResponse = { maps };
		return json(response, 200, { "Cache-Control": "no-store" });
	}

	// ---------- GET /maps/preview?name=… — картинка карты из архива ----------
	if (method === "GET" && pathname === "/maps/preview") {
		const session = await requireAuth(req);
		if (!session) return json({ error: "Не авторизован" }, 401);
		const name = url.searchParams.get("name") ?? "";
		const found = listMapFiles().find(f => f.name === name);
		if (!found) return json({ error: "Карта не найдена на сервере" }, 404);
		const prev = await mapPreview(found);
		if (!prev) return json({ error: "Не удалось прочитать файл карты" }, 404);
		return new Response(prev.buf, {
			headers: {
				"Content-Type": prev.mime,
				"Content-Length": String(prev.buf.byteLength),
				"Cache-Control": "private, max-age=300",
				"X-Content-Type-Options": "nosniff",
				"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
			},
		});
	}

	// ---------- POST /lobby/:code/map-pick — взять карту с сервера ----------
	const mapPickMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/map-pick$/);
	if (method === "POST" && mapPickMatch) {
		const session = await requireAuth(req);
		if (!session) return json({ error: "Не авторизован" }, 401);
		const code = mapPickMatch[1]!.toUpperCase();
		if (!LOBBY_CODE_RE.test(code)) {
			return json({ error: "Некорректный код лобби" }, 400);
		}
		const lobby = lobbies.get(code);
		if (!lobby) return json({ error: "Лобби не найдено" }, 404);
		if (lobby.started) return json({ error: "Игра уже началась" }, 409);
		if (lobby.gameOver) return json({ error: "Игра завершена" }, 409);

		const body = (await parseBody(req)) as { name?: unknown };
		const name = typeof body.name === "string" ? body.name : "";
		const found = listMapFiles().find(f => f.name === name);
		if (!found) return json({ error: "Карта не найдена на сервере" }, 404);
		if (found.bytes > MAX_SERVER_MAP_BYTES) {
			return json({ error: "Файл слишком большой" }, 413);
		}
		let buf: ArrayBuffer;
		try {
			buf = await file(join(MAPS_DIR, found.fname)).arrayBuffer();
		} catch {
			return json({ error: "Не удалось прочитать файл карты" }, 500);
		}
		if (buf.byteLength === 0) return json({ error: "Пустой файл" }, 400);

		lobby.countriesByUser.clear();
		lobby.mapBuffer = buf;
		lobby.mapVersion += 1;
		broadcastLobby(lobby);
		return json({ success: true, version: lobby.mapVersion, name: found.name });
	}

  // ---------- POST /lobby/:code/country — выбор страны ----------
  const countryMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/country$/);
  if (method === "POST" && countryMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = countryMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!lobby.participants.has(username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }
    if (lobby.started) return json({ error: "Игра уже началась" }, 409);
    if (lobby.gameOver) return json({ error: "Игра завершена" }, 409);

    const body = (await parseBody(req)) as CountryBody;
    const raw = body.tileId;

    if (raw === null || raw === undefined) {
      lobby.countriesByUser.delete(username);
      broadcastCountries(lobby);
      return json({ success: true, tileId: null });
    }

    const tileId = Number(raw);
    if (!Number.isInteger(tileId) || tileId < 0) {
      return json({ error: "Некорректный tileId" }, 400);
    }

    for (const [u, t] of lobby.countriesByUser) {
      if (u !== username && t === tileId) {
        return json({ error: "Эта страна уже выбрана другим игроком" }, 409);
      }
    }

    lobby.countriesByUser.set(username, tileId);
    broadcastCountries(lobby);
    return json({ success: true, tileId });
  }

  // ---------- POST /lobby/:code/start — старт игры ----------
  const startMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/start$/);
  if (method === "POST" && startMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = startMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!lobby.participants.has(username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }
    if (lobby.host !== username) {
      return json({ error: "Только хост может начать игру" }, 403);
    }
    if (lobby.started) return json({ error: "Игра уже началась" }, 409);
    if (lobby.gameOver) return json({ error: "Игра завершена" }, 409);
    if (!lobby.mapBuffer) {
      return json({ error: "Карта ещё не загружена" }, 409);
    }

    const body = (await parseBody(req)) as StartBody;
    const state = body.state;
    if (!looksLikeState(state)) {
      return json({ error: "Некорректное начальное состояние" }, 400);
    }
    if (state.turn !== 0) {
      return json({ error: "Начальное состояние должно иметь turn=0" }, 400);
    }

    const selected = [...lobby.countriesByUser.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([u]) => u);

    if (selected.length !== state.countries.length) {
      return json({
        error: `Выбрано стран ${selected.length}, а в состоянии ${state.countries.length}`,
      }, 400);
    }

    lobby.playersByCountryIdx.clear();
    for (let i = 0; i < selected.length; i++) {
      lobby.playersByCountryIdx.set(i, selected[i]!);
    }

    lobby.started = true;
    lobby.history = [state];
    lobby.historyOrders = [[]];
    lobby.movementStates = [null];
    lobby.renames = new Map();
	lobby.countryColors = new Map();
	lobby.endVotes.clear();
	lobby.endPending = false;
    lobby.currentTurn = 0;
    lobby.ordersByUser.clear();
    lobby.ready.clear();
    lobby.resolving = false;

    for (const [uname, conns] of lobby.participants) {
      const event: SseEvent = {
        type: "gameStart",
        turn: 0,
        youAreHost: uname === lobby.host,
      };
      const payload = sseFormat(event);
      for (const c of conns) {
        try { c.enqueue(payload); } catch { /* отвалился */ }
      }
    }

    return json({ success: true, turn: 0 });
  }

  // ---------- /lobby/:code/state — GET/POST состояния ----------
  const stateMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/state$/);

  if (method === "GET" && stateMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = stateMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!isLobbyMember(lobby, username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }

    const turnParam = url.searchParams.get("turn");
    if (turnParam !== null) {
      const n = Number(turnParam);
      if (!Number.isInteger(n) || n < 1) {
        return json({ error: "Некорректный параметр turn" }, 400);
      }
      const s = lobby.history[n - 1];
      if (!s) return json({ error: "Состояние не найдено" }, 404);
      return json(s);
    }

    const latest = lobby.history[lobby.history.length - 1];
    if (!latest) return json({ error: "Состояние недоступно" }, 404);
    return json(latest);
  }

  if (method === "POST" && stateMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = stateMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (lobby.host !== username) {
      return json({ error: "Только хост может отправлять состояние" }, 403);
    }
    if (!lobby.started) {
      return json({ error: "Игра ещё не началась" }, 409);
    }
    if (lobby.gameOver) {
      return json({ error: "Игра завершена" }, 409);
    }
    if (!lobby.resolving) {
      return json({ error: "Ход не в обработке" }, 409);
    }

    const MAX_STATE_BYTES = 50 * 1024 * 1024;
    const declared = Number(req.headers.get("content-length") || 0);
    if (declared && declared > MAX_STATE_BYTES) {
      return json({ error: "Состояние слишком большое" }, 413);
    }

    const body = (await parseBody(req)) as StateBody;
    const state = body.state;
    if (!looksLikeState(state)) {
      return json({ error: "Некорректное состояние" }, 400);
    }
    const appliedOrders = body.appliedOrders;
    if (!Array.isArray(appliedOrders)) {
      return json({ error: "appliedOrders обязателен" }, 400);
    }
    if (state.turn !== lobby.currentTurn + 1) {
      return json({
        error: `Ожидался turn=${lobby.currentTurn + 1}, получен ${state.turn}`,
      }, 409);
    }

    let movementState: SerializedGameState | null = null;
    const rawMovementState = body.movementState;
    if (rawMovementState !== null && rawMovementState !== undefined) {
      if (!looksLikeState(rawMovementState)) {
        return json({ error: "Некорректный movementState" }, 400);
      }
      if (rawMovementState.tilescount !== state.tilescount
          || rawMovementState.countriescount !== state.countriescount) {
        return json({ error: "movementState не согласован с state" }, 400);
      }
      movementState = rawMovementState;
    }

    const orders = appliedOrders as SerializedOrder[];

    lobby.history.push(state);
    lobby.historyOrders.push(orders);
    lobby.movementStates.push(movementState);
    lobby.currentTurn = state.turn;
    lobby.ordersByUser.clear();
    lobby.ready.clear();
    lobby.resolving = false;
    		// Итог подводится только ПОСЛЕ разрешения хода: пересчитываем
		// согласие на новом состоянии (могли измениться владельцы тайлов).
		lobby.endPending = allAgreed(lobby);
		if (body.gameOver === true || lobby.endPending) lobby.gameOver = true;

		sendEvent(lobby, {
			type: 'turnResult',
			turn: lobby.currentTurn,
			movementState,
			state,
			orders,
		});

		if (lobby.gameOver) {
			sendEvent(lobby, {
				type: 'gameEnded',
				turn: lobby.currentTurn,
				standings: computeStandings(lobby),
			});
		} else {
			sendEvent(lobby, {
				type: 'turnStarted',
				turn: lobby.currentTurn + 1,
			});
			refreshEndVote(lobby);
		}
		return json({ success: true, turn: lobby.currentTurn });

    sendEvent(lobby, {
      type: 'turnResult',
      turn: lobby.currentTurn,
      movementState,
      state,
      orders,
    });
    sendEvent(lobby, {
      type: 'turnStarted',
      turn: lobby.currentTurn + 1,
    });

    return json({ success: true, turn: lobby.currentTurn });
  }

  // ---------- GET /lobby/:code/history ----------
  const historyMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/history$/);
  if (method === "GET" && historyMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = historyMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!isLobbyMember(lobby, username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }

    const entries: HistoryEntry[] = [];
    for (let i = 0; i < lobby.history.length; i++) {
      entries.push({
        turn: lobby.history[i]!.turn,
        movement: lobby.movementStates[i] ?? null,
        final: lobby.history[i]!,
        orders: lobby.historyOrders[i] ?? [],
      });
    }
    const response: HistoryResponse = { entries };
    return json(response);
  }

  // ---------- POST /lobby/:code/rename ----------
  const renameMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/rename$/);
  if (method === "POST" && renameMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = renameMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!isLobbyMember(lobby, username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }
    if (!lobby.started) {
      return json({ error: "Игра ещё не началась" }, 409);
    }

    const body = (await parseBody(req)) as RenameBody;
    const tileId = Number(body.tileId);
    const name = String(body.name ?? "");

    const tilecount = lobby.history[0]?.tilescount ?? 0;
    if (!Number.isInteger(tileId) || tileId < 0 || tileId >= tilecount) {
      return json({ error: "Некорректный tileId" }, 400);
    }
    if (name.length > 40) {
      return json({ error: "Имя слишком длинное (макс. 40)" }, 400);
    }

    const latest = lobby.history[lobby.history.length - 1];
    const tile = latest?.tiles?.[tileId];
    if (!tile) return json({ error: "Тайл не найден" }, 404);

    let ownerIdx: number | null = null;
    for (const [idx, u] of lobby.playersByCountryIdx) {
      if (u === username) { ownerIdx = idx; break; }
    }
    if (ownerIdx === null) return json({ error: "У вас нет страны" }, 403);
    if (tile.owner !== ownerIdx) return json({ error: "Только свои провинции" }, 403);

    if (name === "") lobby.renames.delete(tileId);
    else lobby.renames.set(tileId, name);
    broadcastLobby(lobby);
    return json({ success: true });
  }

  // ---------- POST /lobby/:code/color — цвет страны ----------
  const colorMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/color$/);
  if (method === "POST" && colorMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);
  
    const code = colorMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);
  
    const username = session.user.username;
    if (!isLobbyMember(lobby, username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }
    if (!lobby.started) return json({ error: "Игра ещё не началась" }, 409);
    if (lobby.gameOver) return json({ error: "Игра завершена" }, 409);
  
    let ownerIdx: number | null = null;
    for (const [idx, u] of lobby.playersByCountryIdx) {
      if (u === username) { ownerIdx = idx; break; }
    }
    if (ownerIdx === null) return json({ error: "У вас нет страны" }, 403);
  
    const body = (await parseBody(req)) as { color?: unknown };
    const raw = body.color;
    let color: number | null = null;
    if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 0xffffff) {
      color = raw;
    } else if (typeof raw === "string") {
      const m = /^#?([0-9a-fA-F]{6})$/.exec(raw.trim());
      if (m) color = parseInt(m[1]!, 16);
    }
    if (color === null) return json({ error: "Некорректный цвет" }, 400);
  
    lobby.countryColors.set(ownerIdx, color);
    broadcastLobby(lobby);
    return json({ success: true, color });
  }


	// ---------- POST /lobby/:code/endvote — голос за завершение ----------
	const endVoteMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/endvote$/);
	if (method === "POST" && endVoteMatch) {
		const session = await requireAuth(req);
		if (!session) return json({ error: "Не авторизован" }, 401);
		const code = endVoteMatch[1]!.toUpperCase();
		const lobby = lobbies.get(code);
		if (!lobby) return json({ error: "Лобби не найдено" }, 404);
		const username = session.user.username;
		if (!isLobbyMember(lobby, username)) {
			return json({ error: "Вы не участник этого лобби" }, 403);
		}
		if (!lobby.started) return json({ error: "Игра ещё не началась" }, 409);
		if (lobby.gameOver) return json({ error: "Игра завершена" }, 409);

		let ownerIdx: number | null = null;
		for (const [idx, u] of lobby.playersByCountryIdx) {
			if (u === username) { ownerIdx = idx; break; }
		}
		if (ownerIdx === null) return json({ error: "У вас нет страны" }, 403);

		const body = (await parseBody(req)) as { vote?: unknown };
		const want = body.vote === true;
		if (!want) {
			const latest = lobby.history[lobby.history.length - 1];
			const c = latest?.countries[ownerIdx];
			const forced = lobby.afk.has(username) || (c != null && c.tiles.length === 0);
			if (forced) return json({ error: "Автоматический голос нельзя снять" }, 409);
		}
		if (want) lobby.endVotes.add(username);
		else lobby.endVotes.delete(username);

		refreshEndVote(lobby);
		return json({ success: true, vote: want, pending: lobby.endPending });
	}

	// ---------- GET /lobby/:code/standings — итог для переподключившихся ----------
	const standingsMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/standings$/);
	if (method === "GET" && standingsMatch) {
		const session = await requireAuth(req);
		if (!session) return json({ error: "Не авторизован" }, 401);
		const code = standingsMatch[1]!.toUpperCase();
		const lobby = lobbies.get(code);
		if (!lobby) return json({ error: "Лобби не найдено" }, 404);
		if (!isLobbyMember(lobby, session.user.username)) {
			return json({ error: "Вы не участник этого лобби" }, 403);
		}
		const response: StandingsResponse = {
			gameOver: lobby.gameOver,
			turn: lobby.currentTurn,
			standings: computeStandings(lobby),
		};
		return json(response);
	}



  // ---------- POST /lobby/:code/orders ----------
  const ordersMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/orders$/);
  if (method === "POST" && ordersMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = ordersMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!isLobbyMember(lobby, username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }
    if (!lobby.started) {
      return json({ error: "Игра ещё не началась" }, 409);
    }
    if (lobby.gameOver) {
      return json({ error: "Игра завершена" }, 409);
    }
    if (lobby.resolving) {
      return json({ error: "Ход уже разрешается" }, 409);
    }

    const body = (await parseBody(req)) as OrdersBody;
    const orders: SerializedOrder[] = Array.isArray(body.orders)
      ? body.orders as SerializedOrder[]
      : [];
    const ready = body.ready === true;

    lobby.ordersByUser.set(username, orders);
    if (ready) lobby.ready.add(username);
    else lobby.ready.delete(username);

    sendEvent(lobby, {
      type: 'ordersBatch',
      from: username,
      orders,
      ready,
    });

    checkAllReady(lobby);

    return json({ success: true, ready: lobby.ready.size });
  }

  // ---------- POST /lobby/:code/afk ----------
  const afkMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/afk$/);
  if (method === "POST" && afkMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = afkMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!lobby.participants.has(username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }
    if (!lobby.started) {
      return json({ error: "Игра ещё не началась" }, 409);
    }
    if (lobby.resolving) {
      return json({ error: "Ход уже разрешается" }, 409);
    }
    if (lobby.gameOver) {
      return json({ error: "Игра завершена" }, 409);
    }

    const body = (await parseBody(req)) as AfkBody;
    const wantAfk = body.afk === true;
    if (wantAfk) lobby.afk.add(username);
    else         lobby.afk.delete(username);

    broadcastLobby(lobby);
    checkAllReady(lobby);
	
	refreshEndVote(lobby);
    
	return json({ success: true, afk: wantAfk });
  }

  // ---------- GET /lobby/:code/whoami ----------
  const whoamiMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/whoami$/);
  if (method === "GET" && whoamiMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = whoamiMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) return json({ error: "Лобби не найдено" }, 404);

    const username = session.user.username;
    if (!isLobbyMember(lobby, username)) {
      return json({ error: "Вы не участник этого лобби" }, 403);
    }

    let yourCountryIdx: number | null = null;
    for (const [idx, u] of lobby.playersByCountryIdx) {
      if (u === username) { yourCountryIdx = idx; break; }
    }

    const response: WhoamiResponse = {
      youAreHost: lobby.host === username,
      yourCountryIdx,
    };
    return json(response);
  }

  // ---------- GET /lobby/:code/events (SSE) ----------
  const eventsMatch = pathname.match(/^\/lobby\/([A-Za-z0-9]+)\/events$/);
  if (method === "GET" && eventsMatch) {
    const session = await requireAuth(req);
    if (!session) return json({ error: "Не авторизован" }, 401);

    const code = eventsMatch[1]!.toUpperCase();
    const lobby = lobbies.get(code);
    if (!lobby) {
      return json({ error: "Лобби не найдено" }, 404);
    }

    const username = session.user.username;

    let controllerRef: SseController | null = null;
    let heartbeat: Timer | null = null;

    const stream = new ReadableStream<string>({
      start(controller) {
        controllerRef = controller;

        let conns = lobby.participants.get(username);
        if (!conns) {
          conns = new Set();
          lobby.participants.set(username, conns);
        }
        conns.add(controller);

        if (!lobby.host) {
          lobby.host = username;
        }

        if (lobby.reaper) {
          clearTimeout(lobby.reaper);
          lobby.reaper = null;
        }

        broadcastLobby(lobby);
        checkAllReady(lobby);

		refreshEndVote(lobby);
		if (lobby.gameOver) {
			try {
				controller.enqueue(sseFormat({
					type: 'gameEnded',
					turn: lobby.currentTurn,
					standings: computeStandings(lobby),
				}));
			} catch { /* клиент отвалился */ }
		}

        heartbeat = setInterval(() => {
          try {
            controller.enqueue(": ping\n\n");
          } catch {
            if (heartbeat) clearInterval(heartbeat);
          }
        }, 25000);
        heartbeat.unref();
      },

      cancel() {
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }

        const set = lobby.participants.get(username);
        if (!set) return;
        if (controllerRef) set.delete(controllerRef);

        // Пока у пользователя есть другие открытые соединения — он ещё в лобби.
        if (set.size > 0) return;
        lobby.participants.delete(username);

        // Освобождаем страну ушедшего игрока (до старта игры).
        lobby.countriesByUser.delete(username);

        if (lobby.host === username && !lobby.gameOver && !lobby.started) {
          const remaining = [...lobby.participants.keys()];
          lobby.host = remaining[0] ?? null;
          sendEvent(lobby, { type: 'hostChanged', host: lobby.host });
        }

        if (lobby.participants.size === 0) {
		  lobby.endPending = allAgreed(lobby);
          // Игра началась — не убиваем лобби сразу, даём TTL на переподключение.
          if (lobby.started && !lobby.gameOver) {
            if (!lobby.reaper) {
              const reaper = setTimeout(() => {
                const l = lobbies.get(code);
                if (l && l.participants.size === 0) destroyLobby(code);
              }, EMPTY_LOBBY_TTL_MS);
              reaper.unref();
              lobby.reaper = reaper;
            }
          } else {
            destroyLobby(code);
          }
          return;
        }

        broadcastLobby(lobby);
        checkAllReady(lobby);
		refreshEndVote(lobby);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  // ---------- 404 ----------
  return json({ error: "Not Found" }, 404);
}

// ======================= Запуск серверов =======================

function startServers(): void {
  Bun.serve({
    port: PORT,
    hostname: HOST,
    tls,
    http3: true,
    http2: true,
    http1: true,
    idleTimeout: 0,
    async fetch(req) {
      try {
        return await handleRequest(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === "Invalid URL") {
          // сканерный мусор — молча 400, в лог не пишем
          return new Response("Bad Request", { status: 400 });
        }
        console.error("Request error:", err);
        return new Response("Internal Server Error", { status: 500 });
      }
    },
    error(err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "Invalid URL") {
        return new Response("Bad Request", { status: 400 });
      }
      console.error("Server error:", err);
      return new Response("Internal Server Error", { status: 500 });
    },
  });

  console.log(`HTTPS/HTTP/3 сервер запущен на https://localhost:${PORT}`);
  console.log(`HTTP/3 (QUIC) слушает UDP/${PORT}`);

  Bun.serve({
    port: HTTP_PORT,
    hostname: HOST,
    fetch(req) {
      const host = (req.headers.get("host") || "").replace(/:\d+$/, "");
      // Если Host нет или он мусорный — 400, и всё, без исключений
      if (!host || !/^[A-Za-z0-9.-]+$/.test(host)) {
        return new Response("Bad Request", { status: 400 });
      }
    
      // req.url может быть "/", "51.222.140.50:443", "http://%s/..." и т.п.
      // Пытаемся разобрать; если не вышло — просто редиректим на "/"
      let pathname = "/";
      let search = "";
      try {
        const u = new URL(req.url);
        pathname = u.pathname || "/";
        search = u.search || "";
      } catch {
        const s = req.url || "/";
        const q = s.indexOf("?");
        if (q >= 0) {
          pathname = s.slice(0, q) || "/";
          search = s.slice(q);
        } else {
          pathname = s.startsWith("/") ? s : "/";
        }
      }
    
      return new Response(null, {
        status: 301,
        headers: { Location: `https://${host}:${PORT}${pathname}${search}` },
      });
    },
    // На всякий случай — если что-то всё же вылетит, не логируем
    error() {
      return new Response("Bad Request", { status: 400 });
    },
  });

  console.log(`HTTP-редирект запущен на http://localhost:${HTTP_PORT}`);
}

// Auto-start only when executed directly (not when imported by tests).
if (import.meta.main) {
  startServers();
}