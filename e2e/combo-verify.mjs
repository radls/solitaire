// Combo shake and words. v1.5.5.
// Seeds a saved board, then drives the real Finish button or a real card move.
//   GITHUB_PAGES=true npm run build
//   GITHUB_PAGES=true npx vite preview --host 127.0.0.1 --port 4173 --strictPort
//   SHOTS=/workspace/qa/solitaire-v155-evidence BASE=http://127.0.0.1:4173/solitaire/ node e2e/combo-verify.mjs
// SIM_ONLY=1 prints the chain counts and exits before the browser.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, webkit, devices } from "playwright-core";
import { makeCard } from "../src/game/cards.js";
import { emptyState as klondikeEmpty, autoCompleteStep, canAutoComplete } from "../src/game/klondike.js";
import {
  emptyState as freecellEmpty,
  foundationStep,
  isTriviallySolvable,
  isWon,
  moveCards,
  autoPlaySafe,
} from "../src/game/freecell.js";
import { comboPlan } from "../src/combo-plan.js";

const BASE = process.env.BASE || "http://127.0.0.1:4173/solitaire/";
const SHOTS = process.env.SHOTS || "/workspace/qa/solitaire-v155-evidence";
const VIDEOS = process.env.VIDEOS || join(SHOTS, "video");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const CAP_PX = 6;

mkdirSync(SHOTS, { recursive: true });
mkdirSync(VIDEOS, { recursive: true });

const card = (suit, rank, faceUp = true) => makeCard(suit, rank, faceUp);
const ranks = (suit, from, to) => {
  const pile = [];
  const step = from <= to ? 1 : -1;
  for (let rank = from; rank !== to + step; rank += step) pile.push(card(suit, rank));
  return pile;
};

function kState(partial) {
  return klondikeEmpty({
    seed: 7,
    drawCount: 1,
    moves: 8,
    score: 40,
    startedAt: Date.now() - 20000,
    pausedAt: 0,
    won: false,
    wonAt: null,
    recycled: 0,
    stock: [],
    waste: [],
    tableau: [[], [], [], [], [], [], []],
    foundations: [[], [], [], []],
    ...partial,
  });
}

function fState(partial) {
  return freecellEmpty({
    dealNumber: 3,
    moves: 6,
    startedAt: Date.now() - 20000,
    pausedAt: 0,
    won: false,
    wonAt: null,
    freecells: [null, null, null, null],
    cascades: Array.from({ length: 8 }, () => []),
    foundations: [[], [], [], []],
    ...partial,
  });
}

function simKlondike(state) {
  let current = state;
  let n = 0;
  const ids = [];
  while (canAutoComplete(current) && !current.won && n < 60) {
    const result = autoCompleteStep(current);
    if (!result.ok) break;
    current = result.state;
    if (Number.isInteger(result.foundationIndex)) {
      n += 1;
      const pile = current.foundations[result.foundationIndex];
      ids.push(pile[pile.length - 1]?.id || "?");
    }
  }
  return { n, won: !!current.won, ids, finish: canAutoComplete(state) && !state.won };
}

function simFree(state, safeOnly) {
  let current = state;
  let n = 0;
  while (current && !current.won && !isWon(current) && n < 60) {
    const step = foundationStep(current, { safeOnly });
    if (!step.ok) break;
    current = step.state;
    n += 1;
  }
  return { n, won: !!(current?.won || (current && isWon(current))) };
}

const boards = {
  k3: kState({
    foundations: [ranks("spades", 1, 2), ranks("hearts", 1, 1), [], []],
    tableau: [[card("spades", 3)], [card("hearts", 2)], [card("spades", 4)], [card("clubs", 13)], [], [], []],
  }),
  k8: kState({
    foundations: [ranks("spades", 1, 5), ranks("hearts", 1, 2), ranks("diamonds", 1, 1), ranks("clubs", 1, 1)],
    tableau: [
      [card("spades", 8), card("spades", 7), card("spades", 6)],
      [card("hearts", 5), card("hearts", 4), card("hearts", 3)],
      [card("diamonds", 2)],
      [card("clubs", 2)],
      [card("clubs", 13)],
      [],
      [],
    ],
  }),
  k4: kState({
    foundations: [ranks("spades", 1, 9), ranks("hearts", 1, 9), [], []],
    tableau: [
      [card("spades", 11), card("spades", 10)],
      [card("hearts", 11), card("hearts", 10)],
      [card("clubs", 13)],
      [],
      [],
      [],
      [],
    ],
  }),
  k2: kState({
    foundations: [ranks("spades", 1, 1), ranks("hearts", 1, 1), [], []],
    tableau: [[card("spades", 2)], [card("hearts", 2)], [card("clubs", 13)], [], [], [], []],
  }),
  kClear: kState({
    foundations: ["spades", "hearts", "diamonds", "clubs"].map((suit) => ranks(suit, 1, 12)),
    tableau: [[card("spades", 13)], [card("hearts", 13)], [card("diamonds", 13)], [card("clubs", 13)], [], [], []],
  }),
  kOne: kState({
    stock: [card("clubs", 13, false)],
    tableau: [[card("spades", 1)], [], [], [], [], [], []],
  }),
  fc3: fState({
    freecells: [card("hearts", 1), card("diamonds", 1), card("clubs", 1), null],
    cascades: [
      [card("spades", 9)],
      [card("hearts", 10)],
      [card("spades", 13)],
      [card("clubs", 13)],
      [card("diamonds", 13)],
      [],
      [],
      [],
    ],
  }),
  fcClear: fState({
    foundations: ["clubs", "diamonds", "hearts", "spades"].map((suit) => ranks(suit, 1, 12)),
    freecells: ["clubs", "diamonds", "hearts", "spades"].map((suit) => card(suit, 13)),
  }),
};

const fcMoved = moveCards(boards.fc3, { zone: "cascade", index: 0, count: 1 }, { zone: "cascade", index: 1 });
const fcAuto = fcMoved.ok ? autoPlaySafe(fcMoved.state) : { moved: -1 };
const sim = {
  k3: simKlondike(boards.k3),
  k8: simKlondike(boards.k8),
  k4: simKlondike(boards.k4),
  k2: simKlondike(boards.k2),
  kClear: simKlondike(boards.kClear),
  kOneFinish: canAutoComplete(boards.kOne),
  fcMoveOk: fcMoved.ok,
  fcAuto: fcAuto.moved,
  fcChain: simFree(fcMoved.ok ? fcMoved.state : boards.fc3, true),
  fcTrivialBefore: isTriviallySolvable(boards.fc3),
  fcClear: simFree(boards.fcClear, false),
  fcClearTrivial: isTriviallySolvable(boards.fcClear),
};
const simOk =
  sim.k3.n === 3 && sim.k3.won === false &&
  sim.k8.n === 8 && sim.k8.won === false &&
  sim.k4.n === 4 && sim.k4.won === false &&
  sim.k2.n === 2 && sim.k2.won === false &&
  sim.kClear.n === 4 && sim.kClear.won === true &&
  sim.kOneFinish === false &&
  sim.fcMoveOk === true && sim.fcAuto === 3 && sim.fcChain.n === 3 && sim.fcChain.won === false &&
  sim.fcTrivialBefore === false &&
  sim.fcClear.n === 4 && sim.fcClear.won === true && sim.fcClearTrivial === true;

console.log("SIM " + JSON.stringify(sim));
if (!simOk) {
  console.error("FAIL board simulation");
  process.exit(1);
}
if (process.env.SIM_ONLY === "1") process.exit(0);

const phonePlan = (count, extra = {}) => comboPlan({ count, narrow: true, ...extra });

const results = [];
const ok = (name, cond, note = "") => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${note ? " — " + note : ""}`);
};

function translateX(transform) {
  if (!transform || transform === "none") return 0;
  const open = transform.indexOf("(");
  const close = transform.lastIndexOf(")");
  if (open < 0 || close < 0) return 0;
  const parts = transform.slice(open + 1, close).split(",").map((part) => Number.parseFloat(part));
  if (transform.startsWith("matrix3d")) return parts[12] || 0;
  if (transform.startsWith("matrix")) return parts[4] || 0;
  return 0;
}

function overlaps(a, b) {
  if (!a || !b || a.width <= 0 || b.width <= 0 || a.height <= 0 || b.height <= 0) return false;
  return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
}

function stats() {
  return {
    played: 1,
    won: 0,
    streak: 0,
    bestStreak: 0,
    bestTimeMs: null,
    fewestMoves: null,
    dailyStreak: 0,
    dailyBest: 0,
    dailyLast: null,
  };
}

function bagFor(game, state, theme) {
  const bag = {
    "grok-solitaire:theme-migration": "classic-1",
    "grok-solitaire:table": "classic-felt",
    "grok-solitaire:table-note": "dismissed",
    "grok-solitaire:prefs": JSON.stringify({ theme: theme === "night" ? "night" : "classic", sound: false }),
  };
  if (game === "klondike") {
    bag["grok-solitaire-v1"] = JSON.stringify({
      drawCount: 1,
      muted: true,
      stats: stats(),
      saved: { state, history: [], savedAt: Date.now() },
      dailySaved: null,
      active: "casual",
      rev: 1,
    });
  } else {
    bag["grok-solitaire:freecell"] = JSON.stringify({
      state,
      history: [],
      stats: stats(),
      savedAt: Date.now(),
      dailySaved: null,
      active: "casual",
      rev: 1,
    });
  }
  return bag;
}

function ignoreConsole(text, url) {
  const blob = `${text} ${url}`;
  if (/favicon/i.test(blob)) return true;
  // This sandbox's WebKit has no TLS. The font preconnect is existing markup.
  if (/TLS support is not available/i.test(blob)) return true;
  if (/fonts\.gstatic|fonts\.googleapis/i.test(blob)) return true;
  return false;
}

async function boot(engine, { game, state, theme = "classic", reduced = false, videoName = "", webkitPhone = false }) {
  const iphone = devices["iPhone 13"];
  const options = webkitPhone
    ? { ...iphone }
    : { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  if (reduced) options.reducedMotion = "reduce";
  if (videoName) options.recordVideo = { dir: VIDEOS, size: { width: 390, height: 844 } };
  const ctx = await engine.newContext(options);
  const bag = bagFor(game, state, theme);
  await ctx.addInitScript((stored) => {
    localStorage.clear();
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    localStorage.setItem("grok-solitaire:tip", JSON.stringify({ ctaDay: day }));
    for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
  }, bag);
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (err) => errs.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    const url = msg.location()?.url || "";
    if (ignoreConsole(text, url)) return;
    errs.push(text);
  });
  await page.goto(`${BASE}?game=${game}`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("#table .card", { timeout: 15000 });
  await page.waitForTimeout(80);
  return { ctx, page, errs };
}

async function closeContext(ctx, page, videoName) {
  const video = videoName ? page.video() : null;
  await ctx.close();
  if (video) await video.saveAs(join(VIDEOS, videoName));
}

async function arm(page) {
  await page.evaluate(() => {
    const app = document.getElementById("app");
    const samples = [];
    const t0 = performance.now();
    const tick = () => {
      const word = document.querySelector("[data-testid='combo-word']");
      const table = document.getElementById("table");
      const rect = table ? table.getBoundingClientRect() : null;
      const cs = getComputedStyle(app);
      samples.push({
        t: Math.round(performance.now() - t0),
        transform: cs.transform,
        anim: cs.animationName,
        shake: app.classList.contains("combo-shake"),
        attr: app.getAttribute("data-combo-shake") || "",
        amp: app.dataset.comboAmp || "",
        ms: app.dataset.comboMs || "",
        word: word ? word.textContent : "",
        left: rect ? rect.left : null,
        right: rect ? rect.right : null,
      });
      if (samples.length < 900) requestAnimationFrame(tick);
    };
    window.__shakeSamples = samples;
    requestAnimationFrame(tick);
  });
}

async function readSnap(page) {
  return page.evaluate(() => {
    const word = document.querySelector("[data-testid='combo-word']");
    const app = document.getElementById("app");
    const wr = word ? word.getBoundingClientRect() : null;
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const button = document.querySelector("[data-testid='win-modal'] .modal-actions button, [data-testid='win-modal'] [data-act='again'], [data-testid='win-modal'] [data-act='new']");
    const canvas = document.querySelector("canvas[data-testid='win-fx']");
    const modal = document.querySelector("[data-testid='win-modal']");
    return {
      text: word?.textContent || "",
      count: word?.dataset.comboCount || "",
      tier: word?.dataset.comboTier || "",
      board: word?.dataset.comboBoard || "",
      tone: word?.dataset.comboTone || "",
      role: word?.getAttribute("role") || "",
      live: word?.getAttribute("aria-live") || "",
      pe: word ? getComputedStyle(word).pointerEvents : "",
      fontSize: word ? Number.parseFloat(getComputedStyle(word).fontSize) : 0,
      wordRect: rect(word),
      scrollWidth: word ? word.scrollWidth : 0,
      amp: app?.dataset.comboAmp || "",
      ms: app?.dataset.comboMs || "",
      shake: !!app?.classList.contains("combo-shake"),
      attr: app?.getAttribute("data-combo-shake") || "",
      transform: app ? getComputedStyle(app).transform : "",
      anim: app ? getComputedStyle(app).animationName : "",
      hook: window.__combo
        ? {
            active: !!window.__combo.active?.(),
            word: window.__combo.plan?.()?.word || "",
            amp: window.__combo.plan?.()?.shake?.amplitudePx ?? null,
            enabled: window.__combo.plan?.()?.shake?.enabled ?? null,
          }
        : null,
      win: {
        modal: !!modal && getComputedStyle(modal).display !== "none" && !modal.closest("[hidden]"),
        canvas: !!canvas,
        kind: canvas?.dataset.kind || "",
        particles: canvas?.dataset.particles || "",
      },
      button: rect(button),
      thumb: rect(document.querySelector(".thumb-bar")),
      theme: document.documentElement.dataset.theme || "",
      vw: window.innerWidth,
      vh: window.innerHeight,
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
      felt: getComputedStyle(document.documentElement).getPropertyValue("--felt").trim(),
      finish: !document.querySelector("[data-testid='btn-finish']")?.hidden,
      moves: window.__solitaire?.getState?.()?.moves ?? null,
      won: !!window.__solitaire?.getState?.()?.won,
    };
  });
}

async function samplesOf(page) {
  return page.evaluate(() => window.__shakeSamples || []);
}

function during(samples) {
  return samples.filter((sample) => sample.word || sample.shake || sample.amp);
}

function peakOf(samples) {
  let peak = 0;
  let sawShake = false;
  let sawAmp = false;
  for (const sample of during(samples)) {
    peak = Math.max(peak, Math.abs(translateX(sample.transform)));
    if (sample.shake || sample.attr === "1") sawShake = true;
    if (sample.amp) sawAmp = true;
  }
  return { peak, sawShake, sawAmp };
}

function boardStayed(samples, vw) {
  const bad = [];
  for (const sample of during(samples)) {
    if (sample.left == null) continue;
    if (sample.left < -(CAP_PX + 1) || sample.right > vw + CAP_PX + 1) {
      bad.push({ left: sample.left, right: sample.right, t: sample.t });
    }
  }
  return bad;
}

function layoutOk(name, snap, errs) {
  ok(`${name} no horizontal overflow`, snap.docOverflow <= 1 && snap.bodyOverflow <= 1, `doc ${snap.docOverflow} body ${snap.bodyOverflow}`);
  ok(`${name} no console errors`, errs.length === 0, errs.slice(0, 3).join(" | "));
}

function wordInside(name, snap) {
  const r = snap.wordRect;
  const inside = !!r && r.left >= -1 && r.top >= -1 && r.right <= snap.vw + 1 && r.bottom <= snap.vh + 1;
  ok(`${name} word inside viewport`, inside, r ? JSON.stringify({ l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), vw: snap.vw }) : "no rect");
  ok(`${name} word not wider than the phone`, snap.scrollWidth <= snap.vw - 4, `scroll ${snap.scrollWidth} vw ${snap.vw}`);
  ok(`${name} word misses thumb bar`, !overlaps(snap.wordRect, snap.thumb));
}

async function captureShake(page) {
  await page.evaluate(async () => {
    const app = document.getElementById("app");
    const extra = [];
    const end = performance.now() + 560;
    while (performance.now() < end) {
      const word = document.querySelector("[data-testid='combo-word']");
      const table = document.getElementById("table");
      const rect = table ? table.getBoundingClientRect() : null;
      const cs = getComputedStyle(app);
      extra.push({
        t: Math.round(performance.now()),
        transform: cs.transform,
        anim: cs.animationName,
        shake: app.classList.contains("combo-shake"),
        attr: app.getAttribute("data-combo-shake") || "",
        amp: app.dataset.comboAmp || "",
        ms: app.dataset.comboMs || "",
        word: word ? word.textContent : "",
        left: rect ? rect.left : null,
        right: rect ? rect.right : null,
      });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    window.__shakeSamples = (window.__shakeSamples || []).concat(extra);
  });
}

async function finishChain(page) {
  await page.locator("[data-testid='btn-finish']").waitFor({ state: "visible", timeout: 5000 });
  await arm(page);
  await page.locator("[data-testid='btn-finish']").click();
  await page.waitForFunction(() => {
    const word = document.querySelector("[data-testid='combo-word']");
    if (!word) return false;
    if (!window.__comboShownAt) window.__comboShownAt = performance.now();
    return true;
  }, null, { timeout: 12000 });
  await captureShake(page);
}

async function scenario(title, fn) {
  try {
    await fn();
  } catch (err) {
    ok(title, false, String(err && err.stack ? err.stack.split("\n").slice(0, 4).join(" | ") : err));
  }
}

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
let webkitBrowser = null;
try {
  webkitBrowser = await webkit.launch();
} catch (err) {
  console.log("SKIP webkit launch — " + String(err.message || err).split("\n")[0]);
}

async function runEngine(engine, label, webkitPhone) {
  await scenario(`${label} klondike x3`, async () => {
    const videoName = label === "chromium" ? "combo-390-chain.webm" : "";
    const opened = await boot(engine, { game: "klondike", state: boards.k3, videoName, webkitPhone });
    try {
      const plan = phonePlan(3);
      await finishChain(opened.page);
      const snap = await readSnap(opened.page);
      if (label === "chromium") await opened.page.screenshot({ path: join(SHOTS, "combo-390-chain.png"), animations: "allow" });
      ok(`${label} x3 word`, snap.text === plan.label && snap.count === "3" && snap.tier === plan.tier, snap.text);
      if (label === "chromium") ok("classic felt unchanged", snap.felt.toLowerCase() === "#14633f", snap.felt);
      ok(`${label} x3 status live`, snap.role === "status" && snap.live === "polite");
      ok(`${label} x3 pointer-events none`, snap.pe === "none");
      ok(`${label} x3 hook`, snap.hook?.active === true && snap.hook.word === "Nice" && snap.hook.amp === plan.shake.amplitudePx, JSON.stringify(snap.hook));
      ok(`${label} x3 planned amp`, Number(snap.amp) === plan.shake.amplitudePx && Number(snap.ms) === plan.shake.durationMs, `amp ${snap.amp} ms ${snap.ms}`);
      wordInside(`${label} x3`, snap);
      layoutOk(`${label} x3`, snap, opened.errs);
      await opened.page.waitForFunction(() => !document.querySelector("[data-testid='combo-word']"), null, { timeout: 2500 });
      const life = await opened.page.evaluate(() => performance.now() - (window.__comboShownAt || performance.now()));
      ok(`${label} x3 hides on its own within 2s`, life < 2200, `${life}ms`);
      ok(`${label} x3 stays about a second`, life > 450, `${life}ms`);
      const samples = await samplesOf(opened.page);
      const peak = peakOf(samples);
      ok(`${label} x3 shake class applied`, peak.sawShake, `samples ${samples.length}`);
      ok(`${label} x3 transform moves`, peak.peak > plan.shake.amplitudePx * 0.45, `peak ${peak.peak.toFixed(2)} plan ${plan.shake.amplitudePx}`);
      ok(`${label} x3 amplitude within cap`, peak.peak <= CAP_PX + 0.35, `peak ${peak.peak.toFixed(2)}`);
      const stray = boardStayed(samples, snap.vw);
      ok(`${label} x3 board stays in view`, stray.length === 0, stray.slice(0, 2).map((s) => `${s.left.toFixed(1)}..${s.right.toFixed(1)}`).join(" "));
      opened.page.__peak = peak.peak;
      opened.page.__plan = plan;
      console.log(`MEASURED ${label} x3 amp=${snap.amp} ms=${snap.ms} peak=${peak.peak.toFixed(2)} life=${life}`);
    } finally {
      await closeContext(opened.ctx, opened.page, videoName);
    }
  });

  await scenario(`${label} klondike x8 steps up`, async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k8, webkitPhone });
    try {
      const small = phonePlan(3);
      const plan = phonePlan(8);
      await finishChain(opened.page);
      const snap = await readSnap(opened.page);
      await opened.page.waitForTimeout(plan.shake.durationMs + 40);
      const peak = peakOf(await samplesOf(opened.page));
      ok(`${label} x8 word`, snap.text === plan.label && snap.tier === "amazing", snap.text);
      ok(`${label} x8 amp above x3`, Number(snap.amp) > small.shake.amplitudePx && plan.shake.amplitudePx > small.shake.amplitudePx, `${snap.amp} > ${small.shake.amplitudePx}`);
      ok(`${label} x8 duration above x3`, Number(snap.ms) > small.shake.durationMs, `${snap.ms} > ${small.shake.durationMs}`);
      ok(`${label} x8 peak above the x3 plan`, peak.peak > small.shake.amplitudePx, `peak ${peak.peak.toFixed(2)}`);
      ok(`${label} x8 within cap`, peak.peak <= CAP_PX + 0.35 && Number(snap.amp) <= CAP_PX, `peak ${peak.peak.toFixed(2)} amp ${snap.amp}`);
      console.log(`MEASURED ${label} x8 amp=${snap.amp} ms=${snap.ms} peak=${peak.peak.toFixed(2)}`);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario(`${label} klondike x2 shows nothing`, async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k2, webkitPhone });
    try {
      await opened.page.evaluate(() => {
        window.__comboSeen = [];
        new MutationObserver(() => {
          const word = document.querySelector("[data-testid='combo-word']");
          if (word) window.__comboSeen.push(word.textContent);
        }).observe(document.body, { childList: true, subtree: true });
      });
      const before = await opened.page.evaluate(() => window.__solitaire.getState().moves);
      await opened.page.locator("[data-testid='btn-finish']").click();
      await opened.page.waitForFunction((start) => {
        const state = window.__solitaire.getState();
        return state.moves >= start + 2 && !window.__solitaire.isAnimating();
      }, before, { timeout: 8000 });
      await opened.page.waitForTimeout(700);
      const seen = await opened.page.evaluate(() => window.__comboSeen);
      const hook = await opened.page.evaluate(() => window.__combo?.active?.() || false);
      ok(`${label} x2 no word`, seen.length === 0 && hook === false, JSON.stringify(seen));
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario(`${label} single move shows nothing`, async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.kOne, webkitPhone });
    try {
      const finishHidden = await opened.page.locator("[data-testid='btn-finish']").isHidden();
      ok(`${label} single finish hidden`, finishHidden);
      await opened.page.evaluate(() => {
        window.__comboSeen = [];
        new MutationObserver(() => {
          const word = document.querySelector("[data-testid='combo-word']");
          if (word) window.__comboSeen.push(word.textContent);
        }).observe(document.body, { childList: true, subtree: true });
      });
      await opened.page.locator("[data-id='spades-1']").click();
      await opened.page.waitForTimeout(500);
      await opened.page.locator("[data-drop='foundation:0']").click();
      await opened.page.waitForFunction(() => {
        const foundations = window.__solitaire.getState().foundations;
        return foundations.some((pile) => pile.length > 0) && !window.__solitaire.isAnimating();
      }, null, { timeout: 8000 });
      await opened.page.waitForTimeout(700);
      const seen = await opened.page.evaluate(() => window.__comboSeen);
      ok(`${label} single no word`, seen.length === 0, JSON.stringify(seen));
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario(`${label} board clear`, async () => {
    const videoName = label === "chromium" ? "combo-390-boardclear.webm" : "";
    const opened = await boot(engine, { game: "klondike", state: boards.kClear, videoName, webkitPhone });
    try {
      const plain = phonePlan(4);
      const plan = phonePlan(4, { boardClear: true });
      await finishChain(opened.page);
      const snap = await readSnap(opened.page);
      if (label === "chromium") await opened.page.screenshot({ path: join(SHOTS, "combo-390-boardclear.png"), animations: "allow" });
      ok(`${label} clear word`, snap.text === plan.label && snap.board === "1" && snap.text.startsWith("BOARD CLEAR"), snap.text);
      ok(`${label} clear stronger than x4`, Number(snap.amp) > plain.shake.amplitudePx && Number(snap.ms) > plain.shake.durationMs, `amp ${snap.amp} vs ${plain.shake.amplitudePx} ms ${snap.ms} vs ${plain.shake.durationMs}`);
      ok(`${label} clear still capped`, Number(snap.amp) <= CAP_PX && Number(snap.ms) <= 700, `amp ${snap.amp} ms ${snap.ms}`);
      ok(`${label} win dialog visible`, snap.win.modal === true);
      ok(`${label} win effects canvas`, snap.win.canvas === true, `kind ${snap.win.kind} particles ${snap.win.particles}`);
      ok(`${label} word misses win button`, snap.button && !overlaps(snap.wordRect, snap.button), snap.button ? "separated" : "no button rect");
      wordInside(`${label} clear`, snap);
      const samples = await samplesOf(opened.page);
      const peak = peakOf(samples);
      ok(`${label} clear shake moves`, peak.peak > plain.shake.amplitudePx, `peak ${peak.peak.toFixed(2)} plain ${plain.shake.amplitudePx}`);
      ok(`${label} clear peak within cap`, peak.peak <= CAP_PX + 0.35, `peak ${peak.peak.toFixed(2)}`);
      const stray = boardStayed(samples, snap.vw);
      ok(`${label} clear board stays in view`, stray.length === 0, stray.slice(0, 2).map((s) => `${Math.round(s.left)}..${Math.round(s.right)}`).join(" "));
      await opened.page.locator("[data-testid='win-modal'] [data-act='again']").click();
      await opened.page.waitForTimeout(250);
      const after = await opened.page.evaluate(() => ({
        word: !!document.querySelector("[data-testid='combo-word']"),
        modal: !!document.querySelector("[data-testid='win-modal']"),
        shake: document.getElementById("app").classList.contains("combo-shake"),
        moves: window.__solitaire.getState().moves,
        won: window.__solitaire.getState().won,
      }));
      ok(`${label} play again clears combo`, after.word === false && after.shake === false && after.modal === false && after.won === false, JSON.stringify(after));
      layoutOk(`${label} clear`, snap, opened.errs);
      console.log(`MEASURED ${label} clear amp=${snap.amp} ms=${snap.ms} peak=${peak.peak.toFixed(2)} font=${snap.fontSize}`);
    } finally {
      await closeContext(opened.ctx, opened.page, videoName);
    }
  });

  await scenario(`${label} reduced motion`, async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k3, reduced: true, webkitPhone });
    try {
      const plan = phonePlan(3, { reduce: true });
      await finishChain(opened.page);
      const snap = await readSnap(opened.page);
      await opened.page.waitForTimeout(400);
      const samples = await samplesOf(opened.page);
      const peak = peakOf(samples);
      const animated = samples.some((sample) => sample.anim && sample.anim !== "none");
      ok(`${label} reduce word`, snap.text === plan.label, snap.text);
      ok(`${label} reduce no shake data`, snap.amp === "" && snap.ms === "" && snap.shake === false && snap.hook?.enabled === false, `amp '${snap.amp}' anim ${snap.anim}`);
      ok(`${label} reduce transform stays none`, peak.peak < 0.05 && peak.sawShake === false && animated === false, `peak ${peak.peak} anims ${animated}`);
      console.log(`MEASURED ${label} reduce transform=${snap.transform} anim=${snap.anim} peak=${peak.peak}`);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario(`${label} bedtime gentler`, async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k8, theme: "night", webkitPhone });
    try {
      const classic = phonePlan(8);
      const plan = phonePlan(8, { bedtime: true });
      await finishChain(opened.page);
      const snap = await readSnap(opened.page);
      await opened.page.waitForTimeout(Math.max(180, plan.shake.durationMs + 40));
      const peak = peakOf(await samplesOf(opened.page));
      ok(`${label} bedtime theme`, snap.theme === "night" && snap.tone === "bedtime", snap.theme);
      ok(`${label} bedtime same word`, snap.text === plan.label, snap.text);
      ok(`${label} bedtime amp gentler`, Number(snap.amp) < classic.shake.amplitudePx && Number(snap.amp) === plan.shake.amplitudePx, `${snap.amp} < ${classic.shake.amplitudePx}`);
      ok(`${label} bedtime duration gentler`, Number(snap.ms) < classic.shake.durationMs, `${snap.ms} < ${classic.shake.durationMs}`);
      ok(`${label} bedtime peak gentler than classic plan`, peak.peak < classic.shake.amplitudePx && peak.peak > 0.25, `peak ${peak.peak.toFixed(2)}`);
      ok(`${label} bedtime softer type`, snap.fontSize > 0 && snap.fontSize < 24, `font ${snap.fontSize}`);
      console.log(`MEASURED ${label} bedtime amp=${snap.amp} ms=${snap.ms} peak=${peak.peak.toFixed(2)} font=${snap.fontSize}`);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario(`${label} freecell auto x3`, async () => {
    const opened = await boot(engine, { game: "freecell", state: boards.fc3, webkitPhone });
    try {
      const plan = phonePlan(3);
      const hidden = await opened.page.locator("[data-testid='btn-finish']").isHidden();
      ok(`${label} freecell x3 finish hidden`, hidden);
      await opened.page.locator("[data-id='spades-9']").click();
      await opened.page.waitForTimeout(520);
      await arm(opened.page);
      await opened.page.locator("[data-id='hearts-10']").click();
      await opened.page.waitForFunction(() => !!document.querySelector("[data-testid='combo-word']"), null, { timeout: 12000 });
      await captureShake(opened.page);
      const snap = await readSnap(opened.page);
      ok(`${label} freecell x3 word`, snap.text === plan.label && snap.count === "3", snap.text);
      ok(`${label} freecell x3 shake`, Number(snap.amp) === plan.shake.amplitudePx, snap.amp);
      const peak = peakOf(await samplesOf(opened.page));
      ok(`${label} freecell x3 moves`, peak.peak > 0.4 && peak.sawShake, `peak ${peak.peak.toFixed(2)} shake ${peak.sawShake}`);
      console.log(`MEASURED ${label} freecell x3 amp=${snap.amp} peak=${peak.peak.toFixed(2)}`);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario(`${label} freecell board clear`, async () => {
    const opened = await boot(engine, { game: "freecell", state: boards.fcClear, webkitPhone });
    try {
      const plan = phonePlan(4, { boardClear: true });
      await finishChain(opened.page);
      const snap = await readSnap(opened.page);
      if (label === "chromium") await opened.page.screenshot({ path: join(SHOTS, "combo-390-freecell-clear.png"), animations: "allow" });
      ok(`${label} freecell clear word`, snap.text === plan.label && snap.board === "1", snap.text);
      ok(`${label} freecell win canvas`, snap.win.canvas === true && snap.win.modal === true, `kind ${snap.win.kind}`);
      ok(`${label} freecell word misses button`, snap.button && !overlaps(snap.wordRect, snap.button));
      await opened.page.locator("[data-testid='win-modal'] [data-act='new']").click();
      await opened.page.waitForTimeout(300);
      const gone = await opened.page.evaluate(() => !document.querySelector("[data-testid='combo-word']") && !document.querySelector("[data-testid='win-modal']"));
      ok(`${label} freecell new deal clears combo`, gone);
      console.log(`MEASURED ${label} freecell clear amp=${snap.amp} ms=${snap.ms}`);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  if (label !== "chromium") return;

  await scenario("chromium tap passes through", async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k3 });
    try {
      await finishChain(opened.page);
      await opened.page.evaluate(() => {
        window.__hit = null;
        document.addEventListener("click", (event) => {
          const target = event.target;
          window.__hit = {
            id: target.id || "",
            tag: target.tagName,
            combo: !!target.closest?.("#combo-word"),
          };
        }, true);
      });
      const point = await opened.page.evaluate(() => {
        const word = document.querySelector("[data-testid='combo-word']");
        const rect = word.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const el = document.elementFromPoint(x, y);
        return {
          x,
          y,
          pe: getComputedStyle(word).pointerEvents,
          combo: !!el?.closest?.("#combo-word"),
          tag: el?.tagName || "",
          id: el?.id || "",
        };
      });
      ok("element under the word is not the word", point.pe === "none" && point.combo === false, `${point.tag}#${point.id}`);
      await opened.page.mouse.click(point.x, point.y);
      const hit = await opened.page.evaluate(() => window.__hit);
      const closed = await opened.page.evaluate(() => document.getElementById("overlay").hidden);
      ok("tap through hits the element underneath", !!hit && hit.combo === false, JSON.stringify(hit));
      ok("tap through reaches the stuck dialog behind the word", closed === true);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario("chromium undo clears combo", async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k3 });
    try {
      await finishChain(opened.page);
      await opened.page.locator("[data-testid='stuck-undo']").click();
      await opened.page.waitForTimeout(150);
      const left = await opened.page.evaluate(() => ({
        word: !!document.querySelector("[data-testid='combo-word']"),
        shake: document.getElementById("app").classList.contains("combo-shake"),
        amp: document.getElementById("app").dataset.comboAmp || "",
      }));
      ok("undo clears combo", left.word === false && left.shake === false && left.amp === "", JSON.stringify(left));
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario("chromium popstate clears combo", async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k3 });
    try {
      await finishChain(opened.page);
      await opened.page.evaluate(() => {
        history.pushState({ combo: 1 }, "", location.href);
        history.back();
      });
      await opened.page.waitForTimeout(150);
      const afterPop = await opened.page.evaluate(() => !!document.querySelector("[data-testid='combo-word']"));
      ok("popstate clears combo", afterPop === false);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario("chromium home clears combo", async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k3 });
    try {
      await finishChain(opened.page);
      await opened.page.keyboard.press("Escape");
      await opened.page.locator("#btn-home").click();
      await opened.page.waitForSelector("[data-testid='picker']", { timeout: 5000 });
      const afterHome = await opened.page.evaluate(() => !!document.querySelector("[data-testid='combo-word']") || document.getElementById("app")?.classList.contains("combo-shake"));
      ok("leaving the game clears combo", afterHome === false);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });

  await scenario("chromium hidden clears combo", async () => {
    const opened = await boot(engine, { game: "klondike", state: boards.k3 });
    try {
      await finishChain(opened.page);
      await opened.page.evaluate(() => {
        const proto = Document.prototype;
        Object.defineProperty(proto, "hidden", { configurable: true, get() { return true; } });
        Object.defineProperty(proto, "visibilityState", { configurable: true, get() { return "hidden"; } });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await opened.page.waitForTimeout(80);
      const gone = await opened.page.evaluate(() => !document.querySelector("[data-testid='combo-word']"));
      ok("visibility hidden clears combo", gone);
    } finally {
      await closeContext(opened.ctx, opened.page, "");
    }
  });
}

await runEngine(browser, "chromium", false);
if (webkitBrowser) await runEngine(webkitBrowser, "webkit", true);

await browser.close();
if (webkitBrowser) await webkitBrowser.close();

const failed = results.filter((item) => !item.pass).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed === 0 ? 0 : 1);
