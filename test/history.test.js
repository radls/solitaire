import { describe, expect, it } from "vitest";
import {
  HISTORY_CAP,
  HISTORY_KEY,
  clearHistory,
  filterEntries,
  loadHistory,
  recordDealEnd,
  sortEntries,
  summarize,
} from "../src/history.js";

function memoryStorage(initial = {}, { failWrites = false, failReads = false } = {}) {
  const store = { ...initial };
  return {
    store,
    getItem(key) {
      if (failReads) throw new Error("denied");
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) {
      if (failWrites) throw new DOMException("quota", "QuotaExceededError");
      store[key] = String(value);
    },
    removeItem(key) {
      delete store[key];
    },
  };
}

let seq = 0;
function entry(over = {}) {
  seq += 1;
  return {
    id: `deal-${seq}`,
    at: new Date(Date.UTC(2026, 10, 1, 12, 0, seq)).toISOString(),
    game: "klondike",
    variant: "draw1",
    won: true,
    end: "win",
    timeMs: 60_000,
    moves: 100,
    score: null,
    daily: false,
    ...over,
  };
}

describe("history storage", () => {
  it("uses its own key", () => {
    expect(HISTORY_KEY).toBe("grok-solitaire:history");
  });

  it("starts empty and when storage throws", () => {
    expect(loadHistory(memoryStorage())).toEqual([]);
    expect(loadHistory(memoryStorage({}, { failReads: true }))).toEqual([]);
    expect(loadHistory(null)).toEqual([]);
  });

  it("round-trips an entry", () => {
    const s = memoryStorage();
    const e = entry();
    recordDealEnd(e, s);
    expect(loadHistory(s)).toEqual([e]);
  });

  it("falls back to empty on corrupt JSON, wrong shape and oversized storage", () => {
    expect(loadHistory(memoryStorage({ [HISTORY_KEY]: "{nope" }))).toEqual([]);
    expect(loadHistory(memoryStorage({ [HISTORY_KEY]: JSON.stringify({ a: 1 }) }))).toEqual([]);
    expect(loadHistory(memoryStorage({ [HISTORY_KEY]: "x".repeat(2_000_000) }))).toEqual([]);
    const huge = JSON.stringify(Array.from({ length: 20000 }, () => entry()));
    expect(loadHistory(memoryStorage({ [HISTORY_KEY]: huge }))).toEqual([]);
  });

  it("drops invalid rows and keeps valid ones, never crashing on odd values", () => {
    const good = entry();
    const raw = JSON.stringify([
      good,
      null,
      7,
      "x",
      { ...entry(), game: "chess" },
      { ...entry(), timeMs: -5 },
      { ...entry(), moves: "many" },
      { ...entry(), at: "not a date" },
      { ...entry(), id: "" },
    ]);
    expect(loadHistory(memoryStorage({ [HISTORY_KEY]: raw }))).toEqual([good]);
  });

  it("recovers from a corrupt store on the next record", () => {
    const s = memoryStorage({ [HISTORY_KEY]: "garbage" });
    const e = entry();
    recordDealEnd(e, s);
    expect(loadHistory(s)).toEqual([e]);
  });

  it("swallows quota and private-mode write failures", () => {
    const s = memoryStorage({}, { failWrites: true });
    expect(() => recordDealEnd(entry(), s)).not.toThrow();
    expect(() => clearHistory(s)).not.toThrow();
  });

  it("keeps only the last 200, dropping the oldest first", () => {
    const s = memoryStorage();
    const all = Array.from({ length: HISTORY_CAP + 15 }, () => entry());
    for (const e of all) recordDealEnd(e, s);
    const kept = loadHistory(s);
    expect(HISTORY_CAP).toBe(200);
    expect(kept).toHaveLength(200);
    expect(kept[0].id).toBe(all[15].id);
    expect(kept.at(-1).id).toBe(all.at(-1).id);
  });

  it("trims an over-cap stored list when it loads", () => {
    const rows = Array.from({ length: 230 }, () => entry());
    const s = memoryStorage({ [HISTORY_KEY]: JSON.stringify(rows) });
    const kept = loadHistory(s);
    expect(kept).toHaveLength(200);
    expect(kept[0].id).toBe(rows[30].id);
  });

  it("clears only the history key", () => {
    const s = memoryStorage({
      "grok-solitaire-v1": '{"stats":{"won":9}}',
      "grok-solitaire:freecell": "{}",
      "grok-solitaire:prefs": "{}",
    });
    recordDealEnd(entry(), s);
    clearHistory(s);
    expect(s.store[HISTORY_KEY]).toBeUndefined();
    expect(Object.keys(s.store).sort()).toEqual(["grok-solitaire-v1", "grok-solitaire:freecell", "grok-solitaire:prefs"]);
    expect(s.store["grok-solitaire-v1"]).toBe('{"stats":{"won":9}}');
    expect(loadHistory(s)).toEqual([]);
  });
});

describe("recordDealEnd upsert (one row per deal)", () => {
  it("does not log a 0-move deal", () => {
    const s = memoryStorage();
    recordDealEnd(entry({ moves: 0, won: false, end: "abandon" }), s);
    expect(loadHistory(s)).toEqual([]);
  });

  it("does not double-log the same deal", () => {
    const s = memoryStorage();
    const e = entry({ id: "same" });
    recordDealEnd(e, s);
    recordDealEnd({ ...e }, s);
    recordDealEnd({ ...e }, s);
    expect(loadHistory(s)).toHaveLength(1);
  });

  it("upgrades a left or stuck deal to a win in place, and a win is final", () => {
    const s = memoryStorage();
    recordDealEnd(entry({ id: "a", won: false, end: "abandon", moves: 12, timeMs: 20_000 }), s);
    recordDealEnd(entry({ id: "b" }), s);
    recordDealEnd(entry({ id: "a", won: true, end: "win", moves: 140, timeMs: 300_000 }), s);
    const rows = loadHistory(s);
    expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
    expect(rows.find((r) => r.id === "a")).toMatchObject({ won: true, end: "win", moves: 140 });
    recordDealEnd(entry({ id: "a", won: false, end: "abandon", moves: 141 }), s);
    expect(loadHistory(s).find((r) => r.id === "a")).toMatchObject({ won: true, end: "win", moves: 140 });
  });

  it("keeps stuck when the same deal is then left at the same move count", () => {
    const s = memoryStorage();
    recordDealEnd(entry({ id: "a", won: false, end: "stuck", moves: 40 }), s);
    recordDealEnd(entry({ id: "a", won: false, end: "abandon", moves: 40 }), s);
    expect(loadHistory(s)).toHaveLength(1);
    expect(loadHistory(s)[0].end).toBe("stuck");
  });

  it("updates a loss when the player undid and played on", () => {
    const s = memoryStorage();
    recordDealEnd(entry({ id: "a", won: false, end: "stuck", moves: 40 }), s);
    recordDealEnd(entry({ id: "a", won: false, end: "abandon", moves: 44, timeMs: 99_000 }), s);
    const rows = loadHistory(s);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ end: "abandon", moves: 44, timeMs: 99_000 });
  });
});

describe("sort, filter and summary", () => {
  const rows = [
    entry({ id: "w1", game: "klondike", timeMs: 90_000, moves: 120, at: "2026-11-01T10:00:00.000Z" }),
    entry({ id: "w2", game: "freecell", variant: null, timeMs: 45_000, moves: 80, at: "2026-11-02T10:00:00.000Z" }),
    entry({ id: "w3", game: "kings", variant: null, timeMs: 200_000, moves: 60, at: "2026-11-03T10:00:00.000Z" }),
    entry({ id: "l1", game: "golf", variant: null, won: false, end: "stuck", timeMs: 5_000, moves: 3, score: 12, at: "2026-11-04T10:00:00.000Z" }),
    entry({ id: "l2", game: "klondike", won: false, end: "abandon", timeMs: 400_000, moves: 300, at: "2026-11-05T10:00:00.000Z" }),
  ];
  const ids = (list) => list.map((r) => r.id);

  it("sorts newest first by default", () => {
    expect(ids(sortEntries(rows))).toEqual(["l2", "l1", "w3", "w2", "w1"]);
    expect(ids(sortEntries(rows, "newest"))).toEqual(["l2", "l1", "w3", "w2", "w1"]);
    expect(ids(sortEntries(rows, "bogus"))).toEqual(["l2", "l1", "w3", "w2", "w1"]);
  });

  it("sorts best and worst time with wins ahead of losses", () => {
    expect(ids(sortEntries(rows, "best-time"))).toEqual(["w2", "w1", "w3", "l1", "l2"]);
    expect(ids(sortEntries(rows, "worst-time"))).toEqual(["w3", "w1", "w2", "l2", "l1"]);
  });

  it("sorts fewest and most moves with wins ahead of losses", () => {
    expect(ids(sortEntries(rows, "fewest-moves"))).toEqual(["w3", "w2", "w1", "l1", "l2"]);
    expect(ids(sortEntries(rows, "most-moves"))).toEqual(["w1", "w2", "w3", "l2", "l1"]);
  });

  it("breaks ties newest first and never mutates its input", () => {
    const tied = [
      entry({ id: "old", timeMs: 10, at: "2026-11-01T00:00:00.000Z" }),
      entry({ id: "new", timeMs: 10, at: "2026-11-02T00:00:00.000Z" }),
    ];
    const copy = [...tied];
    expect(ids(sortEntries(tied, "best-time"))).toEqual(["new", "old"]);
    expect(tied).toEqual(copy);
  });

  it("filters by game and wins only", () => {
    expect(ids(filterEntries(rows, { game: "klondike" }))).toEqual(["w1", "l2"]);
    expect(ids(filterEntries(rows, { winsOnly: true }))).toEqual(["w1", "w2", "w3"]);
    expect(ids(filterEntries(rows, { game: "klondike", winsOnly: true }))).toEqual(["w1"]);
    expect(ids(filterEntries(rows, { game: "all" }))).toHaveLength(5);
    expect(ids(filterEntries(rows))).toHaveLength(5);
  });

  it("summarizes games, wins, best winning time and least winning moves", () => {
    expect(summarize(rows)).toEqual({ games: 5, wins: 3, bestTimeMs: 45_000, leastMoves: 60 });
    expect(summarize([])).toEqual({ games: 0, wins: 0, bestTimeMs: null, leastMoves: null });
    expect(summarize([rows[3]])).toEqual({ games: 1, wins: 0, bestTimeMs: null, leastMoves: null });
    expect(summarize(rows).leastMoves).not.toBe(3);
  });

  it("least moves follows the rows it is given, and a loss with fewer moves does not count", () => {
    expect(summarize(filterEntries(rows, { game: "klondike" })).leastMoves).toBe(120);
    expect(summarize(filterEntries(rows, { game: "freecell" })).leastMoves).toBe(80);
    expect(summarize(filterEntries(rows, { game: "golf", winsOnly: true })).leastMoves).toBe(null);
    expect(summarize(filterEntries(rows, { winsOnly: true })).leastMoves).toBe(60);
    expect(summarize(filterEntries(rows, { game: "kings" })).leastMoves).toBe(60);
  });
});

describe("two tabs share one history store", () => {
  it("keeps both deals when each tab writes a different id", () => {
    const shared = memoryStorage();
    recordDealEnd(entry({ id: "tab-a", moves: 30, at: "2026-11-02T00:00:00.000Z" }), shared);
    recordDealEnd(entry({ id: "tab-b", moves: 14, won: false, end: "abandon", at: "2026-11-02T01:00:00.000Z" }), shared);
    expect(loadHistory(shared).map((row) => row.id)).toEqual(["tab-a", "tab-b"]);
  });

  it("re-reads before writing so a row the other tab stored is kept, ordered by time", () => {
    const shared = memoryStorage();
    recordDealEnd(entry({ id: "tab-a", moves: 30, at: "2026-11-02T00:00:00.000Z" }), shared);
    const other = entry({ id: "tab-b", moves: 8, at: "2026-11-01T00:00:00.000Z" });
    const rows = JSON.parse(shared.getItem(HISTORY_KEY));
    rows.push(other);
    shared.setItem(HISTORY_KEY, JSON.stringify(rows));
    recordDealEnd(entry({ id: "tab-c", moves: 18, at: "2026-11-03T00:00:00.000Z" }), shared);
    expect(loadHistory(shared).map((row) => row.id)).toEqual(["tab-b", "tab-a", "tab-c"]);
  });

  it("does not let a later loss replace a win the other tab already stored", () => {
    const shared = memoryStorage();
    const win = entry({ id: "shared-deal", won: true, end: "win", moves: 40, timeMs: 80_000, at: "2026-11-02T00:00:00.000Z" });
    shared.setItem(HISTORY_KEY, JSON.stringify([win]));
    recordDealEnd(entry({
      id: "shared-deal", won: false, end: "abandon", moves: 44, timeMs: 90_000, at: "2026-11-02T01:00:00.000Z",
    }), shared);
    expect(loadHistory(shared)[0]).toMatchObject({ id: "shared-deal", won: true, end: "win", moves: 40 });
  });

  it("lets a later win replace a loss the other tab stored for the same deal", () => {
    const shared = memoryStorage();
    shared.setItem(HISTORY_KEY, JSON.stringify([
      entry({ id: "shared-deal", won: false, end: "stuck", moves: 12, at: "2026-11-01T00:00:00.000Z" }),
    ]));
    recordDealEnd(entry({ id: "shared-deal", won: true, end: "win", moves: 48, at: "2026-11-01T02:00:00.000Z" }), shared);
    const rows = loadHistory(shared);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ won: true, end: "win", moves: 48 });
  });
});
