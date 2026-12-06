/**
 * Combo plan for an auto-clear chain. Pure: no DOM.
 *
 * A chain is cards that already moved to foundations in one existing auto step
 * (Klondike Finish, FreeCell auto-play). Below 3 is not a combo.
 * Golf and King's Corners have no foundations and no multi-card auto-clear.
 * This module does not invent a chain for them. A later job can pass a real
 * count into comboPlan. Board-clear is only for a chain that already won.
 *
 * Classic shake steps up with the tier and never passes the caps below.
 * Narrow (<500px) scales the shake down, then applies the narrow caps.
 * Bedtime is one third of that shake, same idea as the win-effect budget.
 * Reduced motion keeps the word and zeroes the shake.
 * A board clear uses a distinct word and a stronger shake, still inside the cap.
 */

export const COMBO_MIN_COUNT = 3;

/** Inclusive lower bound. The highest matching row wins. */
export const TIERS = Object.freeze([
  Object.freeze({ id: "nice", min: 3, word: "Nice", amplitudePx: 2, durationMs: 260 }),
  Object.freeze({ id: "stacked", min: 4, word: "Stacked", amplitudePx: 3, durationMs: 340 }),
  Object.freeze({ id: "amazing", min: 6, word: "Amazing", amplitudePx: 4, durationMs: 420 }),
  Object.freeze({ id: "unstoppable", min: 9, word: "Unstoppable", amplitudePx: 4, durationMs: 500 }),
  Object.freeze({ id: "legendary", min: 12, word: "Legendary", amplitudePx: 5, durationMs: 580 }),
  Object.freeze({ id: "mythic", min: 20, word: "Mythic", amplitudePx: 5, durationMs: 620 }),
]);

/** Hard caps. A phone board stays readable inside about 6px and 700ms. */
export const SHAKE_CAP_PX = 6;
export const SHAKE_CAP_MS = 700;
export const NARROW_SHAKE_CAP_PX = 6;
export const NARROW_SHAKE_CAP_MS = 640;
export const NARROW_MAX_WIDTH = 500;

export const BOARD_CLEAR_WORD = "BOARD CLEAR";
export const BOARD_CLEAR_AMP_BONUS = 1;
export const BOARD_CLEAR_MS_BONUS = 80;

/** Bedtime matches the win effects: about one third of the classic shake. */
export const BEDTIME_SCALE = 1 / 3;
export const NARROW_AMP_SCALE = 0.85;
export const NARROW_MS_SCALE = 0.9;

const NONE = Object.freeze({ amplitudePx: 0, durationMs: 0, enabled: false });

function wholeCount(count) {
  const n = Math.floor(Number(count));
  return Number.isFinite(n) ? n : 0;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function tierRow(count) {
  const n = wholeCount(count);
  if (n < COMBO_MIN_COUNT) return null;
  let row = TIERS[0];
  for (const tier of TIERS) {
    if (n >= tier.min) row = tier;
  }
  return row;
}

/** Tier id, or null when the chain is too short to show. */
export function comboTier(count) {
  return tierRow(count)?.id ?? null;
}

function shakeFor(row, { boardClear, narrow, bedtime }) {
  let amplitudePx = row.amplitudePx;
  let durationMs = row.durationMs;
  if (boardClear) {
    amplitudePx += BOARD_CLEAR_AMP_BONUS;
    durationMs += BOARD_CLEAR_MS_BONUS;
  }
  if (narrow) {
    amplitudePx *= NARROW_AMP_SCALE;
    durationMs *= NARROW_MS_SCALE;
  }
  const ampCap = narrow ? NARROW_SHAKE_CAP_PX : SHAKE_CAP_PX;
  const msCap = narrow ? NARROW_SHAKE_CAP_MS : SHAKE_CAP_MS;
  amplitudePx = Math.min(ampCap, amplitudePx);
  durationMs = Math.min(msCap, durationMs);
  if (bedtime) {
    amplitudePx *= BEDTIME_SCALE;
    durationMs *= BEDTIME_SCALE;
  }
  amplitudePx = round2(amplitudePx);
  durationMs = Math.round(durationMs);
  if (amplitudePx <= 0 || durationMs <= 0) return { ...NONE };
  return { amplitudePx, durationMs, enabled: true };
}

export function comboPlan({
  count = 0,
  boardClear = false,
  reduce = false,
  bedtime = false,
  narrow = false,
} = {}) {
  const n = wholeCount(count);
  const clear = !!boardClear;
  const row = tierRow(n);
  if (!row) {
    return {
      show: false,
      tier: null,
      word: "",
      label: "",
      shake: { ...NONE },
      boardClear: clear,
    };
  }
  const word = clear ? BOARD_CLEAR_WORD : row.word;
  let shake = shakeFor(row, { boardClear: clear, narrow: !!narrow, bedtime: !!bedtime });
  if (reduce) shake = { ...NONE };
  return {
    show: true,
    tier: row.id,
    word,
    label: `${word} x${n}`,
    shake,
    boardClear: clear,
  };
}
