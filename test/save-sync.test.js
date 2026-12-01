import { afterEach, describe, expect, it } from "vitest";
import { createSaveSync, nextRev, readRev } from "../src/save-sync.js";
import {
  FREECELL_KEY,
  GOLF_KEY,
  KLONDIKE_KEY,
  KINGS_KEY,
  load,
  loadFreeCell,
  loadGolf,
  loadKings,
  save,
  saveFreeCell,
  saveGolf,
  saveKings,
} from "../src/storage.js";

function memory() {
  const store = {};
  return {
    store,
    getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    setItem: (key, value) => {
      store[key] = String(value);
    },
    removeItem: (key) => {
      delete store[key];
    },
  };
}

describe("save revisions", () => {
  it("reads a missing rev as 0", () => {
    expect(readRev(undefined)).toBe(0);
    expect(readRev(null)).toBe(0);
    expect(readRev({})).toBe(0);
    expect(readRev({ rev: 0 })).toBe(0);
    expect(readRev({ rev: -3 })).toBe(0);
    expect(readRev({ rev: "12" })).toBe(0);
    expect(readRev({ rev: 12 })).toBe(12);
  });

  it("picks a monotonic rev when the clock jumps backwards", () => {
    expect(nextRev(1_000, 0, 0)).toBe(1_000);
    expect(nextRev(500, 1_000, 1_000)).toBe(1_001);
    expect(nextRev(5_000, 1_000, 4_000)).toBe(5_000);
    expect(nextRev(Number.NaN, 8, 9)).toBe(10);
  });

  it("detects a newer save and ignores an equal or older one", () => {
    const storage = memory();
    let now = 1_000;
    const mine = createSaveSync({ storage, key: "game", now: () => now });
    expect(mine.knownRev).toBe(0);
    expect(mine.isStale()).toBe(false);
    const rev = mine.claim();
    expect(rev).toBe(1_000);
    expect(mine.knownRev).toBe(1_000);
    storage.setItem("game", JSON.stringify({ rev, state: { moves: 1 } }));

    now = 500;
    const again = mine.claim();
    expect(again).toBe(1_001);
    storage.setItem("game", JSON.stringify({ rev: again }));

    const other = createSaveSync({ storage, key: "game", now: () => 2_000 });
    other.note(1_000);
    expect(other.isStale()).toBe(true);
    other.note(again);
    expect(other.isStale()).toBe(false);
    expect(other.claim()).toBe(2_000);
  });

  it("a legacy save with no rev is not newer than a fresh mount", () => {
    const storage = memory();
    storage.setItem("game", JSON.stringify({ state: { moves: 3 } }));
    const sync = createSaveSync({ storage, key: "game", now: () => 50 });
    sync.note(readRev(JSON.parse(storage.getItem("game"))));
    expect(sync.knownRev).toBe(0);
    expect(sync.isStale()).toBe(false);
    expect(sync.storedRev()).toBe(0);
    expect(sync.claim()).toBe(50);
  });
});

describe("loaders keep rev", () => {
  afterEach(() => {
    delete globalThis.localStorage;
  });

  it("round-trips rev and reads a v1.5.0 save as 0", () => {
    const store = {};
    globalThis.localStorage = {
      getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
      setItem: (key, value) => {
        store[key] = String(value);
      },
      removeItem: (key) => {
        delete store[key];
      },
    };
    store[KLONDIKE_KEY] = JSON.stringify({ drawCount: 1, muted: true, saved: { state: { moves: 2 } } });
    expect(load().rev).toBe(0);
    save({ ...load(), rev: 77, drawCount: 3 });
    expect(load().rev).toBe(77);
    expect(load().drawCount).toBe(3);

    store[FREECELL_KEY] = JSON.stringify({ state: { moves: 2, dealId: "a" }, history: [], savedAt: 5 });
    expect(loadFreeCell().rev).toBe(0);
    expect(loadFreeCell().state.moves).toBe(2);
    saveFreeCell({ ...loadFreeCell(), rev: 42 });
    expect(loadFreeCell().rev).toBe(42);
    expect(JSON.parse(store[FREECELL_KEY]).rev).toBe(42);

    store[GOLF_KEY] = JSON.stringify({ state: { moves: 1 }, history: [] });
    expect(loadGolf().rev).toBe(0);
    saveGolf({ ...loadGolf(), rev: 9 });
    expect(loadGolf().rev).toBe(9);

    store[KINGS_KEY] = JSON.stringify({ state: { moves: 4 }, history: [], cardBack: "lattice" });
    expect(loadKings().rev).toBe(0);
    expect(loadKings().cardBack).toBe("lattice");
    saveKings({ ...loadKings(), rev: 3 });
    expect(loadKings().rev).toBe(3);
    expect(loadKings().cardBack).toBe("lattice");
  });
});
