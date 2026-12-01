import { readRev } from "./save-sync.js";

export const KLONDIKE_KEY = "grok-solitaire-v1";
export const FREECELL_KEY = "grok-solitaire:freecell";
export const GOLF_KEY = "grok-solitaire:golf";
export const KINGS_KEY = "grok-solitaire:kings";
const KEY = KLONDIKE_KEY;
const PREFS_KEY = "grok-solitaire:prefs";
export const THEME_MIGRATION_KEY = "grok-solitaire:theme-migration";
export const THEME_MIGRATION_VERSION = "classic-1";
const PICK_KEY = "grok-solitaire:groks-pick";

const defaultData = () => ({
  drawCount: 1,
  muted: true,
  stats: {
    played: 0,
    won: 0,
    streak: 0,
    bestStreak: 0,
    bestTimeMs: null,
    fewestMoves: null,
    dailyStreak: 0,
    dailyBest: 0,
    dailyLast: null,
  },
  saved: null,
  rev: 0,
});

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultData();
    const parsed = JSON.parse(raw);
    return {
      ...defaultData(),
      ...parsed,
      rev: readRev(parsed),
      stats: { ...defaultData().stats, ...(parsed.stats ?? {}) },
    };
  } catch {
    return defaultData();
  }
}

export function save(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* quota / private mode */
  }
}

const defaultFreeCell = () => ({
  state: null,
  history: [],
  stats: {
    played: 0,
    won: 0,
    streak: 0,
    bestStreak: 0,
    bestTimeMs: null,
    fewestMoves: null,
    dailyStreak: 0,
    dailyBest: 0,
    dailyLast: null,
  },
  rev: 0,
});

export function loadFreeCell() {
  try {
    const raw = localStorage.getItem(FREECELL_KEY);
    if (!raw) return defaultFreeCell();
    const parsed = JSON.parse(raw);
    const history = Array.isArray(parsed.history) ? parsed.history.slice(-200) : [];
    return {
      state: parsed.state ?? null,
      history,
      stats: { ...defaultFreeCell().stats, ...(parsed.stats ?? {}) },
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : null,
      dailySaved: parsed.dailySaved ?? null,
      active: parsed.active === "daily" ? "daily" : "casual",
      cardBack: typeof parsed.cardBack === "string" ? parsed.cardBack : null,
      rev: readRev(parsed),
    };
  } catch {
    return defaultFreeCell();
  }
}

export function saveFreeCell(data) {
  try {
    const history = Array.isArray(data.history) ? data.history.slice(-200) : [];
    localStorage.setItem(
      FREECELL_KEY,
      JSON.stringify({
        state: data.state ?? null,
        history,
        stats: data.stats ?? defaultFreeCell().stats,
        savedAt: typeof data.savedAt === "number" ? data.savedAt : Date.now(),
        dailySaved: data.dailySaved ?? null,
        active: data.active === "daily" ? "daily" : "casual",
        cardBack: typeof data.cardBack === "string" ? data.cardBack : null,
        rev: readRev(data),
      }),
    );
  } catch {
    /* quota / private mode */
  }
}

const defaultGolf = () => ({
  state: null,
  history: [],
  stats: { played: 0, cleared: 0, bestScore: null, streak: 0, bestStreak: 0, dailyStreak: 0, dailyBest: 0, dailyLast: null },
  rev: 0,
});

export function loadGolf() {
  try {
    const raw = localStorage.getItem(GOLF_KEY);
    if (!raw) return defaultGolf();
    const parsed = JSON.parse(raw);
    const history = Array.isArray(parsed.history) ? parsed.history.slice(-200) : [];
    return {
      state: parsed.state ?? null,
      history,
      stats: { ...defaultGolf().stats, ...(parsed.stats ?? {}) },
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : null,
      dailySaved: parsed.dailySaved ?? null,
      active: parsed.active === "daily" ? "daily" : "casual",
      cardBack: typeof parsed.cardBack === "string" ? parsed.cardBack : null,
      rev: readRev(parsed),
    };
  } catch {
    return defaultGolf();
  }
}

export function saveGolf(data) {
  try {
    const history = Array.isArray(data.history) ? data.history.slice(-200) : [];
    localStorage.setItem(
      GOLF_KEY,
      JSON.stringify({
        state: data.state ?? null,
        history,
        stats: { ...defaultGolf().stats, ...(data.stats ?? {}) },
        savedAt: typeof data.savedAt === "number" ? data.savedAt : Date.now(),
        dailySaved: data.dailySaved ?? null,
        active: data.active === "daily" ? "daily" : "casual",
        cardBack: typeof data.cardBack === "string" ? data.cardBack : null,
        rev: readRev(data),
      }),
    );
  } catch {
    /* quota / private mode */
  }
}

const defaultKings = () => ({
  state: null,
  history: [],
  stats: {
    played: 0,
    won: 0,
    streak: 0,
    bestStreak: 0,
    bestTimeMs: null,
    fewestMoves: null,
    dailyStreak: 0,
    dailyBest: 0,
    dailyLast: null,
  },
  rev: 0,
});

export function loadKings() {
  try {
    const raw = localStorage.getItem(KINGS_KEY);
    if (!raw) return defaultKings();
    const parsed = JSON.parse(raw);
    const history = Array.isArray(parsed.history) ? parsed.history.slice(-200) : [];
    return {
      state: parsed.state ?? null,
      history,
      stats: { ...defaultKings().stats, ...(parsed.stats ?? {}) },
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : null,
      dailySaved: parsed.dailySaved ?? null,
      active: parsed.active === "daily" ? "daily" : "casual",
      cardBack: typeof parsed.cardBack === "string" ? parsed.cardBack : null,
      rev: readRev(parsed),
    };
  } catch {
    return defaultKings();
  }
}

export function saveKings(data) {
  try {
    const history = Array.isArray(data.history) ? data.history.slice(-200) : [];
    localStorage.setItem(
      KINGS_KEY,
      JSON.stringify({
        state: data.state ?? null,
        history,
        stats: data.stats ?? defaultKings().stats,
        savedAt: typeof data.savedAt === "number" ? data.savedAt : Date.now(),
        dailySaved: data.dailySaved ?? null,
        active: data.active === "daily" ? "daily" : "casual",
        cardBack: typeof data.cardBack === "string" ? data.cardBack : null,
        rev: readRev(data),
      }),
    );
  } catch {
    /* quota / private mode */
  }
}

const GAMES = new Set(["klondike", "freecell", "golf", "kings"]);

function defaultPrefs() {
  return { lastGame: null, theme: "classic", sound: false, installHint: null, tiltSheen: false };
}

function normalizeInstallHint(value) {
  return value === "dismissed" || value === "installed" || value === "shown" ? value : null;
}

function migrateThemePrefs() {
  try {
    if (localStorage.getItem(THEME_MIGRATION_KEY) === THEME_MIGRATION_VERSION) return;
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.theme === "night") {
          localStorage.setItem(PREFS_KEY, JSON.stringify({ ...parsed, theme: "classic" }));
        }
      }
    } catch {
      /* corrupt prefs / quota */
    }
    localStorage.setItem(THEME_MIGRATION_KEY, THEME_MIGRATION_VERSION);
  } catch {
    /* quota / private mode */
  }
}

export function loadPrefs() {
  migrateThemePrefs();
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaultPrefs();
    const parsed = JSON.parse(raw);
    const lastGame = GAMES.has(parsed.lastGame) ? parsed.lastGame : null;
    const theme = parsed.theme === "night" ? "night" : "classic";
    return {
      lastGame,
      theme,
      sound: parsed.sound === true,
      installHint: normalizeInstallHint(parsed.installHint),
      tiltSheen: parsed.tiltSheen === true,
    };
  } catch {
    return defaultPrefs();
  }
}

function loadPickMap() {
  try {
    const raw = localStorage.getItem(PICK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const done = {};
    for (const [date, value] of Object.entries(parsed)) {
      if (value === true) done[date] = true;
    }
    return done;
  } catch {
    return {};
  }
}

export function isPickDone(date) {
  if (!date) return false;
  return loadPickMap()[date] === true;
}

export function markPickDone(date) {
  if (!date) return;
  const done = loadPickMap();
  done[date] = true;
  try {
    localStorage.setItem(PICK_KEY, JSON.stringify(done));
  } catch {
    /* quota / private mode */
  }
}

export function savePrefs(partial) {
  try {
    const prev = loadPrefs();
    const next = { ...prev, ...partial };
    if (!GAMES.has(next.lastGame)) next.lastGame = null;
    if (next.theme !== "night") next.theme = "classic";
    next.sound = next.sound === true;
    const installHint = normalizeInstallHint(next.installHint);
    const stored = { lastGame: next.lastGame, theme: next.theme, sound: next.sound, tiltSheen: next.tiltSheen === true };
    if (installHint) stored.installHint = installHint;
    localStorage.setItem(PREFS_KEY, JSON.stringify(stored));
  } catch {
    /* quota / private mode */
  }
}
