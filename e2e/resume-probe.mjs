// Repro probe: does an in-progress game survive leaving and coming back?
import { chromium, webkit, devices } from "playwright-core";
const BASE = process.env.BASE || "http://127.0.0.1:4173/solitaire/";
const GAMES = (process.env.GAMES || "klondike,freecell,golf,kings").split(",");
const ENGINES = (process.env.ENGINES || "chromium,webkit").split(",");
let pass = 0, fail = 0;
const ok = (n, c, note = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n}${note ? " — " + note : ""}`); };
const fp = (page) => page.evaluate(() => {
  const s = structuredClone(window.__solitaire?.getState?.() ?? null);
  if (s) for (const k of ["startedAt", "pausedAt", "savedAt", "wonAt", "undoUsed"]) delete s[k];
  return { game: window.__solitaire?.game?.(), state: JSON.stringify(s), moves: s?.moves, undo: window.__solitaire?.historyLength?.(), time: document.getElementById("meter-time")?.textContent, theme: document.documentElement.dataset.theme };
});
const play = (page, n) => page.evaluate((n) => {
  for (let i = 0; i < n; i++) {
    const ms = window.__solitaire.listMoves();
    const m = ms.find((x) => !(x.kind === "draw" || x.type === "draw")) || ms[0];
    if (!m) return false;
    if (m.kind === "draw" || m.type === "draw") window.__solitaire.draw();
    else if (m.from && m.to) window.__solitaire.move(m.from, m.to);
    else window.__solitaire.apply(m);
  }
  return true;
}, n);
async function open(ctx, url = BASE) { const p = await ctx.newPage(); await p.goto(url); await p.waitForFunction(() => window.__solitaire); await p.waitForTimeout(400); return p; }
async function start(ctx, game) {
  const p = await open(ctx);
  await p.evaluate((g) => window.__solitaire.pick(g), game);
  await p.waitForTimeout(300);
  for (let i = 0; i < 20 && !((await p.evaluate(() => window.__solitaire.getState()?.moves)) >= 3); i++) { await p.waitForFunction(() => !window.__solitaire?.isAnimating?.(), null, { timeout: 3000 }).catch(() => {}); await play(p, 1); await p.waitForTimeout(250); }
  await p.waitForTimeout(1500);
  return p;
}
const same = (a, b) => a.game === b.game && a.state === b.state && a.undo === b.undo && a.theme === b.theme;
const desc = (a, b) => `before game=${a.game} moves=${a.moves} undo=${a.undo} t=${a.time} theme=${a.theme} | after game=${b.game} moves=${b.moves} undo=${b.undo} t=${b.time} theme=${b.theme}${a.state !== b.state ? " | BOARD DIFFERS" : ""}`;
for (const eng of ENGINES) {
  const bt = eng === "webkit" ? webkit : chromium;
  const browser = await bt.launch(eng === "webkit" ? {} : { executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const opts = eng === "webkit" ? { ...devices["iPhone 13"] } : { viewport: { width: 1280, height: 800 } };
  for (const game of GAMES) {
    // S1 reload
    let ctx = await browser.newContext(opts); let p = await start(ctx, game); let a = await fp(p);
    await p.reload(); await p.waitForFunction(() => window.__solitaire); await p.waitForTimeout(500); let b = await fp(p);
    ok(`[${eng}] ${game}: plain reload resumes`, same(a, b), desc(a, b)); await ctx.close();
    // S2 close tab, new tab
    ctx = await browser.newContext(opts); p = await start(ctx, game); a = await fp(p);
    await p.close(); p = await open(ctx); b = await fp(p);
    ok(`[${eng}] ${game}: close tab + new tab resumes`, same(a, b), desc(a, b)); await ctx.close();
    // S3 background: hidden + pagehide, wait, new load
    ctx = await browser.newContext(opts); p = await start(ctx, game); a = await fp(p);
    await p.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
    await p.waitForTimeout(3000); await p.close(); p = await open(ctx); b = await fp(p);
    ok(`[${eng}] ${game}: background 3s + relaunch resumes`, same(a, b), desc(a, b)); await ctx.close();
    // S4 two tabs: A stale, B continues, then A is hidden/closed
    ctx = await browser.newContext(opts); const A = await start(ctx, game); const B = await open(ctx);
    for (let i = 0; i < 2; i++) { await B.waitForFunction(() => !window.__solitaire?.isAnimating?.(), null, { timeout: 3000 }).catch(() => {}); await play(B, 1); await B.waitForTimeout(250); } await B.waitForTimeout(500); a = await fp(B);
    await B.close();
    await A.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })); });
    await A.close(); p = await open(ctx); b = await fp(p);
    ok(`[${eng}] ${game}: older second tab does not overwrite newer progress`, same(a, b), desc(a, b)); await ctx.close();
  }
  await browser.close();
}
console.log(`\nresume-probe: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
