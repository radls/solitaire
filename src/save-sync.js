/**
 * Save revisions shared by every game.
 *
 * A game left in progress is stored in localStorage. Each save carries a
 * top-level `rev`. A mounted game remembers the rev it last read or wrote
 * (`knownRev`). Another instance has moved the save on when the stored rev
 * is greater than `knownRev`.
 *
 * A write stamps `rev = max(Date.now(), knownRev + 1, storedRev + 1)`, so the
 * number only moves forward, even when the clock jumps backwards. A save from
 * v1.5.0 has no `rev` and reads as 0, so it still loads and resumes.
 *
 * The play clock does not run while the app is away. The save's `savedAt`
 * freezes the elapsed time, and `restoreClock` (src/game/clock.js) starts the
 * clock again from that freeze when the game is shown. This module does not
 * move the clock.
 */

/** Revision on a saved record. Missing or unusable values are 0. */
export function readRev(record) {
  const value = record && typeof record === "object" ? record.rev : record;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Next revision for a write this instance is allowed to make. */
export function nextRev(now, knownRev, storedRev) {
  const stamp = typeof now === "number" && Number.isFinite(now) ? now : 0;
  const known = readRev({ rev: knownRev });
  const stored = readRev({ rev: storedRev });
  return Math.max(stamp, known + 1, stored + 1);
}

function readStored(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * One mounted game's view of a save key.
 * `storage` is anything with `getItem(key)` (localStorage, or a test double).
 */
export function createSaveSync({ storage = globalThis.localStorage, key, now = () => Date.now() } = {}) {
  let knownRev = 0;

  function storedRev() {
    return readRev(readStored(storage, key));
  }

  return {
    get knownRev() {
      return knownRev;
    },
    /** Remember a rev just read on mount or adopt. */
    note(rev) {
      knownRev = readRev({ rev });
    },
    storedRev,
    /** True when another instance wrote a newer rev since we last read or wrote. */
    isStale() {
      return storedRev() > knownRev;
    },
    /**
     * Revision to stamp on the next write. Remembers it as knownRev.
     * Call only when this instance is allowed to write.
     */
    claim() {
      const rev = nextRev(now(), knownRev, storedRev());
      knownRev = rev;
      return rev;
    },
  };
}
