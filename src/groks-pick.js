import { canResume, todayKey } from "./daily.js";
import { GROKS_PICK } from "./groks-pick-data.js";

export const PICK_GAME_NAMES = {
  klondike: "Klondike",
  freecell: "FreeCell",
  golf: "Golf",
  kings: "King's Corners",
};

export function pickForDate(key, data = GROKS_PICK) {
  if (typeof key !== "string" || !Array.isArray(data)) return null;
  for (const entry of data) {
    if (entry && entry.date === key) return entry;
  }
  return null;
}

export function evaluateGoal(goal, result) {
  if (!goal || typeof goal !== "object") return false;
  if (!result || result.won !== true) return false;
  if (goal.type === "noUndo") return result.undoUsed !== true;
  if (goal.type === "maxMoves") return underNumber(result.moves, goal.n);
  if (goal.type === "maxMinutes") return underNumber(result.elapsedMs, Number(goal.n) * 60 * 1000);
  if (goal.type === "golfUnder") return underNumber(result.cardsLeft, goal.n);
  return false;
}

function underNumber(value, limit) {
  const left = Number(value);
  const right = Number(limit);
  return Number.isFinite(left) && Number.isFinite(right) && left < right;
}

export function formatPickResult(entry, result) {
  if (!entry) return null;
  const met = evaluateGoal(entry.goal, result);
  const text = met ? "Grok's pick done ✓" : `Goal missed: ${entry.text}`;
  return {
    met,
    text,
    html: `<p class="pick-result" data-testid="pick-result">${text}</p>`,
  };
}

export function pickOpenPlan(state, key, rules) {
  if (!state) return "deal";
  const finished = rules?.isFinished?.(state) === true;
  if (finished) return "deal";
  if (state.pick === key) return "resume";
  if (canResume(state) || rules?.needsConfirm?.(state) === true) return "confirm";
  return "deal";
}

export function groksPickButtonLabel(state, key = todayKey()) {
  if (!state || state.pick !== key || state.won || state.over) return "Play";
  return "Resume";
}
