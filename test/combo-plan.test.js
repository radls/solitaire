import { describe, expect, it } from "vitest";
import {
  BEDTIME_SCALE,
  BOARD_CLEAR_WORD,
  COMBO_MIN_COUNT,
  NARROW_SHAKE_CAP_MS,
  NARROW_SHAKE_CAP_PX,
  SHAKE_CAP_MS,
  SHAKE_CAP_PX,
  TIERS,
  comboPlan,
  comboTier,
} from "../src/combo-plan.js";

const BOUNDS = [
  [3, "nice", "Nice"],
  [4, "stacked", "Stacked"],
  [5, "stacked", "Stacked"],
  [6, "amazing", "Amazing"],
  [8, "amazing", "Amazing"],
  [9, "unstoppable", "Unstoppable"],
  [12, "legendary", "Legendary"],
  [20, "mythic", "Mythic"],
  [52, "mythic", "Mythic"],
];

function plan(count, extra = {}) {
  return comboPlan({ count, ...extra });
}

describe("comboTier", () => {
  it("is null below 3 and names every boundary", () => {
    expect(COMBO_MIN_COUNT).toBe(3);
    for (const n of [0, 1, 2, -4, NaN]) expect(comboTier(n)).toBe(null);
    for (const [count, tier] of BOUNDS) expect(comboTier(count)).toBe(tier);
    expect(comboTier(200)).toBe("mythic");
  });
});

describe("comboPlan", () => {
  it("shows nothing below 3", () => {
    for (const count of [0, 1, 2]) {
      const quiet = plan(count, { boardClear: true });
      expect(quiet.show).toBe(false);
      expect(quiet.tier).toBe(null);
      expect(quiet.word).toBe("");
      expect(quiet.label).toBe("");
      expect(quiet.shake).toEqual({ amplitudePx: 0, durationMs: 0, enabled: false });
      expect(quiet.boardClear).toBe(true);
    }
  });

  it("uses the tier word and puts the count in the label", () => {
    for (const [count, tier, word] of BOUNDS) {
      const row = plan(count);
      expect(row.show).toBe(true);
      expect(row.tier).toBe(tier);
      expect(row.word).toBe(word);
      expect(row.label).toBe(`${word} x${count}`);
      expect(row.label).toContain(String(count));
      expect(row.boardClear).toBe(false);
      expect(row.shake.enabled).toBe(true);
    }
    expect(TIERS.map((tier) => tier.word)).toEqual([
      "Nice", "Stacked", "Amazing", "Unstoppable", "Legendary", "Mythic",
    ]);
  });

  it("steps amplitude and duration up, and never past the cap", () => {
    let prevAmp = 0;
    let prevMs = 0;
    for (let count = 3; count <= 200; count++) {
      for (const narrow of [false, true]) {
        const row = plan(count, { narrow });
        const ampCap = narrow ? NARROW_SHAKE_CAP_PX : SHAKE_CAP_PX;
        const msCap = narrow ? NARROW_SHAKE_CAP_MS : SHAKE_CAP_MS;
        expect(row.shake.amplitudePx).toBeGreaterThan(0);
        expect(row.shake.durationMs).toBeGreaterThan(0);
        expect(row.shake.amplitudePx).toBeLessThanOrEqual(ampCap);
        expect(row.shake.durationMs).toBeLessThanOrEqual(msCap);
        expect(row.shake.amplitudePx).toBeLessThanOrEqual(SHAKE_CAP_PX);
        expect(row.shake.durationMs).toBeLessThanOrEqual(SHAKE_CAP_MS);
        if (!narrow) {
          expect(row.shake.amplitudePx).toBeGreaterThanOrEqual(prevAmp);
          expect(row.shake.durationMs).toBeGreaterThanOrEqual(prevMs);
          prevAmp = row.shake.amplitudePx;
          prevMs = row.shake.durationMs;
        }
      }
    }
    const wide = plan(12);
    const narrow = plan(12, { narrow: true });
    expect(narrow.shake.amplitudePx).toBeLessThanOrEqual(wide.shake.amplitudePx);
    expect(narrow.shake.durationMs).toBeLessThanOrEqual(wide.shake.durationMs);
  });

  it("keeps the word and zeroes the shake when motion is reduced", () => {
    for (const count of [3, 8, 20, 52]) {
      const row = plan(count, { reduce: true, boardClear: count === 52, bedtime: true, narrow: true });
      expect(row.show).toBe(true);
      expect(row.word.length).toBeGreaterThan(0);
      expect(row.label).toContain(String(count));
      expect(row.shake).toEqual({ amplitudePx: 0, durationMs: 0, enabled: false });
    }
  });

  it("makes bedtime gentler than classic", () => {
    expect(BEDTIME_SCALE).toBeCloseTo(1 / 3);
    for (let count = 3; count <= 52; count++) {
      for (const narrow of [false, true]) {
        for (const boardClear of [false, true]) {
          const classic = plan(count, { narrow, boardClear });
          const bed = plan(count, { narrow, boardClear, bedtime: true });
          expect(bed.show).toBe(true);
          expect(bed.word).toBe(classic.word);
          expect(bed.shake.enabled).toBe(true);
          expect(bed.shake.amplitudePx).toBeLessThan(classic.shake.amplitudePx);
          expect(bed.shake.durationMs).toBeLessThan(classic.shake.durationMs);
          expect(bed.shake.amplitudePx).toBeLessThanOrEqual(SHAKE_CAP_PX);
        }
      }
    }
  });

  it("gives a board clear a distinct word and a stronger shake", () => {
    for (let count = 3; count <= 52; count++) {
      for (const narrow of [false, true]) {
        const plain = plan(count, { narrow });
        const clear = plan(count, { narrow, boardClear: true });
        expect(clear.boardClear).toBe(true);
        expect(clear.word).toBe(BOARD_CLEAR_WORD);
        expect(clear.word).not.toBe(plain.word);
        expect(clear.label).toBe(`${BOARD_CLEAR_WORD} x${count}`);
        expect(clear.tier).toBe(plain.tier);
        expect(clear.shake.amplitudePx).toBeGreaterThan(plain.shake.amplitudePx);
        expect(clear.shake.durationMs).toBeGreaterThan(plain.shake.durationMs);
        expect(clear.shake.amplitudePx).toBeLessThanOrEqual(narrow ? NARROW_SHAKE_CAP_PX : SHAKE_CAP_PX);
        expect(clear.shake.durationMs).toBeLessThanOrEqual(narrow ? NARROW_SHAKE_CAP_MS : SHAKE_CAP_MS);
      }
    }
  });
});
