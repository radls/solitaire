import { describe, expect, it } from "vitest";
import { formatDuration, formatEntryDate, gameLabel, resultLabel, scoreLabel } from "../src/history-format.js";

const DASH = "\u2014";

describe("formatDuration", () => {
  it("uses an em dash for null and unusable values", () => {
    expect(formatDuration(null)).toBe(DASH);
    expect(formatDuration(undefined)).toBe(DASH);
    expect(formatDuration(Number.NaN)).toBe(DASH);
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe(DASH);
    expect(formatDuration(-1)).toBe(DASH);
  });

  it("formats minutes and seconds under an hour", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(999)).toBe("0:00");
    expect(formatDuration(1000)).toBe("0:01");
    expect(formatDuration(59_000)).toBe("0:59");
    expect(formatDuration(60_000)).toBe("1:00");
    expect(formatDuration(90_000)).toBe("1:30");
    expect(formatDuration(3_599_000)).toBe("59:59");
  });

  it("formats hours once the duration reaches an hour", () => {
    expect(formatDuration(3_600_000)).toBe("1:00:00");
    expect(formatDuration(3_661_000)).toBe("1:01:01");
    expect(formatDuration(10 * 3_600_000 + 5 * 60_000 + 9_000)).toBe("10:05:09");
  });
});

describe("formatEntryDate", () => {
  it("formats a short date with the year in the requested zone", () => {
    const iso = "2026-11-26T18:43:00.000Z";
    const text = formatEntryDate(iso, "en-US", "America/New_York").replace(/\u202f/g, " ");
    expect(text).toBe("Nov 26, 2026, 1:43 PM");
    const utc = formatEntryDate(iso, "en-US", "UTC").replace(/\u202f/g, " ");
    expect(utc).toBe("Nov 26, 2026, 6:43 PM");
  });

  it("returns an em dash for a bad timestamp", () => {
    expect(formatEntryDate("not-a-date", "en-US", "UTC")).toBe(DASH);
    expect(formatEntryDate("", "en-US")).toBe(DASH);
  });
});

describe("gameLabel", () => {
  it("names each game, with Klondike draw counts", () => {
    expect(gameLabel({ game: "klondike", variant: "draw3" })).toBe("Klondike · Draw 3");
    expect(gameLabel({ game: "klondike", variant: "draw1" })).toBe("Klondike · Draw 1");
    expect(gameLabel({ game: "klondike", variant: null })).toBe("Klondike");
    expect(gameLabel({ game: "freecell" })).toBe("FreeCell");
    expect(gameLabel({ game: "golf" })).toBe("Golf");
    expect(gameLabel({ game: "kings" })).toBe("Kings");
    expect(gameLabel(null)).toBe("");
  });
});

describe("resultLabel", () => {
  it("maps the three endings", () => {
    expect(resultLabel({ end: "win", won: true })).toBe("Won");
    expect(resultLabel({ end: "stuck", won: false })).toBe("No moves");
    expect(resultLabel({ end: "abandon", won: false })).toBe("Left");
  });
});

describe("scoreLabel", () => {
  it("shows a Golf score and nothing for other games", () => {
    expect(scoreLabel({ game: "golf", score: 12 })).toBe("Score 12");
    expect(scoreLabel({ game: "golf", score: -2 })).toBe("Score -2");
    expect(scoreLabel({ game: "golf", score: 0 })).toBe("Score 0");
    expect(scoreLabel({ game: "golf", score: null })).toBe("");
    expect(scoreLabel({ game: "klondike", score: 12 })).toBe("");
    expect(scoreLabel({ game: "freecell", score: 4 })).toBe("");
    expect(scoreLabel({ game: "kings", score: 1 })).toBe("");
  });
});
