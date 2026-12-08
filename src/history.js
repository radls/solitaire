
export const HISTORY_KEY = "grok-solitaire:history";
export const HISTORY_CAP = 200;
// 200 rows are about 40 KB; a much larger blob is not this app's history.
const MAX_RAW_CHARS = 262144;

export const GAME_IDS = ["klondike", "freecell", "golf", "kings"];
const END_KINDS = ["win", "stuck", "abandon"];
const VARIANTS = ["draw1", "draw3"];

export const SORTS = ["newest", "best-time", "worst-time", "fewest-moves", "most-moves"];

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isCount(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

export function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { id, at, game, won } = raw;
  if (typeof id !== "string" || !id || id.length > 80) return null;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return null;
  if (!GAME_IDS.includes(game)) return null;
  if (!isCount(raw.timeMs) || !isCount(raw.moves)) return null;
  const didWin = won === true;
  let end = raw.end;
  if (!END_KINDS.includes(end)) end = didWin ? "win" : "abandon";
  if (didWin) end = "win";
  else if (end === "win") end = "abandon";
  return {
    id,
    at,
    game,
    variant: VARIANTS.includes(raw.variant) ? raw.variant : null,
    won: didWin,
    end,
    timeMs: Math.round(raw.timeMs),
    moves: Math.round(raw.moves),
    score: typeof raw.score === "number" && Number.isFinite(raw.score) ? raw.score : null,
    daily: raw.daily === true,
  };
}

export function loadHistory(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(HISTORY_KEY);
    if (!raw || raw.length > MAX_RAW_CHARS) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeEntry).filter(Boolean).slice(-HISTORY_CAP);
  } catch {
    return [];
  }
}

function saveHistory(entries, storage) {
  try {
    storage?.setItem(HISTORY_KEY, JSON.stringify(entries.slice(-HISTORY_CAP)));
  } catch {
  }
}

function byAt(a, b) {
  if (a.at < b.at) return -1;
  if (a.at > b.at) return 1;
  return 0;
}

function mergeEntry(entries, next) {
  const list = entries.slice();
  const index = list.findIndex((row) => row.id === next.id);
  if (index >= 0) {
    const prev = list[index];
    if (prev.won) return null;
    if (!next.won && prev.moves === next.moves) return null;
    list.splice(index, 1);
  }
  list.push(next);
  list.sort(byAt);
  return list.length > HISTORY_CAP ? list.slice(-HISTORY_CAP) : list;
}

export function recordDealEnd(candidate, storage = defaultStorage()) {
  const next = normalizeEntry(candidate);
  if (!next || next.moves < 1) return loadHistory(storage);
  const fresh = loadHistory(storage);
  const kept = mergeEntry(fresh, next);
  if (!kept) return fresh;
  saveHistory(kept, storage);
  return kept;
}

export function clearHistory(storage = defaultStorage()) {
  try {
    storage?.removeItem(HISTORY_KEY);
  } catch {
  }
}

const byNewest = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

function metricSort(key, dir) {
  return (a, b) => {
    if (a.won !== b.won) return a.won ? -1 : 1;
    const diff = (a[key] - b[key]) * dir;
    return diff || byNewest(a, b);
  };
}

export function sortEntries(entries, sort = "newest") {
// Reverse first so equal timestamps keep later rows newer.
  const list = [...entries].reverse();
  switch (sort) {
    case "best-time":
      return list.sort(metricSort("timeMs", 1));
    case "worst-time":
      return list.sort(metricSort("timeMs", -1));
    case "fewest-moves":
      return list.sort(metricSort("moves", 1));
    case "most-moves":
      return list.sort(metricSort("moves", -1));
    default:
      return list.sort(byNewest);
  }
}

export function filterEntries(entries, { game = "all", winsOnly = false } = {}) {
  return entries.filter((row) => (game === "all" || row.game === game) && (!winsOnly || row.won));
}

export function summarize(entries) {
  const wins = entries.filter((row) => row.won);
  const times = wins.map((row) => row.timeMs);
  const moves = wins.map((row) => row.moves);
  return {
    games: entries.length,
    wins: wins.length,
    bestTimeMs: times.length ? Math.min(...times) : null,
    leastMoves: moves.length ? Math.min(...moves) : null,
  };
}
