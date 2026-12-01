import { describe, expect, it } from "vitest";
import { HISTORY_KEY, loadHistory } from "../src/history.js";
import { createDealTracker, stampNewDeal } from "../src/history-tracker.js";

function memoryStorage(initial = {}) {
  const store = { ...initial };
  return {
    store,
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
}

function klondike(over = {}) {
  return { drawCount: 3, moves: 0, won: false, startedAt: 0, pausedAt: 0, wonAt: null, ...over };
}

function setup(game = "klondike") {
  const storage = memoryStorage();
  let now = Date.UTC(2026, 10, 26, 18, 0, 0);
  const tracker = createDealTracker({ game, storage, now: () => now });
  return { storage, tracker, tick: (ms) => (now += ms), rows: () => loadHistory(storage) };
}

describe("deal tracker", () => {
  it("stamps ids that differ per deal", () => {
    const a = stampNewDeal(klondike());
    const b = stampNewDeal(klondike());
    expect(a.dealId).toBeTruthy();
    expect(a.dealId).not.toBe(b.dealId);
  });

  it("logs nothing for a deal with no moves, even when abandoned", () => {
    const { tracker, rows } = setup();
    const a = stampNewDeal(klondike());
    tracker.observe(a);
    tracker.observe(stampNewDeal(klondike()));
    tracker.leave();
    expect(rows()).toEqual([]);
  });

  it("logs a win once with time, moves, variant and ISO date", () => {
    const { tracker, rows, tick } = setup();
    const s = stampNewDeal(klondike({ startedAt: Date.UTC(2026, 10, 26, 17, 58, 0) }));
    tracker.observe(s);
    tick(0);
    Object.assign(s, { moves: 87, won: true, wonAt: Date.UTC(2026, 10, 26, 17, 59, 30) });
    tracker.observe(s);
    tracker.observe(s);
    tracker.leave();
    const list = rows();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ game: "klondike", variant: "draw3", won: true, end: "win", moves: 87, timeMs: 90_000, daily: false, score: null });
    expect(new Date(list[0].at).toISOString()).toBe(list[0].at);
  });

  it("logs an abandoned deal when a new deal replaces it, once", () => {
    const { tracker, rows } = setup();
    const a = stampNewDeal(klondike({ moves: 5, startedAt: 1 }));
    tracker.observe(a);
    const b = stampNewDeal(klondike());
    tracker.observe(b);
    tracker.observe(b);
    tracker.leave();
    const list = rows();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ won: false, end: "abandon", moves: 5 });
  });

  it("logs an abandon when leaving the game with moves, not without", () => {
    const first = setup();
    first.tracker.observe(stampNewDeal(klondike({ moves: 2, startedAt: 1 })));
    first.tracker.leave();
    expect(first.rows()).toHaveLength(1);
    const second = setup();
    second.tracker.observe(stampNewDeal(klondike()));
    second.tracker.leave();
    expect(second.rows()).toEqual([]);
  });

  it("does not double-log undo, redo of a state, or a resumed deal finished later", () => {
    const { storage, tracker, rows } = setup();
    const a = stampNewDeal(klondike({ moves: 9, startedAt: 1 }));
    tracker.observe(a);
    const undone = structuredClone({ ...a, moves: 8 });
    tracker.observe(undone);
    tracker.leave();
    expect(rows()).toHaveLength(1);

    // reload and resume the same deal, then win it
    const again = createDealTracker({ game: "klondike", storage, now: () => 0 });
    const resumed = structuredClone(a);
    again.observe(resumed);
    expect(rows()).toHaveLength(1);
    Object.assign(resumed, { moves: 120, won: true, wonAt: 90_000, startedAt: 1 });
    again.observe(resumed);
    const list = rows();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ won: true, moves: 120 });
  });

  it("does not log a restored finished deal again after reload", () => {
    const storage = memoryStorage();
    const won = stampNewDeal(klondike({ moves: 60, won: true, startedAt: 1, wonAt: 61_001 }));
    const t = createDealTracker({ game: "klondike", storage, now: () => 0 });
    t.observe(won);
    expect(loadHistory(storage)).toEqual([]);
    expect(storage.store[HISTORY_KEY]).toBeUndefined();
  });

  it("gives undo snapshots without an id the live deal's id", () => {
    const { tracker, rows } = setup();
    const live = klondike({ moves: 4, startedAt: 1 });
    tracker.observe(live);
    const id = live.dealId;
    const legacySnapshot = klondike({ moves: 3, startedAt: 1 });
    tracker.observe(legacySnapshot);
    expect(legacySnapshot.dealId).toBe(id);
    tracker.leave();
    expect(rows()).toHaveLength(1);
  });

  it("stuck is logged as a loss and kept when the player then starts a new deal", () => {
    const { tracker, rows } = setup();
    const a = stampNewDeal(klondike({ moves: 30, startedAt: 1 }));
    tracker.observe(a);
    a.moves = 31;
    tracker.observe(a);
    tracker.stuck(a);
    tracker.stuck(a);
    tracker.observe(stampNewDeal(klondike()));
    const list = rows();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ won: false, end: "stuck", moves: 31 });
  });

  it("does not log a restored stuck board again when stuck() is re-declared on mount", () => {
    const { tracker, rows } = setup();
    const a = stampNewDeal(klondike({ moves: 31, startedAt: 1 }));
    tracker.observe(a);
    tracker.stuck(a);
    expect(rows()).toEqual([]);
  });

  it("marks daily deals", () => {
    const { tracker, rows } = setup();
    tracker.observe(stampNewDeal(klondike({ moves: 3, startedAt: 1, daily: "2026-11-26" })));
    tracker.leave();
    expect(rows()[0].daily).toBe(true);
  });

  it("FreeCell and Kings have no variant; Kings stuck is a loss", () => {
    const fc = setup("freecell");
    const s = stampNewDeal({ dealNumber: 9, moves: 20, won: true, startedAt: 1, wonAt: 1001 });
    fc.tracker.observe(stampNewDeal({ dealNumber: 1, moves: 0 }));
    fc.tracker.observe(s);
    expect(fc.rows()[0]).toMatchObject({ game: "freecell", variant: null, won: true });
    const ks = setup("kings");
    const k = stampNewDeal({ moves: 14, stuck: true, won: false, startedAt: 1 });
    ks.tracker.observe(stampNewDeal({ moves: 0 }));
    ks.tracker.observe(k);
    expect(ks.rows()[0]).toMatchObject({ game: "kings", won: false, end: "stuck" });
  });

  it("rebase adopts a deal without a row, and a later win writes one", () => {
    const { tracker, rows } = setup();
    const local = stampNewDeal(klondike({ moves: 4, startedAt: 1 }));
    tracker.observe(local);
    const remote = stampNewDeal(klondike({ moves: 9, startedAt: 1 }));
    tracker.rebase(remote);
    tracker.rebase(remote);
    expect(rows()).toEqual([]);
    remote.moves = 12;
    remote.won = true;
    remote.wonAt = 50_000;
    tracker.observe(remote);
    tracker.observe(remote);
    const list = rows();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: remote.dealId, won: true, end: "win", moves: 12 });
  });

  it("rebase drops the replaced board without logging it", () => {
    const { tracker, rows } = setup();
    const local = stampNewDeal(klondike({ moves: 6, startedAt: 1 }));
    tracker.observe(local);
    tracker.rebase(null);
    tracker.leave();
    expect(rows()).toEqual([]);
  });

  it("Golf: cleared round is a win, other over is a loss, both carry the score", () => {
    const gs = setup("golf");
    gs.tracker.observe(stampNewDeal({ moves: 0, columns: [[1]], stock: [], waste: [] }));
    const cleared = stampNewDeal({ moves: 30, over: true, columns: [[], [], []], stock: [1, 2], waste: [], startedAt: 1 });
    gs.tracker.observe(cleared);
    expect(gs.rows()[0]).toMatchObject({ game: "golf", won: true, score: -2 });
    const lose = stampNewDeal({
      moves: 20,
      over: true,
      columns: [[{ rank: 5 }], [{ rank: 9 }], []],
      stock: [],
      waste: [{ rank: 13 }],
      startedAt: 1,
    });
    gs.tracker.observe(lose);
    const rows = gs.rows();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => !r.won)).toMatchObject({ end: "stuck", score: 2 });
  });
});
