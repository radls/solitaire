// Resume the game in progress: reload, new tab, background, second instance, version upgrade.
// Chromium: /usr/bin/google-chrome --no-sandbox, desktop 1280x800.
// WebKit: devices["iPhone 13"]. If WebKit cannot launch, that engine is SKIP and Chromium still runs.
//   ENGINES=chromium,webkit  GAMES=klondike,freecell,golf,kings  BASE=http://127.0.0.1:4173/solitaire/
import { chromium, webkit, devices } from "playwright-core";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE || "http://127.0.0.1:4173/solitaire/";
const GAMES = (process.env.GAMES || "klondike,freecell,golf,kings").split(",").map((s) => s.trim()).filter(Boolean);
const ENGINES = (process.env.ENGINES || "chromium,webkit").split(",").map((s) => s.trim()).filter(Boolean);
const V150 = process.env.V150 || "/tmp/sol-v150/solitaire";
const DIST = process.env.DIST || new URL("../dist/", import.meta.url).pathname;
const HISTORY_KEY = "grok-solitaire:history";
const APP_VERSION = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8")).version;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

let pass = 0;
let fail = 0;
const ok = (name, cond, note = "") => {
  if (cond) pass += 1;
  else fail += 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${note ? " — " + note : ""}`);
};
const skip = (name, note) => console.log(`SKIP ${name} — ${note}`);

function readUnder(root, rel) {
  const file = normalize(join(root, rel));
  const base = normalize(root.endsWith(sep) ? root : root + sep);
  if (file !== normalize(root) && !file.startsWith(base)) return null;
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return file;
}

async function fulfillDir(route, root) {
  const url = new URL(route.request().url());
  let rel = decodeURIComponent(url.pathname.replace(/^\/solitaire\/?/, ""));
  if (!rel || rel.endsWith("/")) rel = "index.html";
  const file = readUnder(root, rel);
  if (!file) {
    await route.fulfill({ status: 404, body: rel, contentType: "text/plain" });
    return;
  }
  await route.fulfill({
    status: 200,
    body: readFileSync(file),
    contentType: MIME[extname(file)] || "application/octet-stream",
  });
}

const fp = (page) => page.evaluate(() => {
  const raw = window.__solitaire?.getState?.() ?? null;
  const s = raw ? structuredClone(raw) : null;
  if (s) for (const k of ["startedAt", "pausedAt", "savedAt", "wonAt", "undoUsed"]) delete s[k];
  let elapsed = 0;
  if (raw?.startedAt) {
    let end = Date.now();
    if (raw.pausedAt) end = raw.pausedAt;
    if (raw.wonAt && raw.wonAt < end) end = raw.wonAt;
    elapsed = Math.max(0, end - raw.startedAt);
  }
  const cols = s?.columns;
  const score = Array.isArray(cols) ? cols.reduce((n, pile) => n + pile.length, 0) : null;
  return {
    game: window.__solitaire?.game?.() ?? null,
    state: s ? JSON.stringify(s) : "null",
    moves: s?.moves ?? null,
    undo: window.__solitaire?.historyLength?.() ?? null,
    theme: document.documentElement.dataset.theme || "",
    drawCount: s?.drawCount ?? null,
    score,
    scoreText: (document.getElementById("meter-score")?.textContent || "").trim(),
    dealId: s?.dealId ?? null,
    elapsed,
    timeText: (document.getElementById("meter-time")?.textContent || "").trim(),
    over: !!(raw?.won || raw?.over),
  };
});

function boardSame(a, b) {
  return !!a && !!b && a.game === b.game && a.state === b.state && a.moves === b.moves && a.undo === b.undo;
}

function desc(a, b) {
  if (!a || !b) return `missing snapshot a=${!!a} b=${!!b}`;
  const diff = a.state !== b.state ? " | BOARD DIFFERS" : "";
  return `before game=${a.game} moves=${a.moves} undo=${a.undo} draw=${a.drawCount} score=${a.score} theme=${a.theme} t=${a.elapsed} | after game=${b.game} moves=${b.moves} undo=${b.undo} draw=${b.drawCount} score=${b.score} theme=${b.theme} t=${b.elapsed}${diff}`;
}

function timerNote(before, after, away) {
  const grew = (after?.elapsed ?? 0) - (before?.elapsed ?? 0);
  return `elapsed ${before?.elapsed} -> ${after?.elapsed} (grew ${grew}ms, away ${away}ms) clock ${before?.timeText} -> ${after?.timeText}`;
}

function timerOk(before, after) {
  if (!before || !after) return false;
  if (before.elapsed >= 1000 && after.elapsed < 800) return false;
  if (after.elapsed < before.elapsed - 500) return false;
  // The away gap is frozen. A resume that added a 3s background wait lands past this.
  if (after.elapsed - before.elapsed > 2000) return false;
  return true;
}

async function settle(page) {
  let last = "";
  for (let i = 0; i < 12; i++) {
    await page.waitForFunction(() => !window.__solitaire?.isAnimating?.(), null, { timeout: 3000 }).catch(() => {});
    const now = await page.evaluate(() => {
      const s = window.__solitaire?.getState?.();
      return `${s?.moves}:${window.__solitaire?.historyLength?.()}:${window.__solitaire?.isAnimating?.() ? 1 : 0}:${s?.won ? 1 : 0}:${s?.over ? 1 : 0}`;
    }).catch(() => "x");
    if (now === last && !String(now).includes(":1:")) break;
    last = now;
    await page.waitForTimeout(120);
  }
}

async function playOne(page) {
  // Try every listed move in order until the move count goes up. Some
  // King's Corners deals list a move first that the board will not take.
  const kind = await page.evaluate(() => {
    const api = window.__solitaire;
    const ms = api.listMoves?.() || [];
    if (!ms.length) return "none";
    const ordered = [...ms.filter((x) => x.kind !== "draw" && x.type !== "draw"), ...ms.filter((x) => x.kind === "draw" || x.type === "draw")];
    const before = api.getState()?.moves ?? 0;
    for (const m of ordered) {
      const isDraw = m.kind === "draw" || m.type === "draw";
      let kind;
      if (isDraw) {
        if (api.game() !== "klondike") api.apply({ type: "draw" });
        else api.draw();
        kind = "draw";
      } else if (m.type === "play") {
        api.apply(m);
        kind = "play";
      } else if (m.from && m.to) {
        const r = api.move(m.from, m.to);
        if (r && r.ok === false) api.apply({ type: "move", from: m.from, to: m.to });
        kind = "move";
      } else {
        api.apply(m);
        kind = "apply";
      }
      if ((api.getState()?.moves ?? 0) > before) return kind;
    }
    return "stuck:" + JSON.stringify(ms).slice(0, 200);
  });
  await settle(page);
  return kind;
}

async function redeal(page, game) {
  await page.evaluate((g) => {
    const api = window.__solitaire;
    if (g === "klondike") api.newGame(api.getState()?.drawCount === 3 ? 3 : 1);
    else api.newGame();
  }, game);
  await page.waitForTimeout(250);
  const confirm = page.locator("[data-testid='confirm-ok']");
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.click();
    await page.waitForTimeout(250);
  }
  await settle(page);
}

async function open(ctx, url = BASE) {
  const p = await ctx.newPage();
  await p.goto(url, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.__solitaire, null, { timeout: 15000 });
  await p.waitForTimeout(250);
  return p;
}

async function arm(page, game) {
  await page.evaluate((g) => window.__solitaire.pick(g), game);
  await page.waitForFunction((g) => window.__solitaire.game() === g && window.__solitaire.getState(), game, { timeout: 8000 });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const btn = document.getElementById("btn-theme");
    if (document.documentElement.dataset.theme !== "night") btn?.click();
  });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "night");
  if (game === "klondike") {
    await page.evaluate(() => document.getElementById("btn-draw-3")?.click());
    await page.waitForFunction(() => window.__solitaire.getState()?.drawCount === 3);
    await page.waitForTimeout(200);
  }
}

/** Play until one move sits on top of a previous position and moves >= 3. */
async function prepare(ctx, game) {
  const page = await open(ctx);
  await arm(page, game);
  let pair = null;
  for (let deal = 0; deal < 5 && !pair; deal++) {
    if (deal > 0) await redeal(page, game);
    for (let n = 0; n < 30; n++) {
      const pre = await fp(page);
      if (pre.over) break;
      const kind = await playOne(page);
      const now = await fp(page);
      if (now.over) break;
      if (kind !== "none" && now.moves > pre.moves && now.state !== pre.state && now.undo > pre.undo) {
        pair = { pre, now };
        if (now.moves >= 3) break;
      }
      if (kind === "none" || kind.startsWith("stuck")) break;
    }
    if (pair && pair.now.moves >= 3) break;
    pair = null;
  }
  if (!pair || pair.now.moves < 3) {
    await page.close().catch(() => {});
    return null;
  }
  await page.waitForTimeout(1100);
  const live = await fp(page);
  if (live.state !== pair.now.state || live.moves !== pair.now.moves || live.undo !== pair.now.undo) {
    await page.close().catch(() => {});
    return null;
  }
  return { page, pre: pair.pre, live };
}

async function setVis(page, state) {
  await page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    Object.defineProperty(document, "hidden", { value: state !== "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

async function pageHide(page) {
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
  });
}

async function historyInfo(page) {
  return page.evaluate((key) => {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(key) || "[]"); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    const ids = list.map((row) => row && row.id).filter(Boolean);
    const dup = ids.some((id, i) => ids.indexOf(id) !== i);
    return { ids, dup, n: list.length, rows: list };
  }, HISTORY_KEY);
}

function checkResume(label, before, after, away, game) {
  ok(`${label}: board, moves and undo resume`, boardSame(before, after), desc(before, after));
  ok(`${label}: bedtime theme persists`, before?.theme === "night" && after?.theme === "night", `theme ${before?.theme} -> ${after?.theme}`);
  if (game === "klondike") {
    ok(`${label}: draw count persists`, before?.drawCount === 3 && after?.drawCount === 3, `draw ${before?.drawCount} -> ${after?.drawCount}`);
  }
  if (game === "golf") {
    ok(
      `${label}: score persists`,
      before?.score === after?.score && String(before?.scoreText) === String(after?.scoreText),
      `score ${before?.score} (${before?.scoreText}) -> ${after?.score} (${after?.scoreText})`,
    );
  }
  ok(`${label}: timer continues without the time away`, timerOk(before, after), timerNote(before, after, away));
}

async function checkUndo(label, page, pre) {
  await page.evaluate(() => window.__solitaire.undo());
  await settle(page);
  const undone = await fp(page);
  ok(`${label}: undo once restores the previous position`, boardSame(pre, undone), desc(pre, undone));
  return undone;
}

async function checkHistory(label, page, dealId) {
  const info = await historyInfo(page);
  ok(
    `${label}: history has no duplicate ids and no row for the deal in progress`,
    !info.dup && !info.ids.includes(dealId),
    `rows=${info.n} dup=${info.dup} deal=${dealId} present=${info.ids.includes(dealId)}`,
  );
}

async function runScenarios(eng, browser, opts) {
  for (const game of GAMES) {
    // a. plain reload
    {
      const ctx = await browser.newContext(opts);
      try {
        const prep = await prepare(ctx, game);
        if (!prep) ok(`[${eng}] ${game}: plain reload resumes`, false, "could not play 3 moves");
        else {
          const { page, pre, live } = prep;
          const t0 = Date.now();
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => window.__solitaire, null, { timeout: 15000 });
          await page.waitForTimeout(350);
          const after = await fp(page);
          checkResume(`[${eng}] ${game}: plain reload`, live, after, Date.now() - t0, game);
          await checkUndo(`[${eng}] ${game}: plain reload`, page, pre);
          await checkHistory(`[${eng}] ${game}: plain reload`, page, live.dealId);
        }
      } catch (err) {
        ok(`[${eng}] ${game}: plain reload`, false, err.message.split("\n")[0]);
      }
      await ctx.close().catch(() => {});
    }

    // b. close tab, new tab
    {
      const ctx = await browser.newContext(opts);
      try {
        const prep = await prepare(ctx, game);
        if (!prep) ok(`[${eng}] ${game}: close tab + new tab resumes`, false, "could not play 3 moves");
        else {
          const { page, pre, live } = prep;
          const t0 = Date.now();
          await page.close();
          const next = await open(ctx);
          const after = await fp(next);
          checkResume(`[${eng}] ${game}: close tab + new tab`, live, after, Date.now() - t0, game);
          await checkUndo(`[${eng}] ${game}: close tab + new tab`, next, pre);
          await checkHistory(`[${eng}] ${game}: close tab + new tab`, next, live.dealId);
        }
      } catch (err) {
        ok(`[${eng}] ${game}: close tab + new tab`, false, err.message.split("\n")[0]);
      }
      await ctx.close().catch(() => {});
    }

    // c. background 3s
    {
      const ctx = await browser.newContext(opts);
      try {
        const prep = await prepare(ctx, game);
        if (!prep) ok(`[${eng}] ${game}: background 3s + relaunch resumes`, false, "could not play 3 moves");
        else {
          const { page, pre, live } = prep;
          const t0 = Date.now();
          await setVis(page, "hidden");
          await pageHide(page);
          await page.waitForTimeout(3000);
          await page.close();
          const next = await open(ctx);
          const after = await fp(next);
          checkResume(`[${eng}] ${game}: background 3s + relaunch`, live, after, Date.now() - t0, game);
          await checkUndo(`[${eng}] ${game}: background 3s + relaunch`, next, pre);
          await checkHistory(`[${eng}] ${game}: background 3s + relaunch`, next, live.dealId);
        }
      } catch (err) {
        ok(`[${eng}] ${game}: background 3s + relaunch`, false, err.message.split("\n")[0]);
      }
      await ctx.close().catch(() => {});
    }

    // d1. older tab adopts the newer board, then hide/close does not overwrite it
    {
      const ctx = await browser.newContext(opts);
      try {
        const prep = await prepare(ctx, game);
        if (!prep) ok(`[${eng}] ${game}: older tab adopts newer progress`, false, "could not play 3 moves");
        else {
          const A = prep.page;
          await setVis(A, "hidden");
          const B = await open(ctx);
          let guard = 0;
          let beforeLast = await fp(B);
          while ((await fp(B)).moves < prep.live.moves + 2 && guard < 8) {
            beforeLast = await fp(B);
            await playOne(B);
            guard += 1;
          }
          await B.waitForTimeout(200);
          const newer = await fp(B);
          const playedOn = newer.moves >= prep.live.moves + 2 && newer.state !== prep.live.state && newer.state !== beforeLast.state;
          ok(`[${eng}] ${game}: second tab continues the deal`, playedOn && newer.game === game, desc(prep.live, newer));
          await setVis(A, "visible");
          await A.waitForTimeout(400);
          const shown = await fp(A);
          ok(`[${eng}] ${game}: older tab shows the newer board when it becomes visible`, boardSame(newer, shown), desc(newer, shown));
          ok(`[${eng}] ${game}: older tab keeps bedtime theme`, shown.theme === "night", `theme ${shown.theme}`);
          if (game === "klondike") ok(`[${eng}] ${game}: older tab keeps draw count`, shown.drawCount === 3, `draw ${shown.drawCount}`);
          if (game === "golf") ok(`[${eng}] ${game}: older tab keeps score`, shown.score === newer.score, `score ${newer.score} -> ${shown.score}`);
          // Close the newer tab first. The older tab's hide/close must not put its old board back.
          const frozen = await fp(B);
          const t0 = Date.now();
          await B.close();
          await setVis(A, "hidden");
          await pageHide(A);
          await A.close();
          const next = await open(ctx);
          const after = await fp(next);
          checkResume(`[${eng}] ${game}: relaunch after the older tab closes`, frozen, after, Date.now() - t0, game);
          await next.evaluate(() => window.__solitaire.undo());
          await settle(next);
          const undone = await fp(next);
          ok(
            `[${eng}] ${game}: undo after two-tab resume restores the previous position`,
            boardSame(beforeLast, undone),
            desc(beforeLast, undone),
          );
          await checkHistory(`[${eng}] ${game}: two-tab resume`, next, after.dealId);
        }
      } catch (err) {
        ok(`[${eng}] ${game}: two-tab adopt`, false, err.message.split("\n")[0]);
      }
      await ctx.close().catch(() => {});
    }

    // d2. a move from the older tab must not drop the newer moves
    {
      const ctx = await browser.newContext(opts);
      try {
        const prep = await prepare(ctx, game);
        if (!prep) ok(`[${eng}] ${game}: stale move keeps newer moves`, false, "could not play 3 moves");
        else {
          const A = prep.page;
          const B = await open(ctx);
          for (let i = 0; i < 2; i++) await playOne(B);
          await B.waitForTimeout(200);
          const newer = await fp(B);
          await playOne(A);
          await A.waitForTimeout(200);
          let after = await fp(A);
          let kept = boardSame(newer, after);
          if (!kept && after.moves > newer.moves) {
            await A.evaluate(() => window.__solitaire.undo());
            await settle(A);
            after = await fp(A);
            kept = boardSame(newer, after);
          }
          ok(
            `[${eng}] ${game}: a move in the older tab does not lose the newer moves`,
            kept && after.moves >= newer.moves,
            desc(newer, after),
          );
        }
      } catch (err) {
        ok(`[${eng}] ${game}: stale move keeps newer moves`, false, err.message.split("\n")[0]);
      }
      await ctx.close().catch(() => {});
    }
  }
}

async function versionUpgrade(browser, opts) {
  if (!existsSync(join(V150, "index.html"))) {
    ok("version update resumes a v1.5.0 game", false, `missing ${V150}`);
    return;
  }
  if (!existsSync(join(DIST, "index.html"))) {
    ok("version update resumes a v1.5.0 game", false, `missing ${DIST}`);
    return;
  }
  const ctx = await browser.newContext(opts);
  let serve = V150;
  await ctx.route("**/solitaire/**", (route) => fulfillDir(route, serve));
  try {
    const page = await open(ctx);
    const oldLabel = await page.locator("[data-testid='app-version']").textContent();
    ok("version update starts on v1.5.0", (oldLabel || "").includes("v1.5.0"), oldLabel || "");
    await arm(page, "klondike");
    let pair = null;
    for (let n = 0; n < 30 && !pair; n++) {
      const pre = await fp(page);
      const kind = await playOne(page);
      const now = await fp(page);
      if (kind !== "none" && now.moves >= 3 && now.state !== pre.state) pair = { pre, now };
    }
    if (!pair) {
      ok("version update resumes a v1.5.0 game", false, "could not play 3 moves on v1.5.0");
    } else {
      await page.waitForTimeout(400);
      const live = await fp(page);
      serve = DIST;
      const t0 = Date.now();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => window.__solitaire, null, { timeout: 15000 });
      await page.waitForTimeout(400);
      const after = await fp(page);
      checkResume(`version update v1.5.0 -> v${APP_VERSION}`, live, after, Date.now() - t0, "klondike");
      await page.evaluate(() => document.querySelector("[data-testid='btn-home']")?.click());
      await page.waitForSelector("[data-testid='app-version']", { timeout: 5000 });
      const label = await page.locator("[data-testid='app-version']").textContent();
      ok(`version update menu shows v${APP_VERSION}`, (label || "").includes(`v${APP_VERSION}`), label || "");
    }
  } catch (err) {
    ok("version update", false, err.message.split("\n")[0]);
  }
  await ctx.close().catch(() => {});
}

async function historyWin(browser, opts) {
  const ctx = await browser.newContext(opts);
  try {
    const prep = await prepare(ctx, "klondike");
    if (!prep) {
      ok("resumed klondike win writes one history row", false, "could not play 3 moves");
      await ctx.close();
      return;
    }
    const { page, live } = prep;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire?.getState?.()?.dealId, null, { timeout: 15000 });
    await page.waitForTimeout(300);
    const resumed = await fp(page);
    ok("win setup resumes the in-progress deal first", boardSame(live, resumed), desc(live, resumed));
    const dealId = resumed.dealId;
    const placed = await page.evaluate(() => {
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
      window.__solitaire.setState(s);
      const r = window.__solitaire.move({ zone: "tableau", index: 0, count: 1 }, { zone: "foundation", index: 0 });
      const now = window.__solitaire.getState();
      return { ok: !!r?.ok, reason: r?.reason || "", won: !!now?.won, dealId: now?.dealId || null };
    });
    await settle(page);
    const info = await historyInfo(page);
    const rows = info.rows.filter((row) => row && row.id === dealId);
    ok(
      "resumed klondike win writes exactly one history row",
      placed.won && placed.dealId === dealId && rows.length === 1 && rows[0].won === true && rows[0].end === "win" && !info.dup,
      `move=${placed.ok}/${placed.reason} won=${placed.won} rows=${rows.length} dup=${info.dup} end=${rows[0]?.end}`,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire, null, { timeout: 15000 });
    await page.waitForTimeout(400);
    const game = await page.evaluate(() => window.__solitaire.game());
    ok("bare reload after a win does not resume the won game", game === null, `game=${game}`);
    await page.evaluate(() => window.__solitaire.pick("klondike"));
    await page.waitForFunction(() => window.__solitaire.game() === "klondike" && window.__solitaire.getState(), null, { timeout: 8000 });
    await page.waitForTimeout(250);
    const saved = await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem("grok-solitaire-v1") || "null");
      return { dealId: raw?.saved?.state?.dealId ?? null, moves: raw?.saved?.state?.moves ?? null, won: !!raw?.saved?.state?.won };
    });
    ok(
      "new deal replaces the saved game",
      !!saved.dealId && saved.dealId !== dealId && saved.won === false,
      `saved=${saved.dealId} moves=${saved.moves} wonDeal=${dealId}`,
    );
  } catch (err) {
    ok("history win", false, err.message.split("\n")[0]);
  }
  await ctx.close().catch(() => {});
}

async function zeroMovePicker(browser, opts) {
  const ctx = await browser.newContext(opts);
  try {
    const page = await open(ctx);
    await page.evaluate(() => window.__solitaire.pick("klondike"));
    await page.waitForFunction(() => window.__solitaire.game() === "klondike");
    await page.waitForTimeout(300);
    const moves = await page.evaluate(() => window.__solitaire.getState()?.moves);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__solitaire, null, { timeout: 15000 });
    await page.waitForTimeout(300);
    const game = await page.evaluate(() => window.__solitaire.game());
    ok("a deal with 0 moves lands on the Games picker", moves === 0 && game === null, `moves=${moves} game=${game}`);
  } catch (err) {
    ok("a deal with 0 moves lands on the Games picker", false, err.message.split("\n")[0]);
  }
  await ctx.close().catch(() => {});
}

for (const eng of ENGINES) {
  const bt = eng === "webkit" ? webkit : chromium;
  let browser;
  try {
    browser = await bt.launch(eng === "webkit" ? {} : { executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  } catch (err) {
    skip(`[${eng}]`, `browser unavailable (${err.message.split("\n")[0]})`);
    continue;
  }
  const opts = eng === "webkit" ? { ...devices["iPhone 13"] } : { viewport: { width: 1280, height: 800 } };
  try {
    await runScenarios(eng, browser, opts);
    if (eng === "chromium") {
      await versionUpgrade(browser, opts);
      await historyWin(browser, opts);
      await zeroMovePicker(browser, opts);
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

console.log(`\nresume-verify: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
