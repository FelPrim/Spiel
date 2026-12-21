// server/server.test.ts
import { describe, test, expect } from "bun:test";
import {
  b64encode,
  b64decode,
  signSession,
  verifySession,
  looksLikeState,
  sseFormat,
  checkAllReady,
  isLobbyMember,
} from "./server.ts";
import type { Lobby } from "./server.ts";

// ======================= b64 =======================

describe("b64encode / b64decode", () => {
  test("round-trips ASCII", () => {
    const s = "hello, world";
    expect(b64decode(b64encode(s))).toBe(s);
  });

  test("round-trips empty string", () => {
    expect(b64decode(b64encode(""))).toBe("");
  });

  test("round-trips unicode (Cyrillic + emoji)", () => {
    const s = "привет, мир! 🎮";
    expect(b64decode(b64encode(s))).toBe(s);
  });

  test("output is valid base64", () => {
    expect(() => atob(b64encode("test"))).not.toThrow();
  });
});

// ======================= Session =======================

describe("session sign/verify", () => {
  test("sign → verify returns original data", async () => {
    const data = { user: { username: "alice" } };
    const token = await signSession(data);
    const restored = await verifySession(token);
    expect(restored).toEqual(data);
  });

  test("tampered payload is rejected", async () => {
    const token = await signSession({ user: { username: "alice" } });
    const [, sig] = token.split(".") as [string, string];
    const fakePayload = b64encode(JSON.stringify({ user: { username: "bob" } }));
    expect(await verifySession(`${fakePayload}.${sig}`)).toBeNull();
  });

  test("tampered signature is rejected", async () => {
    const token = await signSession({ user: { username: "alice" } });
    const [payload] = token.split(".") as [string, string];
    const wrongSig = btoa("wrong-signature-bytes-here");
    expect(await verifySession(`${payload}.${wrongSig}`)).toBeNull();
  });

  test("garbage tokens return null", async () => {
    expect(await verifySession("")).toBeNull();
    expect(await verifySession(null)).toBeNull();
    expect(await verifySession(undefined)).toBeNull();
    expect(await verifySession("not-a-token")).toBeNull();
    expect(await verifySession("a.b.c")).toBeNull();
  });
});

// ======================= looksLikeState =======================

describe("looksLikeState", () => {
  const validState = {
    turn: 0,
    countriescount: 2,
    tilescount: 2,
    tiles: [{}, {}],
    countries: [{}, {}],
  };

  test("accepts a valid shape", () => {
    expect(looksLikeState(validState)).toBe(true);
  });

  test("rejects null/undefined/primitives", () => {
    expect(looksLikeState(null)).toBe(false);
    expect(looksLikeState(undefined)).toBe(false);
    expect(looksLikeState(0)).toBe(false);
    expect(looksLikeState("state")).toBe(false);
    expect(looksLikeState([])).toBe(false);
  });

  test("rejects when turn is not a number", () => {
    expect(looksLikeState({ ...validState, turn: "0" })).toBe(false);
  });

  test("rejects when tiles is not an array", () => {
    expect(looksLikeState({ ...validState, tiles: {} })).toBe(false);
  });

  test("rejects when tiles.length != tilescount", () => {
    expect(looksLikeState({ ...validState, tilescount: 3 })).toBe(false);
  });

  test("rejects when countries.length != countriescount", () => {
    expect(looksLikeState({ ...validState, countriescount: 5 })).toBe(false);
  });

  test("rejects when tilescount is missing", () => {
    const { tilescount: _omit, ...rest } = validState;
    expect(looksLikeState(rest)).toBe(false);
  });
});

// ======================= sseFormat =======================

describe("sseFormat", () => {
  test("formats as a single SSE data line", () => {
    const ev = { type: "turnStarted", turn: 3 } as const;
    expect(sseFormat(ev)).toBe('data: {"type":"turnStarted","turn":3}\n\n');
  });

  test("preserves event shape through JSON", () => {
    const ev = {
      type: "participants",
      participants: ["a", "b"],
      host: "a",
      afk: ["b"],
    } as const;
    const out = sseFormat(ev);
    expect(out.startsWith("data: ")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(true);
    expect(JSON.parse(out.slice(6, -2))).toEqual(ev);
  });
});

// ======================= Lobby logic =======================

function makeTestLobby(): Lobby {
  return {
    code: "AAAAAA",
    participants: new Map([
      ["alice", new Set()],
      ["bob", new Set()],
    ]),
    reaper: null,
    mapBuffer: null,
    mapVersion: 0,
    host: "alice",
    started: true,
    history: [],
    historyOrders: [],
    movementStates: [],
    renames: new Map(),
    currentTurn: 0,
    ordersByUser: new Map(),
    ready: new Set(),
    resolving: false,
    gameOver: false,
    countriesByUser: new Map(),
    playersByCountryIdx: new Map(),
    afk: new Set(),
  };
}

describe("checkAllReady", () => {
  test("all non-AFK ready → resolving=true", () => {
    const l = makeTestLobby();
    l.ready.add("alice");
    l.ready.add("bob");
    checkAllReady(l);
    expect(l.resolving).toBe(true);
  });

  test("some not ready → resolving stays false", () => {
    const l = makeTestLobby();
    l.ready.add("alice");
    checkAllReady(l);
    expect(l.resolving).toBe(false);
  });

  test("AFK player doesn't block", () => {
    const l = makeTestLobby();
    l.ready.add("alice");
    l.afk.add("bob");
    checkAllReady(l);
    expect(l.resolving).toBe(true);
  });

  test("not started → no-op", () => {
    const l = makeTestLobby();
    l.started = false;
    l.ready.add("alice");
    l.ready.add("bob");
    checkAllReady(l);
    expect(l.resolving).toBe(false);
  });

  test("already resolving → does not flip state", () => {
    const l = makeTestLobby();
    l.resolving = true;
    l.ready.add("alice");
    l.ready.add("bob");
    checkAllReady(l);
    expect(l.resolving).toBe(true);
  });

  test("gameOver → no-op", () => {
    const l = makeTestLobby();
    l.gameOver = true;
    l.ready.add("alice");
    l.ready.add("bob");
    checkAllReady(l);
    expect(l.resolving).toBe(false);
  });

  test("empty participants → no-op", () => {
    const l = makeTestLobby();
    l.participants.clear();
    checkAllReady(l);
    expect(l.resolving).toBe(false);
  });
});

describe("isLobbyMember", () => {
  test("checks participants before start", () => {
    const l = makeTestLobby();
    l.started = false;
    expect(isLobbyMember(l, "alice")).toBe(true);
    expect(isLobbyMember(l, "carol")).toBe(false);
  });

  test("after start, also checks playersByCountryIdx", () => {
    const l = makeTestLobby();
    l.started = true;
    l.playersByCountryIdx.set(0, "alice");
    l.participants.delete("alice");
    // alice отключилась от SSE, но страна за ней закреплена
    expect(isLobbyMember(l, "alice")).toBe(true);
    expect(isLobbyMember(l, "carol")).toBe(false);
  });
});