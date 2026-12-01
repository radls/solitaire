/**
 * Display strings for one history row. No DOM, no storage, no network.
 */

const DASH = "\u2014";

/** m:ss, or h:mm:ss once the clock reaches an hour. Null and bad values are an em dash. */
export function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return DASH;
  const total = Math.floor(ms / 1000);
  const seconds = total % 60;
  const minutes = Math.floor(total / 60);
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const mm = minutes % 60;
    return `${hours}:${String(mm).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Local stamp with the year, e.g. "Nov 26, 2026, 1:43 PM".
 * `locale` and `tz` are optional and passed straight to Intl.
 */
export function formatEntryDate(iso, locale, tz) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  const options = { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" };
  if (tz) options.timeZone = tz;
  return new Intl.DateTimeFormat(locale, options).format(date);
}

/** "Klondike · Draw 3", "Klondike · Draw 1", "FreeCell", "Golf", "Kings". */
export function gameLabel(entry) {
  const game = entry?.game;
  if (game === "klondike") {
    if (entry.variant === "draw3") return "Klondike · Draw 3";
    if (entry.variant === "draw1") return "Klondike · Draw 1";
    return "Klondike";
  }
  if (game === "freecell") return "FreeCell";
  if (game === "golf") return "Golf";
  if (game === "kings") return "Kings";
  return "";
}

/** "Won", "No moves", or "Left". */
export function resultLabel(entry) {
  const end = entry?.end;
  if (end === "win") return "Won";
  if (end === "stuck") return "No moves";
  if (end === "abandon") return "Left";
  return entry?.won ? "Won" : "Left";
}

/** Golf cards-left score, e.g. "Score 12". Every other game is blank. */
export function scoreLabel(entry) {
  if (entry?.game !== "golf") return "";
  if (typeof entry.score !== "number" || !Number.isFinite(entry.score)) return "";
  return `Score ${entry.score}`;
}
