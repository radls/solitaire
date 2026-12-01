/**
 * Win-effect plan. Pure: no DOM.
 * | win                          | kind      |
 * | reduce (any)                 | glow      |
 * | Grok's pick (any)            | both      |
 * | daily Klondike draw 3        | both      |
 * | daily (other / draw 1)       | fireworks |
 * | Klondike draw 3              | both      |
 * | Klondike draw 1              | confetti  |
 * | FreeCell                     | fireworks |
 * | Golf / King's Corners        | confetti  |
 * Pick beats daily. Reduce beats everything.
 * A daily deal is never a quieter kind than that same casual game.
 * Classic show: confetti 160 (narrow 80), bursts 12 (8), sparks 40 (28), crackle 12 (6), 6400ms, speed 1, bright.
 * Live particles are capped at 900 desktop and 450 narrow.
 * Bedtime is exactly one third of the calm baseline, then capped:
 *   confetti = min(30, round(calmConfetti / 3))
 *   bursts   = min(2, max(1, round(calmBursts / 3)))
 *   sparks   = min(16, round(calmSparks / 3))
 *   crackle  = 0
 * Calm baseline: confetti 90 (narrow 55), bursts 5 (4), sparks 36 (26).
 * That is confetti 30 (18), bursts 2 (1), sparks 12 (9), 4200ms, speed 0.5,
 * dim gold/amber/rose (L<=55%, a<=0.6).
 * Reduce zeroes confetti, bursts, sparks, crackle, and duration.
 */
const CLASSIC = ["#ff4d6d", "#ffd166", "#2ec27e", "#4cc9f0", "#f72585", "#ffe566", "#b388ff"];
const BEDTIME = [
  "hsla(42, 28%, 50%, 0.55)",
  "hsla(28, 30%, 48%, 0.5)",
  "hsla(350, 22%, 52%, 0.5)",
  "hsla(18, 26%, 46%, 0.48)",
  "hsla(8, 20%, 50%, 0.45)",
];

const SHOW = {
  confetti: 160,
  confettiNarrow: 80,
  bursts: 12,
  burstsNarrow: 8,
  sparks: 40,
  sparksNarrow: 28,
  crackle: 12,
  crackleNarrow: 6,
  durationMs: 6400,
  speed: 1,
};

/** Calm baseline. Bedtime divides these by 3, then applies the caps below. */
const CALM = {
  confetti: 90,
  confettiNarrow: 55,
  bursts: 5,
  burstsNarrow: 4,
  sparks: 36,
  sparksNarrow: 26,
};

const BED_CAP = { confetti: 30, bursts: 2, sparks: 16 };

export function winEffectsPlan({
  game, daily = false, pick = false, reduce = false, bedtime = false, narrow = false, drawCount = 1,
} = {}) {
  let kind = "confetti";
  if (game === "freecell") kind = "fireworks";
  else if (game === "klondike" && Number(drawCount) === 3) kind = "both";
  if (daily && kind !== "both") kind = "fireworks";
  if (pick) kind = "both";
  if (reduce) kind = "glow";

  let confetti = narrow ? SHOW.confettiNarrow : SHOW.confetti;
  let bursts = narrow ? SHOW.burstsNarrow : SHOW.bursts;
  let sparks = narrow ? SHOW.sparksNarrow : SHOW.sparks;
  let crackle = narrow ? SHOW.crackleNarrow : SHOW.crackle;
  let durationMs = SHOW.durationMs;
  let speed = SHOW.speed;
  if (bedtime) {
    const baseConfetti = narrow ? CALM.confettiNarrow : CALM.confetti;
    const baseBursts = narrow ? CALM.burstsNarrow : CALM.bursts;
    const baseSparks = narrow ? CALM.sparksNarrow : CALM.sparks;
    confetti = Math.min(BED_CAP.confetti, Math.round(baseConfetti / 3));
    bursts = Math.min(BED_CAP.bursts, Math.max(1, Math.round(baseBursts / 3)));
    sparks = Math.min(BED_CAP.sparks, Math.round(baseSparks / 3));
    crackle = 0;
    durationMs = 4200;
    speed = 0.5;
  }
  if (reduce) {
    confetti = 0;
    bursts = 0;
    sparks = 0;
    crackle = 0;
    durationMs = 0;
  }
  confetti = Math.max(0, confetti | 0);
  bursts = Math.max(0, bursts | 0);
  sparks = Math.max(0, sparks | 0);
  crackle = Math.max(0, crackle | 0);

  const cap = narrow ? 450 : 900;
  const firework = kind === "fireworks" || kind === "both";
  const useConfetti = kind === "confetti" || kind === "both";
  let liveConfetti = useConfetti ? confetti : 0;
  let liveBursts = firework ? bursts : 0;
  let liveSparks = firework ? sparks : 0;
  let liveCrackle = firework ? crackle : 0;
  const live = () => liveConfetti + (liveBursts > 0 ? liveBursts * (1 + liveSparks + liveCrackle) : 0);
  while (live() > cap && liveCrackle > 0) liveCrackle -= 1;
  while (live() > cap && liveSparks > 0) liveSparks -= 1;
  while (live() > cap && liveConfetti > 0) liveConfetti -= 1;
  while (live() > cap && liveBursts > 1) liveBursts -= 1;
  if (useConfetti) confetti = liveConfetti;
  if (firework) {
    bursts = liveBursts;
    sparks = liveSparks;
    crackle = liveCrackle;
  }

  return {
    kind, gentle: !!bedtime, confetti, bursts, sparks, crackle, durationMs, speed,
    palette: bedtime ? BEDTIME : CLASSIC, glow: true,
  };
}
