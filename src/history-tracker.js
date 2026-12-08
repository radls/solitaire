import { elapsed } from "./game/clock.js";
import { isCleared, score as golfScore } from "./game/golf.js";
import { recordDealEnd } from "./history.js";

function randomId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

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
  let cur = null;
  let baseline = true;
  let restored = null;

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
    }
  }

  function leaveDeal(state) {
    if (!state || rules.won(state)) return;
    write(state, rules.lost(state) ? "stuck" : "abandon");
  }

  return {
    observe(state) {
      if (!state || typeof state !== "object") return;
      if (!state.dealId) state.dealId = cur?.id ?? randomId();
      if (cur && cur.id !== state.dealId) leaveDeal(cur.state);
      cur = { id: state.dealId, state };
      const first = baseline;
      baseline = false;
      if (first) {
        restored = { id: state.dealId, moves: state.moves };
        return;
      }
      if (rules.won(state)) write(state, "win");
      else if (rules.lost(state)) write(state, "stuck");
    },
    stuck(state) {
      if (!state || rules.won(state)) return;
      if (!state.dealId) state.dealId = cur?.id ?? randomId();
      if (restored && restored.id === state.dealId && restored.moves === state.moves) return;
      write(state, "stuck");
    },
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
    leave(state) {
      leaveDeal(state ?? cur?.state);
      cur = null;
    },
  };
}
