// Game history screen. Desktop 1280×800 and phone 390×844.
// GITHUB_PAGES=true npm run build && GITHUB_PAGES=true npx vite preview --host 127.0.0.1 --port 4173 --strictPort
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

import { sortEntries, summarize } from "../src/history.js";
import { formatDuration, formatEntryDate } from "../src/history-format.js";

const BASE = process.env.BASE || "http://127.0.0.1:4173/solitaire/";
const SHOTS = process.env.SHOTS_DIR || "/tmp/solitaire-history";
mkdirSync(SHOTS, { recursive: true });

const CHROME_PATH = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const ORIGIN = new URL(BASE).origin;
const FONT_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);
const KEEP_KEYS = [
  "grok-solitaire-v1",
  "grok-solitaire:freecell",
  "grok-solitaire:golf",
  "grok-solitaire:kings",
  "grok-solitaire:prefs",
];

const browser = await chromium.launch({ executablePath: CHROME_PATH, args: ["--no-sandbox"] });
const results = [];
const allRequests = [];
const ok = (name, cond, note = "") => {
  results.push({ name, pass: !!cond, note });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${note ? " — " + note : ""}`);
};

const VPS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
};

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

async function press(page, locator, touch) {
  await page.waitForFunction(() => !window.__solitaire?.isAnimating?.(), null, { timeout: 5000 }).catch(() => {});
  if (touch) await locator.tap();
  else await locator.click();
}

async function historyOf(page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem("grok-solitaire:history");
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
}

async function closeOverlay(page) {
  const overlay = page.locator("#overlay");
  if (await overlay.isVisible().catch(() => false)) {
    const close = overlay.locator("[data-act='close']").first();
    // Klondike's win panel has Play again and no Close. Escape dismisses it
    // and leaves the finished deal in place.
    if (await close.isVisible().catch(() => false)) await close.click();
    else await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("overlay")?.hidden === true);
    await page.waitForTimeout(150);
  }
  const dismiss = page.locator("[data-testid='install-dismiss']");
  if (await dismiss.isVisible().catch(() => false)) {
    await dismiss.click();
    await page.waitForTimeout(150);
  }
}

async function home(page) {
  await closeOverlay(page);
  await page.locator("[data-testid='btn-home']").click();
  await page.waitForSelector("[data-testid='picker']");
  await page.waitForTimeout(150);
}

async function openGame(page, game, touch) {
  await press(page, page.locator(`[data-testid='pick-${game}']`), touch);
  await page.waitForFunction((id) => window.__solitaire.game() === id, game);
  await page.waitForTimeout(200);
}

async function clickControl(page, name, touch) {
  const thumb = page.locator(`[data-testid='thumb-${name}']`);
  if (await thumb.isVisible().catch(() => false)) {
    await press(page, thumb, touch);
    return;
  }
  await press(page, page.locator(`[data-testid='btn-${name}']`), touch);
}

async function stock(page, touch) {
  await press(page, page.locator("[data-drop='stock']").first(), touch);
  await page.waitForTimeout(200);
}

function card(suit, rank, faceUp = true) {
  return { id: `${suit}-${rank}`, suit, rank, faceUp };
}

async function newPage(P) {
  const ctx = await browser.newContext(VPS[P]);
  await ctx.addInitScript(() => {
    localStorage.setItem("grok-solitaire:theme-migration", "classic-1");
    localStorage.setItem("grok-solitaire:table", "classic-felt");
  });
  const page = await ctx.newPage();
  page.errs = [];
  page.on("pageerror", (error) => page.errs.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") page.errs.push(msg.text());
  });
  page.on("request", (req) => {
    allRequests.push(req.url());
    if (page.quiet) page.quietReqs.push(req.url());
  });
  page.quiet = false;
  page.quietReqs = [];
  page.setDefaultTimeout(12000);
  return [ctx, page];
}

async function boot(page) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-testid='open-history']");
  await page.evaluate(() => (document.fonts?.ready ?? Promise.resolve())).catch(() => {});
  await page.waitForTimeout(250);
}

function monotonic(rows, kind) {
  if (kind === "newest") {
    for (let i = 1; i < rows.length; i++) if (rows[i].at > rows[i - 1].at) return false;
    return true;
  }
  const wins = [];
  const losses = [];
  let seenLoss = false;
  for (const row of rows) {
    if (row.result === "win") {
      if (seenLoss) return false;
      wins.push(row);
    } else {
      seenLoss = true;
      losses.push(row);
    }
  }
  const ordered = (list, dir) => {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1].metric;
      const next = list[i].metric;
      if (prev == null || next == null) return false;
      if (dir < 0 ? next > prev : next < prev) return false;
    }
    return true;
  };
  if (kind === "best-time") return ordered(wins, 1) && ordered(losses, 1);
  if (kind === "worst-time") return ordered(wins, -1) && ordered(losses, -1);
  if (kind === "fewest-moves") return ordered(wins, 1) && ordered(losses, 1);
  if (kind === "most-moves") return ordered(wins, -1) && ordered(losses, -1);
  return false;
}

async function readTable(page) {
  return page.evaluate(() => {
    const secs = (text) => {
      const parts = String(text || "").trim().split(":").map(Number);
      if (parts.some((n) => !Number.isFinite(n))) return null;
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      return null;
    };
    return [...document.querySelectorAll("[data-testid='history-row']")].map((tr) => ({
      id: tr.dataset.id,
      game: tr.dataset.game,
      result: tr.dataset.result,
      at: tr.querySelector("time")?.dateTime || "",
      moves: Number(tr.querySelector(".history-moves")?.textContent),
      timeText: tr.querySelector(".history-time")?.textContent || "",
      metric: null,
      text: tr.textContent,
    })).map((row) => ({ ...row, metric: row.timeText.includes(":") ? secs(row.timeText) : row.moves }));
  });
}

async function runViewport(P) {
  const touch = P === "phone";
  const [ctx, page] = await newPage(P);
  try {
    await boot(page);
    const pickerFit = await page.evaluate(() => {
      const root = document.documentElement;
      const body = document.body;
      const version = document.querySelector("[data-testid='app-version']")?.getBoundingClientRect();
      const link = document.querySelector("[data-testid='changelog-link']")?.getBoundingClientRect();
      const history = document.querySelector("[data-testid='open-history']")?.getBoundingClientRect();
      return {
        h: root.scrollWidth <= window.innerWidth + 1,
        v: root.scrollHeight <= window.innerHeight + 1 && body.scrollHeight <= body.clientHeight + 1,
        versionBottom: version ? version.bottom : -1,
        linkRight: link ? link.right : -1,
        historyRight: history ? history.right : -1,
        width: window.innerWidth,
        height: window.innerHeight,
      };
    });
    ok(`${P} picker has no horizontal overflow`, pickerFit.h, JSON.stringify(pickerFit));
    ok(`${P} picker fits the viewport`, pickerFit.v && pickerFit.versionBottom <= pickerFit.height + 1 && pickerFit.linkRight <= pickerFit.width + 1 && pickerFit.historyRight <= pickerFit.width + 1, JSON.stringify(pickerFit));
    const historyLink = await page.evaluate(() => {
      const node = document.querySelector("[data-testid='open-history']");
      const box = node.getBoundingClientRect();
      return { w: box.width, h: box.height, font: parseFloat(getComputedStyle(node).fontSize) };
    });
    ok(`${P} history link is at least 44px with 16px text`, historyLink.w >= 44 && historyLink.h >= 44 && historyLink.font >= 16, JSON.stringify(historyLink));
    await page.screenshot({ path: `${SHOTS}/picker-${P}.png` });

    const before = (await historyOf(page)).length;

    await openGame(page, "klondike", touch);
    await stock(page, touch);
    const dealA = await page.evaluate(() => window.__solitaire.getState().dealId);
    ok(`${P} klondike deal has an id after a move`, typeof dealA === "string" && dealA.length > 0, String(dealA));
    await page.evaluate(() => {
      const s = structuredClone(window.__solitaire.getState());
      const king = (suit) => ({ id: `${suit}-13`, suit, rank: 13, faceUp: true });
      s.tableau = [[king("spades")], [king("hearts")], [king("diamonds")], [king("clubs")], [], [], []];
      s.foundations = [[], [], [], []];
      s.stock = [];
      s.waste = [];
      s.won = false;
      s.wonAt = null;
      s.moves = Math.max(1, s.moves || 0);
      window.__solitaire.setState(s);
    });
    await page.waitForSelector("[data-testid='stuck-modal']");
    let rows = await historyOf(page);
    ok(`${P} stuck logs one row`, rows.length === before + 1 && rows[0].id === dealA && rows[0].end === "stuck", JSON.stringify(rows.map((r) => r.end)));
    await press(page, page.locator("[data-testid='stuck-undo']"), touch);
    await page.waitForTimeout(250);
    await stock(page, touch);
    rows = await historyOf(page);
    ok(`${P} undo then continue does not add a row`, rows.length === before + 1 && rows.filter((r) => r.id === dealA).length === 1, `n=${rows.length}`);
    await home(page);
    rows = await historyOf(page);
    ok(`${P} leaving the stuck deal keeps a single row`, rows.length === before + 1 && rows.filter((r) => r.id === dealA).length === 1);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire);
    await page.waitForTimeout(300);
    ok(`${P} reload resumes the parked klondike deal`, await page.evaluate(() => window.__solitaire.game()) === "klondike");
    ok(`${P} resumed deal keeps its id`, await page.evaluate((id) => window.__solitaire.getState().dealId === id, dealA));
    await page.evaluate(() => {
      const s = structuredClone(window.__solitaire.getState());
      const all = [...s.tableau.flat(), ...s.stock, ...s.waste, ...s.foundations.flat()];
      const by = Object.fromEntries(all.map((c) => [c.id, { ...c, faceUp: true }]));
      const suits = ["spades", "hearts", "diamonds", "clubs"];
      s.foundations = suits.map((su) => Array.from({ length: su === "spades" ? 12 : 13 }, (_, i) => by[`${su}-${i + 1}`]));
      s.tableau = Array.from({ length: 7 }, () => []);
      s.tableau[0] = [by["spades-13"]];
      s.stock = [];
      s.waste = [];
      s.won = false;
      s.wonAt = null;
      s.pausedAt = 0;
      s.startedAt = Date.now() - 180_000;
      s.moves = 40;
      s.drawCount = 1;
      window.__solitaire.setState(s);
    });
    await page.waitForTimeout(400);
    await press(page, page.locator('.card[data-zone="tableau"][data-index="0"]').last(), touch);
    await press(page, page.locator('[data-drop="foundation:0"]'), touch);
    await page.waitForSelector("[data-testid='win-modal']");
    rows = await historyOf(page);
    const wonA = rows.filter((r) => r.id === dealA);
    ok(`${P} winning the resumed deal updates the same row`, wonA.length === 1 && wonA[0].won === true && wonA[0].end === "win" && wonA[0].variant === "draw1" && wonA[0].moves > 0, JSON.stringify(wonA[0]));
    await closeOverlay(page);

    const nAfterWin = (await historyOf(page)).length;
    await press(page, page.locator("#btn-draw-3"), touch);
    await page.waitForTimeout(250);
    await stock(page, touch);
    ok(`${P} draw 3 deal has a move`, (await page.evaluate(() => window.__solitaire.getState()))?.moves >= 1 && (await page.evaluate(() => window.__solitaire.getState().drawCount)) === 3);
    await clickControl(page, "new", touch);
    await page.waitForSelector("[data-testid='confirm-modal']");
    await press(page, page.locator("[data-testid='confirm-ok']"), touch);
    await page.waitForTimeout(250);
    rows = await historyOf(page);
    const draw3 = rows.find((r) => r.game === "klondike" && r.variant === "draw3" && r.end === "abandon");
    ok(`${P} draw 3 abandon is one new row`, !!draw3 && draw3.moves > 0 && rows.length === nAfterWin + 1, `n=${rows.length}`);
    const nZero = rows.length;
    await clickControl(page, "new", touch);
    await page.waitForTimeout(200);
    const stillZero = await historyOf(page);
    ok(`${P} replacing a 0-move deal adds nothing`, stillZero.length === nZero && !(await page.locator("[data-testid='confirm-modal']").isVisible().catch(() => false)), `n=${stillZero.length}`);
    await home(page);
    ok(`${P} leaving a 0-move deal adds nothing`, (await historyOf(page)).length === nZero);

    const nFc = (await historyOf(page)).length;
    await openGame(page, "freecell", touch);
    await home(page);
    ok(`${P} leaving an unplayed FreeCell adds nothing`, (await historyOf(page)).length === nFc);
    await openGame(page, "freecell", touch);
    await page.evaluate(() => {
      const s = structuredClone(window.__solitaire.getState());
      const all = [...s.cascades.flat(), ...s.freecells.filter(Boolean), ...s.foundations.flat()];
      const by = Object.fromEntries(all.map((c) => [c.id, { ...c, faceUp: true }]));
      const suits = ["clubs", "diamonds", "hearts", "spades"];
      s.freecells = [null, null, null, null];
      s.cascades = Array.from({ length: 8 }, () => []);
      s.foundations = suits.map((su) => Array.from({ length: su === "spades" ? 12 : 13 }, (_, i) => by[`${su}-${i + 1}`]));
      s.cascades[0] = [by["spades-13"]];
      s.won = false;
      s.wonAt = null;
      s.pausedAt = 0;
      s.startedAt = Date.now() - 240_000;
      s.moves = 80;
      window.__solitaire.setState(s);
    });
    await page.waitForTimeout(400);
    await press(page, page.locator('.card[data-zone="cascade"][data-index="0"]').last(), touch);
    await press(page, page.locator('[data-drop="foundation:3"]'), touch);
    await page.waitForSelector("[data-testid='win-modal']");
    rows = await historyOf(page);
    ok(`${P} FreeCell win logged once`, rows.filter((r) => r.game === "freecell" && r.won).length === 1 && rows.length === nFc + 1, `n=${rows.length}`);
    await closeOverlay(page);
    await home(page);

    await openGame(page, "golf", touch);
    await page.evaluate(() => {
      const s = structuredClone(window.__solitaire.getState());
      const all = [];
      for (const su of ["spades", "hearts", "diamonds", "clubs"]) {
        for (let r = 1; r <= 13; r++) all.push({ id: `${su}-${r}`, suit: su, rank: r, faceUp: true });
      }
      const by = Object.fromEntries(all.map((c) => [c.id, { ...c }]));
      const rest = all.filter((c) => !["diamonds-5", "hearts-4"].includes(c.id));
      s.columns = Array.from({ length: 7 }, () => []);
      s.columns[3] = [{ ...by["diamonds-5"], faceUp: true }];
      s.waste = [...rest.slice(0, 30).map((c) => ({ ...c, faceUp: true })), { ...by["hearts-4"], faceUp: true }];
      s.stock = rest.slice(30, 32).map((c) => ({ ...c, faceUp: false }));
      s.over = false;
      s.wonAt = null;
      s.pausedAt = 0;
      s.startedAt = Date.now() - 45_000;
      s.moves = 20;
      window.__solitaire.setState(s);
    });
    await page.waitForTimeout(400);
    await press(page, page.locator('.card[data-zone="column"][data-index="3"]').last(), touch);
    await page.waitForSelector("[data-testid='win-modal']");
    rows = await historyOf(page);
    const golfWin = rows.find((r) => r.game === "golf" && r.won);
    ok(`${P} Golf clear is a win with a score`, !!golfWin && typeof golfWin.score === "number" && golfWin.end === "win" && golfWin.moves > 0, JSON.stringify(golfWin && { score: golfWin.score, moves: golfWin.moves }));
    await press(page, page.locator("[data-testid='win-modal'] [data-act='new']"), touch);
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const s = structuredClone(window.__solitaire.getState());
      const all = [];
      for (const su of ["spades", "hearts", "diamonds", "clubs"]) {
        for (let r = 1; r <= 13; r++) all.push({ id: `${su}-${r}`, suit: su, rank: r, faceUp: true });
      }
      const by = Object.fromEntries(all.map((c) => [c.id, { ...c }]));
      const rest = all.filter((c) => !["spades-13", "hearts-2", "diamonds-9"].includes(c.id));
      s.columns = Array.from({ length: 7 }, () => []);
      s.columns[0] = [{ ...by["spades-13"], faceUp: true }];
      s.waste = [...rest.slice(0, 30).map((c) => ({ ...c, faceUp: true })), { ...by["hearts-2"], faceUp: true }];
      s.stock = [{ ...by["diamonds-9"], faceUp: false }];
      s.over = false;
      s.wonAt = null;
      s.pausedAt = 0;
      s.startedAt = Date.now() - 95_000;
      s.moves = 15;
      window.__solitaire.setState(s);
    });
    await page.waitForTimeout(400);
    await stock(page, touch);
    await page.waitForSelector("[data-testid='win-modal']");
    rows = await historyOf(page);
    const golfLoss = rows.find((r) => r.game === "golf" && !r.won);
    ok(`${P} Golf no-moves is a stuck loss with a score`, !!golfLoss && golfLoss.end === "stuck" && typeof golfLoss.score === "number" && golfLoss.moves > 0, JSON.stringify(golfLoss && { end: golfLoss.end, score: golfLoss.score }));
    ok(`${P} two Golf rounds are two rows`, rows.filter((r) => r.game === "golf").length === 2);
    await closeOverlay(page);
    await home(page);

    await openGame(page, "kings", touch);
    await page.evaluate(() => {
      const s = structuredClone(window.__solitaire.getState());
      const mk = (su, r) => ({ id: `${su}-${r}`, suit: su, rank: r, faceUp: true });
      const corner = (a, b) => Array.from({ length: 13 }, (_, i) => mk(i % 2 === 0 ? a : b, 13 - i));
      s.corners = [corner("spades", "hearts"), corner("hearts", "spades"), corner("clubs", "diamonds"), corner("diamonds", "clubs")];
      const ace = s.corners[0].pop();
      s.sides = [[ace], [], [], []];
      s.stock = [];
      s.waste = [];
      s.won = false;
      s.stuck = false;
      s.idlePasses = 0;
      s.pausedAt = 0;
      s.startedAt = Date.now() - 3_720_000;
      s.moves = 100;
      window.__solitaire.setState(s);
    });
    await page.waitForFunction(() => {
      const s = window.__solitaire.getState();
      return s?.sides?.[0]?.[0]?.id === "spades-1" && s.corners?.[0]?.length === 12 && !s.won;
    });
    await page.waitForFunction(() => !window.__solitaire.isAnimating?.()).catch(() => {});
    const ace = page.locator('.card[data-zone="side"][data-index="0"]').last();
    await ace.scrollIntoViewIfNeeded();
    await press(page, ace, touch);
    await press(page, page.locator('[data-drop="corner:0"]'), touch);
    if (!(await page.locator("[data-testid='win-modal']").isVisible().catch(() => false))) {
      await page.evaluate(() => window.__solitaire.move({ zone: "side", index: 0, count: 1 }, { zone: "corner", index: 0 }));
    }
    await page.waitForSelector("[data-testid='win-modal']");
    rows = await historyOf(page);
    ok(`${P} Kings win logged`, rows.some((r) => r.game === "kings" && r.won && r.end === "win" && r.moves > 0));
    await press(page, page.locator("[data-testid='win-modal'] [data-act='new']"), touch);
    await page.waitForTimeout(300);
    const kingsId = await page.evaluate(() => window.__solitaire.getState().dealId);
    await stock(page, touch);
    const parked = await page.evaluate(() => {
      const s = window.__solitaire.getState();
      return { id: s.dealId, moves: s.moves, stock: s.stock.length, waste: s.waste.length };
    });
    ok(`${P} Kings has a move before switching away`, parked.moves >= 1 && parked.id === kingsId, JSON.stringify(parked));
    const nBeforeLeave = (await historyOf(page)).length;
    await home(page);
    await openGame(page, "golf", touch);
    await home(page);
    rows = await historyOf(page);
    const kingsLoss = rows.find((r) => r.id === kingsId);
    ok(`${P} switching away logs the Kings deal once as a loss`, !!kingsLoss && kingsLoss.won === false && kingsLoss.moves > 0 && rows.filter((r) => r.id === kingsId).length === 1 && rows.length === nBeforeLeave + 1, JSON.stringify(kingsLoss && { end: kingsLoss.end, moves: kingsLoss.moves }));

    const nBeforeDaily = rows.length;
    await openGame(page, "klondike", touch);
    await press(page, page.locator("#btn-draw-1"), touch);
    await page.waitForTimeout(200);
    ok(`${P} draw 1 redeal of an unplayed deal is not logged`, (await historyOf(page)).length === nBeforeDaily && (await page.evaluate(() => window.__solitaire.getState().moves)) === 0);
    await home(page);
    await press(page, page.locator("[data-testid='daily-klondike']"), touch);
    await page.waitForFunction(() => window.__solitaire.game() === "klondike");
    await page.waitForTimeout(200);
    await stock(page, touch);
    const dailyId = await page.evaluate(() => window.__solitaire.getState().dealId);
    await home(page);
    rows = await historyOf(page);
    const daily = rows.find((r) => r.id === dailyId);
    ok(`${P} daily deal is logged with the badge flag`, !!daily && daily.daily === true && daily.game === "klondike" && daily.variant === "draw1" && daily.moves > 0, JSON.stringify(daily && { variant: daily.variant, daily: daily.daily, end: daily.end }));
    await openGame(page, "klondike", touch);
    await home(page);
    ok(`${P} leaving the unplayed casual deal adds nothing`, (await historyOf(page)).length === rows.length);

    rows = await historyOf(page);
    const ids = rows.map((r) => r.id);
    ok(`${P} history has the played deals`, rows.length >= 8, `n=${rows.length}`);
    ok(`${P} every row has moves, an ISO time and a unique id`, rows.every((r) => r.moves > 0 && r.at === new Date(r.at).toISOString()) && new Set(ids).size === ids.length);
    ok(`${P} variants, games and endings are present`, ["draw1", "draw3"].every((v) => rows.some((r) => r.variant === v)) && ["klondike", "freecell", "golf", "kings"].every((g) => rows.some((r) => r.game === g)) && ["win", "stuck", "abandon"].every((end) => rows.some((r) => r.end === end)));
    ok(`${P} non-klondike rows have no draw variant`, rows.filter((r) => r.game !== "klondike").every((r) => r.variant == null));

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire);
    await page.waitForTimeout(250);
    ok(`${P} reload from a finished session lands on the picker`, (await page.evaluate(() => window.__solitaire.game())) === null && (await page.locator("[data-testid='picker']").isVisible()));
    const afterReload = await historyOf(page);
    ok(`${P} history persists across reload`, afterReload.length === rows.length && afterReload.map((r) => r.id).join() === ids.join());

    page.quiet = true;
    page.quietReqs = [];
    await press(page, page.locator("[data-testid='open-history']"), touch);
    await page.waitForSelector("#history-title");
    ok(`${P} history mode is not saved as the last game`, await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem("grok-solitaire:prefs") || "{}");
      return window.__solitaire.game() === "history" && prefs.lastGame !== "history" && document.body.dataset.game === "history" && document.getElementById("game-kicker")?.textContent === "History";
    }));
    ok(`${P} title is focused on open`, await page.evaluate(() => document.activeElement?.id === "history-title"));
    const dialog = await page.evaluate(() => {
      const node = document.querySelector("[data-testid='history']");
      const home = document.querySelector("[data-testid='btn-home']");
      const theme = document.querySelector("[data-testid='btn-theme']");
      const header = document.querySelector("header.topbar");
      const footer = document.querySelector("footer.status");
      const before = document.activeElement;
      home?.focus();
      const homeTook = document.activeElement === home;
      theme?.focus();
      const themeTook = document.activeElement === theme;
      try { before?.focus(); } catch { /* title stays focused when the header is inert */ }
      return {
        role: node?.getAttribute("role") || "",
        modal: node?.getAttribute("aria-modal") || "",
        labelled: node?.getAttribute("aria-labelledby") || "",
        headerInert: header?.hasAttribute("inert") === true,
        footerInert: footer?.hasAttribute("inert") === true,
        homeInTree: home?.closest("[inert]") != null,
        themeInTree: theme?.closest("[inert]") != null,
        homeTook,
        themeTook,
      };
    });
    ok(`${P} history is a modal dialog and the header is inert`, dialog.role === "dialog" && dialog.modal === "true" && dialog.labelled === "history-title" && dialog.headerInert && dialog.footerInert && dialog.homeInTree && dialog.themeInTree && !dialog.homeTook && !dialog.themeTook, JSON.stringify(dialog));

    const stored = await historyOf(page);
    const sum = summarize(stored);
    const summaryText = await page.evaluate(() => ({
      games: document.querySelector("[data-testid='history-games']")?.textContent,
      wins: document.querySelector("[data-testid='history-wins']")?.textContent,
      best: document.querySelector("[data-testid='history-best']")?.textContent,
      least: document.querySelector("[data-testid='history-least-moves']")?.textContent,
      worstGone: document.querySelector("[data-testid='history-worst']") == null,
      label: document.querySelector("[data-testid='history-least-moves']")?.previousElementSibling?.textContent || "",
    }));
    const leastText = sum.leastMoves == null ? "\u2014" : String(sum.leastMoves);
    ok(`${P} summary matches every stored game`, summaryText.games === String(sum.games) && summaryText.wins === String(sum.wins) && summaryText.best === formatDuration(sum.bestTimeMs) && summaryText.least === leastText && summaryText.worstGone && summaryText.label === "Least moves", JSON.stringify(summaryText));

    const headers = await page.locator("[data-testid='history-table'] th").evaluateAll((nodes) => nodes.map((th) => ({ text: th.textContent, scope: th.getAttribute("scope") })));
    ok(`${P} table headers`, headers.map((h) => h.text).join("|") === "Date|Game|Result|Time|Moves" && headers.every((h) => h.scope === "col"), JSON.stringify(headers));
    const domRows = await readTable(page);
    ok(`${P} one row per stored deal`, domRows.length === stored.length && domRows.map((r) => r.id).join() === sortEntries(stored, "newest").map((r) => r.id).join());
    ok(`${P} dates include the year`, domRows.length > 0 && domRows.every((row) => {
      const entry = stored.find((item) => item.id === row.id);
      if (!entry) return false;
      const expected = formatEntryDate(entry.at).replace(/\u202f/g, " ");
      const shown = row.text.replace(/\u202f/g, " ");
      return shown.includes(expected) && /\d{4}/.test(expected);
    }));
    ok(`${P} row text comes from the labels`, domRows.every((row) => {
      const entry = stored.find((item) => item.id === row.id);
      if (!entry) return false;
      const result = entry.end === "win" ? "Won" : entry.end === "stuck" ? "No moves" : "Left";
      const game = entry.game === "klondike" ? `Klondike · ${entry.variant === "draw3" ? "Draw 3" : "Draw 1"}` : entry.game === "freecell" ? "FreeCell" : entry.game === "golf" ? "Golf" : "Kings";
      return row.text.includes(result) && row.text.includes(game) && row.at === entry.at && row.moves === entry.moves && (!entry.daily || row.text.includes("Daily")) && (entry.game !== "golf" || row.text.includes(`Score ${entry.score}`));
    }));
    ok(`${P} count live region`, (await page.locator("[data-testid='history-count']").textContent()) === `Showing ${stored.length} of ${stored.length} games`);

    const sortCases = [
      ["newest", "at"],
      ["best-time", "time"],
      ["worst-time", "time"],
      ["fewest-moves", "moves"],
      ["most-moves", "moves"],
    ];
    for (const [value, metric] of sortCases) {
      await page.selectOption("[data-testid='history-sort']", value);
      await page.waitForTimeout(50);
      const shown = await readTable(page);
      const expected = sortEntries(stored, value).map((r) => r.id).join();
      const shaped = shown.map((row) => ({ ...row, metric: metric === "moves" ? row.moves : metric === "at" ? row.at : row.metric }));
      ok(`${P} sort ${value}`, shown.map((r) => r.id).join() === expected && monotonic(metric === "at" ? shown.map((r) => ({ ...r, at: r.at })) : shaped, value), shown.map((r) => r.id).slice(0, 4).join(","));
    }
    const summaryAfterSort = await page.locator("[data-testid='history-games']").textContent();
    ok(`${P} summary ignores sort`, summaryAfterSort === String(sum.games));

    await page.selectOption("[data-testid='history-filter-game']", "golf");
    await page.waitForTimeout(50);
    let filtered = await readTable(page);
    const golfCount = stored.filter((r) => r.game === "golf").length;
    ok(`${P} game filter`, filtered.length === golfCount && filtered.every((r) => r.game === "golf") && (await page.locator("[data-testid='history-count']").textContent()) === `Showing ${golfCount} of ${stored.length} games` && (await page.locator("[data-testid='history-games']").textContent()) === String(sum.games));
    await page.locator("[data-testid='history-wins-only']").check();
    await page.waitForTimeout(50);
    filtered = await readTable(page);
    const golfWins = stored.filter((r) => r.game === "golf" && r.won).length;
    ok(`${P} wins only`, filtered.length === golfWins && filtered.every((r) => r.result === "win") && (await page.locator("[data-testid='history-count']").textContent()) === `Showing ${golfWins} of ${stored.length} games`);
    await page.selectOption("[data-testid='history-filter-game']", "kings");
    await page.waitForTimeout(50);
    const kingsWins = stored.filter((r) => r.game === "kings" && r.won).length;
    const kingsFiltered = await readTable(page);
    const emptyOrRows = kingsWins === 0 ? await page.locator("[data-testid='history-empty']").textContent() : "";
    ok(`${P} combined filter`, kingsFiltered.length === kingsWins && (kingsWins > 0 || emptyOrRows === "No games match these filters."));
    await page.locator("[data-testid='history-wins-only']").uncheck();
    await page.selectOption("[data-testid='history-filter-game']", "all");
    await page.selectOption("[data-testid='history-sort']", "newest");
    await page.waitForTimeout(50);
    ok(`${P} filters reset to every row`, (await readTable(page)).length === stored.length);

    await page.screenshot({ path: `${SHOTS}/history-${P}.png` });

    const layout = await page.evaluate(() => {
      const root = document.documentElement;
      const box = (sel) => {
        const node = document.querySelector(sel);
        if (!node) return null;
        const target = node.matches("input[type='checkbox']") ? node.closest("label") || node : node;
        const r = target.getBoundingClientRect();
        return { h: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      const scroll = document.querySelector(".history-scroll")?.getBoundingClientRect();
      return {
        hScroll: root.scrollWidth <= window.innerWidth + 1,
        width: window.innerWidth,
        height: window.innerHeight,
        scroll: scroll && { top: scroll.top, bottom: scroll.bottom, left: scroll.left, right: scroll.right },
        back: box("[data-testid='history-back']"),
        sort: box("[data-testid='history-sort']"),
        game: box("[data-testid='history-filter-game']"),
        wins: box("[data-testid='history-wins-only']"),
        clear: box("[data-testid='history-clear']"),
      };
    });
    const controls = [layout.back, layout.sort, layout.game, layout.wins, layout.clear];
    const inside = controls.every((b) => b && b.top >= -1 && b.bottom <= layout.height + 1 && b.left >= -1 && b.right <= layout.width + 1);
    const scrollInside = layout.scroll && layout.scroll.top >= -1 && layout.scroll.bottom <= layout.height + 1 && layout.scroll.left >= -1 && layout.scroll.right <= layout.width + 1;
    ok(`${P} history has no horizontal page overflow`, layout.hScroll, JSON.stringify(layout));
    ok(`${P} history controls and list sit in the viewport`, inside && scrollInside, JSON.stringify(layout));
    if (P === "phone") {
      ok(`${P} controls are at least 44px`, controls.every((b) => b && b.h >= 43.5), controls.map((b) => b && Math.round(b.h)).join(","));
    }

    await page.locator("[data-testid='history-back']").focus();
    await page.keyboard.press("Tab");
    const tab1 = await page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
    ok(`${P} tab reaches the sort control`, tab1 === "history-sort", String(tab1));
    const reached = [tab1];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      reached.push(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") || document.activeElement?.className || ""));
    }
    ok(`${P} tab reaches filter, wins, clear and the list`, ["history-filter-game", "history-wins-only", "history-clear"].every((id) => reached.includes(id)) && reached.some((name) => String(name).includes("history-scroll")), reached.join(" > "));

    await page.locator(".history-scroll").focus();
    await page.keyboard.press("Tab");
    const trapped = await page.evaluate(() => {
      const node = document.querySelector("[data-testid='history']");
      return node?.contains(document.activeElement) && document.activeElement?.getAttribute("data-testid") === "history-back";
    });
    ok(`${P} tab stays inside the history dialog`, trapped);
    await page.locator("[data-testid='history-back']").focus();
    await page.keyboard.press("Shift+Tab");
    ok(`${P} shift-tab stays inside the history dialog`, await page.evaluate(() => document.activeElement?.classList?.contains("history-scroll") === true));

    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-testid='picker']");
    const closed = await page.evaluate(() => {
      const focus = document.activeElement?.getAttribute("data-testid") || "";
      const header = document.querySelector("header.topbar");
      const home = document.querySelector("[data-testid='btn-home']");
      home?.focus();
      const homeTook = document.activeElement === home;
      document.querySelector("[data-testid='open-history']")?.focus();
      return {
        game: window.__solitaire.game(),
        focus,
        headerInert: header?.hasAttribute("inert") === true,
        homeTook,
      };
    });
    ok(`${P} escape closes history onto the picker`, closed.game === null && closed.focus === "open-history" && !closed.headerInert && closed.homeTook, JSON.stringify(closed));
    await press(page, page.locator("[data-testid='open-history']"), touch);
    await page.waitForSelector("[data-testid='history-back']");
    await press(page, page.locator("[data-testid='history-back']"), touch);
    await page.waitForSelector("[data-testid='picker']");
    ok(`${P} back closes history`, (await page.locator("[data-testid='history-title']").count()) === 0);

    await press(page, page.locator("[data-testid='open-history']"), touch);
    await page.waitForSelector("[data-testid='history-clear']");
    const kept = await page.evaluate((keys) => {
      const out = {};
      for (const key of keys) out[key] = localStorage.getItem(key);
      out.history = localStorage.getItem("grok-solitaire:history");
      return out;
    }, KEEP_KEYS);
    await press(page, page.locator("[data-testid='history-clear']"), touch);
    await page.waitForSelector("[data-testid='history-clear-confirm']");
    ok(`${P} clear confirm focuses cancel`, await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "history-clear-cancel"));
    await page.keyboard.press("Tab");
    ok(`${P} tab moves to clear confirm`, await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "history-clear-ok"));
    await page.keyboard.press("Tab");
    ok(`${P} tab cycles back to cancel`, await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "history-clear-cancel"));
    await page.keyboard.press("Shift+Tab");
    ok(`${P} shift-tab cycles to confirm`, await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "history-clear-ok"));
    await press(page, page.locator("[data-testid='history-clear-cancel']"), touch);
    await page.waitForTimeout(100);
    ok(`${P} cancel keeps history`, (await historyOf(page)).length === stored.length && !(await page.locator("[data-testid='history-clear-confirm']").count()));
    await press(page, page.locator("[data-testid='history-clear']"), touch);
    await page.waitForSelector("[data-testid='history-clear-confirm']");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    ok(`${P} escape on confirm keeps history and stays on the screen`, (await historyOf(page)).length === stored.length && (await page.locator("#history-title").isVisible()) && !(await page.locator("[data-testid='history-clear-confirm']").count()));

    const beforeClear = await page.evaluate((keys) => {
      const out = {};
      for (const key of keys) out[key] = localStorage.getItem(key);
      return out;
    }, KEEP_KEYS);
    ok(`${P} other keys unchanged through cancel`, KEEP_KEYS.every((key) => beforeClear[key] === kept[key]));
    await press(page, page.locator("[data-testid='history-clear']"), touch);
    await page.waitForSelector("[data-testid='history-clear-ok']");
    await press(page, page.locator("[data-testid='history-clear-ok']"), touch);
    await page.waitForSelector("[data-testid='history-empty']");
    const emptyText = await page.locator("[data-testid='history-empty']").textContent();
    const afterClear = await page.evaluate((keys) => {
      const out = { history: localStorage.getItem("grok-solitaire:history") };
      for (const key of keys) out[key] = localStorage.getItem(key);
      return out;
    }, KEEP_KEYS);
    ok(`${P} clear empties the list and removes only the history key`, emptyText === "No games yet. Finished and abandoned deals appear here." && afterClear.history == null && (await page.locator("[data-testid='history-table']").isHidden()) && (await page.locator("[data-testid='history-clear']").isDisabled()), emptyText);
    ok(`${P} clear leaves saves and prefs byte-identical`, KEEP_KEYS.every((key) => afterClear[key] === beforeClear[key]));
    await page.screenshot({ path: `${SHOTS}/history-empty-${P}.png` });
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-testid='picker']");
    page.quiet = false;
    ok(`${P} history screen makes no requests`, page.quietReqs.length === 0, page.quietReqs.slice(0, 4).join(" | "));

    await openGame(page, "kings", touch);
    const resumed = await page.evaluate(() => {
      const s = window.__solitaire.getState();
      return { id: s.dealId, moves: s.moves, stock: s.stock.length, waste: s.waste.length };
    });
    ok(`${P} saved Kings game still resumes after clear`, resumed.id === parked.id && resumed.moves === parked.moves && resumed.stock === parked.stock && resumed.waste === parked.waste, JSON.stringify({ parked, resumed }));
    await home(page);
    // Kings is still in progress, so a reload would resume it. Park a 0-move
    // Klondike deal so the next reload lands on the picker, same as leaving history.
    await openGame(page, "klondike", touch);
    await home(page);

    const errsBeforeCorrupt = page.errs.length;
    await page.evaluate(() => localStorage.setItem("grok-solitaire:history", "{nope"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire);
    await page.waitForTimeout(200);
    await press(page, page.locator("[data-testid='open-history']"), touch);
    await page.waitForSelector("[data-testid='history-empty']");
    ok(`${P} corrupt history renders empty`, (await page.locator("[data-testid='history-empty']").textContent()) === "No games yet. Finished and abandoned deals appear here." && page.errs.length === errsBeforeCorrupt, page.errs.slice(errsBeforeCorrupt).join(" | "));
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-testid='picker']");

    await page.evaluate(() => localStorage.setItem("grok-solitaire:history", "x".repeat(2 * 1024 * 1024)));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire);
    await page.waitForTimeout(200);
    const errsBeforeHuge = page.errs.length;
    await press(page, page.locator("[data-testid='open-history']"), touch);
    await page.waitForSelector("[data-testid='history-empty']");
    ok(`${P} oversized history renders empty`, (await page.locator("[data-testid='history-empty']").textContent()) === "No games yet. Finished and abandoned deals appear here." && page.errs.length === errsBeforeHuge, page.errs.slice(errsBeforeHuge).join(" | "));
    await page.keyboard.press("Escape");

    await page.evaluate(() => {
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (key === "grok-solitaire:history") {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return orig.call(this, key, value);
      };
    });
    const errsBeforeQuota = page.errs.length;
    await openGame(page, "klondike", touch);
    await stock(page, touch);
    const played = await page.evaluate(() => window.__solitaire.getState().moves);
    await home(page);
    ok(`${P} a history write failure does not stop play`, played >= 1 && (await page.locator("[data-testid='picker']").isVisible()) && page.errs.length === errsBeforeQuota, page.errs.slice(errsBeforeQuota).join(" | "));
    ok(`${P} no page or console errors`, page.errs.length === 0, page.errs.slice(0, 3).join(" | "));
  } finally {
    await ctx.close();
  }
}

function seedEntry(partial) {
  return {
    id: partial.id,
    at: partial.at,
    game: partial.game,
    variant: partial.variant ?? null,
    won: partial.won === true,
    end: partial.won === true ? "win" : (partial.end || "abandon"),
    timeMs: partial.timeMs,
    moves: partial.moves,
    score: partial.score ?? null,
    daily: false,
  };
}

/** Three wins with different move counts, plus losses that used fewer moves. */
const LEAST_SEED = [
  seedEntry({ id: "win-kl-100", at: "2026-06-15T16:00:00.000Z", game: "klondike", variant: "draw1", won: true, moves: 100, timeMs: 180000 }),
  seedEntry({ id: "win-kl-42", at: "2026-06-15T18:00:00.000Z", game: "klondike", variant: "draw1", won: true, moves: 42, timeMs: 90000 }),
  seedEntry({ id: "win-fc-77", at: "2026-06-16T16:00:00.000Z", game: "freecell", won: true, moves: 77, timeMs: 70000 }),
  seedEntry({ id: "loss-kl-7", at: "2026-06-16T18:00:00.000Z", game: "klondike", variant: "draw1", won: false, end: "abandon", moves: 7, timeMs: 20000 }),
  seedEntry({ id: "loss-golf-5", at: "2026-06-17T16:00:00.000Z", game: "golf", won: false, end: "stuck", moves: 5, timeMs: 15000, score: 12 }),
];

async function leastText(page) {
  return (await page.locator("[data-testid='history-least-moves']").textContent())?.replace(/\s/g, "") ?? "";
}

async function runLeastMoves() {
  const [ctx, page] = await newPage("desktop");
  try {
    await page.addInitScript((rows) => {
      localStorage.setItem("grok-solitaire:history", JSON.stringify(rows));
    }, LEAST_SEED);
    await boot(page);
    const dismiss = page.locator("[data-testid='install-dismiss']");
    if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
    await press(page, page.locator("[data-testid='open-history']"), false);
    await page.waitForSelector("#history-title");
    const dash = "\u2014";
    const listed = await page.evaluate(() => [...document.querySelectorAll("[data-testid='history-row']")].map((tr) => ({
      id: tr.dataset.id,
      result: tr.dataset.result,
      moves: Number(tr.querySelector(".history-moves")?.textContent),
      date: tr.querySelector(".history-date")?.textContent || "",
    })));
    ok("least-moves seed lists the 7-move loss", listed.some((row) => row.id === "loss-kl-7" && row.moves === 7 && row.result !== "win"), JSON.stringify(listed));
    ok("least-moves seed lists the 5-move loss", listed.some((row) => row.id === "loss-golf-5" && row.moves === 5), JSON.stringify(listed));
    ok("least moves is the minimum over wins", (await leastText(page)) === "42", await leastText(page));
    const years = await page.evaluate(() => [...document.querySelectorAll(".history-date")].map((node) => node.textContent || ""));
    ok("seeded dates include the year", years.length >= 3 && years.every((text) => /\b2026\b/.test(text.replace(/\u202f/g, " "))), years.join(" | "));

    await page.selectOption("[data-testid='history-filter-game']", "klondike");
    await page.waitForTimeout(50);
    ok("klondike filter least moves ignores the shorter loss", (await leastText(page)) === "42", await leastText(page));
    await page.selectOption("[data-testid='history-filter-game']", "freecell");
    await page.waitForTimeout(50);
    ok("freecell filter least moves is that win", (await leastText(page)) === "77", await leastText(page));
    await page.selectOption("[data-testid='history-filter-game']", "golf");
    await page.waitForTimeout(50);
    ok("a filter with only a loss shows an em dash", (await leastText(page)) === dash, await leastText(page));
    await page.selectOption("[data-testid='history-filter-game']", "kings");
    await page.waitForTimeout(50);
    ok("a filter with no wins shows an em dash", (await leastText(page)) === dash, await leastText(page));
    await page.selectOption("[data-testid='history-filter-game']", "all");
    await page.locator("[data-testid='history-wins-only']").check();
    await page.waitForTimeout(50);
    const winsOnlyRows = await readTable(page);
    ok("wins only keeps least moves on the wins", (await leastText(page)) === "42" && winsOnlyRows.length === 3 && winsOnlyRows.every((row) => row.result === "win"), `${await leastText(page)} n=${winsOnlyRows.length}`);
    ok("least-moves page has no console errors", page.errs.length === 0, page.errs.slice(0, 3).join(" | "));
  } finally {
    await ctx.close();
  }
}

async function runTwoTabs() {
  const ctx = await browser.newContext(VPS.desktop);
  await ctx.addInitScript(() => {
    localStorage.setItem("grok-solitaire:theme-migration", "classic-1");
    localStorage.setItem("grok-solitaire:table", "classic-felt");
  });
  const pageB = await ctx.newPage();
  const pageA = await ctx.newPage();
  for (const page of [pageA, pageB]) {
    page.errs = [];
    page.on("pageerror", (error) => page.errs.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") page.errs.push(msg.text());
    });
    page.on("request", (req) => allRequests.push(req.url()));
    page.setDefaultTimeout(12000);
  }
  try {
    await boot(pageB);
    await boot(pageA);
    await openGame(pageB, "freecell", false);
    const idB = await pageB.evaluate(() => {
      const state = window.__solitaire.getState();
      state.moves = 4;
      window.__solitaire.setState(state);
      return state.dealId;
    });
    await home(pageB);
    await press(pageB, pageB.locator("[data-testid='open-history']"), false);
    await pageB.waitForSelector(`[data-testid='history-row'][data-id="${idB}"]`);
    ok("tab B history shows the deal it recorded", typeof idB === "string" && idB.length > 0, String(idB));

    await openGame(pageA, "klondike", false);
    await stock(pageA, false);
    const idA = await pageA.evaluate(() => window.__solitaire.getState().dealId);
    ok("tab A recorded a different deal", typeof idA === "string" && idA !== idB, String(idA));
    await home(pageA);
    await pageB.waitForSelector(`[data-testid='history-row'][data-id="${idA}"]`, { timeout: 5000 });
    const stored = await historyOf(pageA);
    const ids = stored.map((row) => row.id);
    const shown = await pageB.evaluate(() => [...document.querySelectorAll("[data-testid='history-row']")].map((tr) => tr.dataset.id));
    ok("both tabs' deals survive in storage", ids.includes(idA) && ids.includes(idB), ids.join(","));
    ok("the open history screen refreshes from the storage event", shown.includes(idA) && shown.includes(idB), shown.join(","));
    ok("two tabs have no console errors", pageA.errs.length === 0 && pageB.errs.length === 0, [...pageA.errs, ...pageB.errs].slice(0, 4).join(" | "));
  } finally {
    await ctx.close();
  }
}

try {
  for (const P of ["desktop", "phone"]) {
    try {
      await runViewport(P);
    } catch (error) {
      ok(`${P} suite`, false, error?.stack?.split("\n").slice(0, 6).join(" | ") || String(error));
    }
  }
  try {
    await runLeastMoves();
  } catch (error) {
    ok("least-moves suite", false, error?.stack?.split("\n").slice(0, 6).join(" | ") || String(error));
  }
  try {
    await runTwoTabs();
  } catch (error) {
    ok("two-tab suite", false, error?.stack?.split("\n").slice(0, 6).join(" | ") || String(error));
  }
  const off = allRequests.filter((url) => {
    const host = hostOf(url);
    if (!host || host === new URL(ORIGIN).host) return false;
    if (FONT_HOSTS.has(host)) return false;
    return true;
  });
  const goats = allRequests.filter((url) => /goatcounter|\.zgo\.at/i.test(url));
  ok("no off-origin requests besides the page font hosts", off.length === 0, off.slice(0, 5).join(" | "));
  ok("no goatcounter requests on localhost", goats.length === 0, goats.slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

const failed = results.filter((item) => !item.pass).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
