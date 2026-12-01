/**
 * Watches one game's live deal and writes it to the local history.
 *
 * "Finished" means the same thing for every game:
 *   - win: the deal is won.
 *   - stuck: the game declares no moves left (Klondike, Golf, Kings).
 *   - abandon: the player starts another deal, or leaves the game, after at
 *     least one move.
 * A deal with no moves is never logged. Each deal carries a stable `dealId`
 * in its state, and the history keeps one row per id, so undo, replay,
 * resuming a parked deal, and reload cannot log it twice.
 */
import { elapsed } from "./game/clock.js";
import { isCleared, score as golfScore } from "./game/golf.js";
import { recordDealEnd } from "./history.js";

function randomId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Give a freshly dealt state its id. Call this where a new deal replaces the old one. */
export function stampNewDeal(state) {
  if (state && typeof state === "object") state.dealId = randomId();
  return state;
}

const RULES = {
  klondike: {
    won: (s) => !!s.won,
    lost: () => false,
    variant: (s) => (Number(s.drawCount) === 3 ? "draw3" : "draw1"),
    score: () => null,
  },
  freecell: {
    won: (s) => !!s.won,
    lost: () => false,
    variant: () => null,
    score: () => null,
  },
  golf: {
    won: (s) => !!s.over && isCleared(s),
    lost: (s) => !!s.over && !isCleared(s),
    variant: () => null,
    score: (s) => (Array.isArray(s.columns) && Array.isArray(s.stock) ? golfScore(s) : null),
  },
  kings: {
    won: (s) => !!s.won,
    lost: (s) => !!s.stuck && !s.won,
    variant: () => null,
    score: () => null,
  },
};

export function createDealTracker({ game, storage, now = Date.now } = {}) {
  const rules = RULES[game];
  if (!rules) throw new Error(`history: unknown game "${game}"`);
  let cur = null; // { id, state } for the deal on the table
  let baseline = true; // the first state seen is a restore, not a new ending
  let restored = null; // { id, moves } of that restored deal

  function write(state, end) {
    if (!state?.dealId || !(state.moves >= 1)) return;
    const won = end === "win";
    const stamp = now();
    const endAt = won && state.wonAt ? state.wonAt : stamp;
    try {
      recordDealEnd(
        {
          id: state.dealId,
          at: new Date(stamp).toISOString(),
          game,
          variant: rules.variant(state),
          won,
          end,
          timeMs: elapsed(state, endAt),
          moves: state.moves,
          score: rules.score(state),
          daily: !!state.daily,
        },
        storage,
      );
    } catch {
      /* history must never break play */
    }
  }

  function leaveDeal(state) {
    if (!state || rules.won(state)) return;
    write(state, rules.lost(state) ? "stuck" : "abandon");
  }

  return {
    /** Call from the game's persist(), before it saves, with the live state. */
    observe(state) {
      if (!state || typeof state !== "object") return;
      if (!state.dealId) state.dealId = cur?.id ?? randomId();
      if (cur && cur.id !== state.dealId) leaveDeal(cur.state);
      cur = { id: state.dealId, state };
      const first = baseline;
      baseline = false;
      if (first) {
        restored = { id: state.dealId, moves: state.moves };
        return; // a restored deal was logged (or not) when it ended
      }
      if (rules.won(state)) write(state, "win");
      else if (rules.lost(state)) write(state, "stuck");
    },
    /** Klondike computes "no moves left" itself; it tells us here. */
    stuck(state) {
      if (!state || rules.won(state)) return;
      if (!state.dealId) state.dealId = cur?.id ?? randomId();
      if (restored && restored.id === state.dealId && restored.moves === state.moves) return;
      write(state, "stuck");
    },
    /**
     * Adopt another instance's board as the baseline.
     * Writes no row for that deal and no row for the board it replaces.
     * The instance that played the moves logs them. A later win still records one row.
     */
    rebase(state) {
      if (!state || typeof state !== "object") {
        cur = null;
        baseline = false;
        restored = null;
        return;
      }
      if (!state.dealId) state.dealId = randomId();
      cur = { id: state.dealId, state };
      baseline = false;
      restored = { id: state.dealId, moves: state.moves };
    },
    /** Call when the game unmounts. Logs the live deal if it was left mid-play. */
    leave(state) {
      leaveDeal(state ?? cur?.state);
      cur = null;
    },
  };
}
