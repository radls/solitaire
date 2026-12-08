import { minimumScore } from "./game/golf.js";

function storedNumber(value, { allowNegative = false, minimum = null } = {}) {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (!allowNegative && n <= 0) return null;
  if (minimum != null && n < minimum) return minimum;
  return n;
}

export function judgeBest(previous, value, { allowNegative = false, minimum = null } = {}) {
  const n = storedNumber(value, { allowNegative, minimum });
  const prev = storedNumber(previous, { allowNegative, minimum });
  if (n == null) return { value: prev, improved: false };
  if (prev == null || n < prev) return { value: n, improved: true };
  return { value: prev, improved: false };
}

export function coerceStreak(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

export function bumpWinStreak(stats) {
  const streak = coerceStreak(stats?.streak) + 1;
  const bestStreak = Math.max(coerceStreak(stats?.bestStreak), streak);
  return { streak, bestStreak };
}

export function notePersonalBest(stats, { timeMs, moves, score } = {}) {
  const next = { ...(stats || {}) };
  const kinds = [];
  if (timeMs != null) {
    const judged = judgeBest(next.bestTimeMs ?? null, timeMs);
    next.bestTimeMs = judged.value;
    if (judged.improved) kinds.push("time");
  }
  if (moves != null) {
    const judged = judgeBest(next.fewestMoves ?? null, moves);
    next.fewestMoves = judged.value;
    if (judged.improved) kinds.push("moves");
  }
  if (score != null) {
    const judged = judgeBest(next.bestScore ?? null, score, { allowNegative: true, minimum: minimumScore() });
    next.bestScore = judged.value;
    if (judged.improved) kinds.push("score");
  }
  let note = "";
  if (kinds.length === 1 && kinds[0] === "time") note = "New best time";
  else if (kinds.length > 0) note = "New best";
  return { stats: next, note };
}

export function noteGolfRoundBest(stats, { score, cleared, daily } = {}) {
  if (!cleared && daily) return { stats: { ...(stats || {}) }, note: "" };
  return notePersonalBest(stats, { score });
}

export function personalBestHTML(note) {
  if (!note) return "";
  return `<p class="new-best" data-testid="new-best">${note}</p>`;
}
