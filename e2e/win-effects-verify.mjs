// Win effects. Desktop 1280×800 and phone 390×844.
// GITHUB_PAGES=true npx vite build && GITHUB_PAGES=true npx vite preview --host 127.0.0.1 --port 4173 --strictPort
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit, devices } from "playwright-core";
import { winEffectsPlan } from "../src/win-effects-plan.js";

const MAGENTA = [255, 0, 220];
const QA_SHOTS = process.env.FRONT_SHOTS || "/workspace/qa/solitaire-v152-evidence";
mkdirSync(QA_SHOTS, { recursive: true });

/** Read one pixel from an 8-bit RGB or RGBA PNG buffer. */
function pngPixel(buf, x, y) {
  if (buf[0] !== 0x89 || buf[1] !== 0x50) throw new Error("not a png");
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const parts = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") parts.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`unsupported png ${bitDepth}/${colorType}`);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  let src = 0;
  for (let row = 0; row < height; row++) {
    const filter = raw[src++];
    const destOff = row * stride;
    for (let i = 0; i < stride; i++) {
      const v = raw[src + i];
      const a = i >= bpp ? out[destOff + i - bpp] : 0;
      const b = row > 0 ? out[destOff - stride + i] : 0;
      const c = row > 0 && i >= bpp ? out[destOff - stride + i - bpp] : 0;
      let val;
      if (filter === 0) val = v;
      else if (filter === 1) val = (v + a) & 255;
      else if (filter === 2) val = (v + b) & 255;
      else if (filter === 3) val = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        val = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else throw new Error("bad png filter " + filter);
      out[destOff + i] = val;
    }
    src += stride;
  }
  if (x < 0 || y < 0 || x >= width || y >= height) return { r: 0, g: 0, b: 0, a: 0, width, height };
  const i = (Math.round(y) * width + Math.round(x)) * bpp;
  return { r: out[i], g: out[i + 1], b: out[i + 2], a: bpp === 4 ? out[i + 3] : 255, width, height };
}

/**
 * Freeze the live 2d context, paint a magenta square over the card, screenshot
 * the page, and check that pixel. Canvas getImageData alone cannot prove paint
 * order; the composited screenshot can.
 */
async function paintOrderOverCard(page) {
  const placed = await page.evaluate((rgb) => {
    const canvas = document.querySelector('canvas[data-testid="win-fx"]');
    const modal = document.querySelector("[data-testid='win-modal']");
    if (!canvas || !modal) return { ok: false, reason: "missing" };
    const ctx = canvas.getContext("2d");
    const silent = () => {};
    for (const key of Object.getOwnPropertyNames(CanvasRenderingContext2D.prototype)) {
      if (typeof ctx[key] === "function" && key !== "putImageData" && key !== "getImageData") ctx[key] = silent;
    }
    const r = modal.getBoundingClientRect();
    const cssX = r.x + r.width / 2;
    const cssY = r.y + r.height * 0.35;
    const scaleX = canvas.width / canvas.clientWidth;
    const scaleY = canvas.height / canvas.clientHeight;
    const px = Math.round(cssX * scaleX);
    const py = Math.round(cssY * scaleY);
    const size = Math.max(16, Math.round(20 * scaleX));
    const img = CanvasRenderingContext2D.prototype.createImageData.call(ctx, size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2]; img.data[i + 3] = 255;
    }
    // putImageData may also have been silenced; write through the prototype.
    CanvasRenderingContext2D.prototype.putImageData.call(ctx, img, px - (size >> 1), py - (size >> 1));
    return { ok: true, cssX, cssY, clientW: canvas.clientWidth, clientH: canvas.clientHeight, pe: getComputedStyle(canvas).pointerEvents };
  }, MAGENTA);
  if (!placed.ok) return placed;
  const buf = await page.screenshot({ type: "png", animations: "disabled" });
  const scale = buf && 1;
  // map css to screenshot pixels using png width / css layout width
  const peek = pngPixel(buf, 0, 0);
  const sx = Math.round(placed.cssX * (peek.width / placed.clientW));
  const sy = Math.round(placed.cssY * (peek.width / placed.clientW));
  const pix = pngPixel(buf, sx, sy);
  const dist = Math.hypot(pix.r - MAGENTA[0], pix.g - MAGENTA[1], pix.b - MAGENTA[2]);
  return { ...placed, sx, sy, pix, dist, inFront: dist < 80, shotW: pix.width, shotH: pix.height, scale };
}

function spawned(plan) {
  const confetti = plan.kind === "confetti" || plan.kind === "both" ? plan.confetti : 0;
  const bursts = plan.kind === "fireworks" || plan.kind === "both" ? plan.bursts : 0;
  const sparks = bursts ? plan.sparks : 0;
  const crackle = bursts && !plan.gentle ? plan.crackle || 0 : 0;
  return confetti + bursts * (1 + sparks + crackle);
}

const BASE = process.env.BASE || "http://127.0.0.1:4173/solitaire/";
const APP_VERSION = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8")).version;
const SH = "/workspace/sol-wineffects/evidence";
mkdirSync(SH, { recursive: true });

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const results = [];
const ok = (name, cond, note = "") => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${note ? " — " + note : ""}`);
};

const VPS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
};

async function newPage(P, extra = {}) {
  const ctx = await browser.newContext({ ...VPS[P], ...extra });
  const page = await ctx.newPage();
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") page.errs.push(m.text());
  });
  return [ctx, page];
}

async function setTheme(page, night) {
  const cur = await page.evaluate(() => document.documentElement.dataset.theme);
  if ((cur === "night") !== night) {
    if (await page.locator("#overlay:not([hidden]) .modal").isVisible().catch(() => false)) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(180);
    }
    await page.click("#btn-theme");
    await page.waitForTimeout(180);
  }
}

async function openGame(page, game, query = "") {
  await page.goto(`${BASE}?game=${game}${query}`);
  await page.waitForSelector("#btn-theme");
  await page.waitForTimeout(250);
}

async function readFx(page) {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll('canvas[data-testid="win-fx"]')];
    const canvas = canvases[0];
    const modal = document.querySelector("[data-testid='win-modal']");
    const celebrate = document.querySelector("[data-testid='celebrate']");
    const fx = window.__winFx;
    return {
      canvases: canvases.length,
      kind: canvas?.dataset.kind || "",
      gentle: canvas?.dataset.gentle || "",
      particles: Number(canvas?.dataset.particles || 0),
      game: canvas?.dataset.game || "",
      pe: canvas ? getComputedStyle(canvas).pointerEvents : "",
      raf: !!fx?.raf?.(),
      active: !!fx?.active?.(),
      glow: !!modal?.classList.contains("win-glow"),
      win: !!modal?.classList.contains("win"),
      cascade: celebrate?.dataset.cascade ?? "",
      cards: document.querySelectorAll(".cascade-card").length,
      dim: !!celebrate?.classList.contains("dim"),
      duration: fx?.plan?.()?.durationMs ?? 0,
      planKind: fx?.plan?.()?.kind || "",
      won: !!window.__solitaire?.getState?.()?.won,
      over: !!window.__solitaire?.getState?.()?.over,
    };
  });
}

async function winKlondike(page, extra = {}) {
  return page.evaluate((extra) => {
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
    s.moves = Math.max(s.moves || 0, 41);
    if (extra.drawCount) s.drawCount = extra.drawCount;
    if (extra.pick) s.pick = extra.pick;
    else delete s.pick;
    if (extra.keepDaily) s.daily = s.daily || extra.keepDaily;
    else delete s.daily;
    window.__solitaire.setState(s);
    return window.__solitaire.move({ zone: "tableau", index: 0 }, { zone: "foundation", index: 0 });
  }, extra);
}

async function winFreeCell(page) {
  return page.evaluate(() => {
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
    delete s.pick;
    delete s.daily;
    window.__solitaire.setState(s);
    return window.__solitaire.move({ zone: "cascade", index: 0 }, { zone: "foundation", index: 3 });
  });
}

async function winGolf(page) {
  return page.evaluate(() => {
    const s = structuredClone(window.__solitaire.getState());
    const all = [];
    for (const su of ["spades", "hearts", "diamonds", "clubs"]) {
      for (let r = 1; r <= 13; r++) all.push({ id: `${su}-${r}`, suit: su, rank: r, faceUp: true });
    }
    const by = Object.fromEntries(all.map((c) => [c.id, { ...c }]));
    const rest = all.filter((c) => c.id !== "diamonds-5" && c.id !== "hearts-4");
    s.columns = Array.from({ length: 7 }, () => []);
    s.columns[3] = [{ ...by["diamonds-5"], faceUp: true }];
    s.waste = [...rest.slice(0, 30).map((c) => ({ ...c, faceUp: true })), { ...by["hearts-4"], faceUp: true }];
    s.stock = rest.slice(30, 32).map((c) => ({ ...c, faceUp: false }));
    s.over = false;
    s.wonAt = null;
    delete s.pick;
    delete s.daily;
    window.__solitaire.setState(s);
    return window.__solitaire.move({ type: "play", col: 3 });
  });
}

async function winKings(page) {
  return page.evaluate(() => {
    const s = structuredClone(window.__solitaire.getState());
    const mk = (su, r) => ({ id: `${su}-${r}`, suit: su, rank: r, faceUp: true });
    const corner = (a, b) => Array.from({ length: 13 }, (_, i) => mk(i % 2 === 0 ? a : b, 13 - i));
    s.corners = [corner("spades", "hearts"), corner("hearts", "spades"), corner("clubs", "diamonds"), corner("diamonds", "clubs")];
    const ace = s.corners[0].pop();
    s.sides = [[ace], [], [], []];
    s.stock = [];
    s.waste = [];
    s.won = false;
    s.wonAt = null;
    s.stuck = false;
    s.idlePasses = 0;
    delete s.pick;
    delete s.daily;
    window.__solitaire.setState(s);
    return window.__solitaire.move({ zone: "side", index: 0, count: 1 }, { zone: "corner", index: 0 });
  });
}

async function hitButton(page, act) {
  const btn = page.locator(`[data-testid="win-modal"] [data-act="${act}"]`).first();
  await btn.scrollIntoViewIfNeeded();
  return btn.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, 1), window.innerWidth - 2);
    const y = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 2);
    const top = document.elementFromPoint(x, y);
    const canvas = document.querySelector('canvas[data-testid="win-fx"]');
    return {
      pe: canvas ? getComputedStyle(canvas).pointerEvents : "none",
      hit: !!(top && (top === el || el.contains(top))),
      tag: top?.tagName || "",
      act: top?.closest?.("[data-act]")?.dataset?.act || "",
    };
  });
}

function note(fx) {
  return JSON.stringify({
    canvases: fx.canvases, kind: fx.kind, gentle: fx.gentle, particles: fx.particles,
    raf: fx.raf, active: fx.active, cascade: fx.cascade, cards: fx.cards, glow: fx.glow, pe: fx.pe,
  });
}

const classicParticles = {
  desktop: spawned(winEffectsPlan({ game: "klondike" })),
  phone: spawned(winEffectsPlan({ game: "klondike", narrow: true })),
};
const bedtimeParticles = {
  desktop: spawned(winEffectsPlan({ game: "klondike", bedtime: true })),
  phone: spawned(winEffectsPlan({ game: "klondike", bedtime: true, narrow: true })),
};
const bothParticles = spawned(winEffectsPlan({ game: "klondike", drawCount: 3 }));

for (const P of ["desktop", "phone"]) {
  let [ctx, page] = await newPage(P);
  if (P === "desktop") {
    await page.goto(BASE);
    await page.waitForSelector("[data-testid='app-version']");
    const ver = (await page.locator("[data-testid='app-version']").textContent())?.trim() || "";
    ok(`i menu shows v${APP_VERSION}`, ver.startsWith(`v${APP_VERSION} · `), ver);
  }
  await openGame(page, "klondike");
  await setTheme(page, false);
  const move = await winKlondike(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SH}/win-classic-${P === "phone" ? "390x844" : "1280x800"}.png` });
  let fx = await readFx(page);
  ok(`${P} a classic klondike confetti`, move?.ok === true && fx.canvases === 1 && fx.kind === "confetti" && fx.gentle === "0" && fx.raf && fx.particles === classicParticles[P] && fx.cascade === "16" && fx.cards === 16 && fx.pe === "none", `${note(fx)} move ${move?.ok}`);
  const stack = await page.evaluate(() => {
    const canvas = document.querySelector('canvas[data-testid="win-fx"]');
    const overlay = document.getElementById("overlay");
    return {
      canvas: canvas ? Number(getComputedStyle(canvas).zIndex) : -1,
      overlay: overlay ? Number(getComputedStyle(overlay).zIndex) : -1,
    };
  });
  ok(`${P} fireworks sit in front of the win dialog`, stack.canvas > stack.overlay && stack.overlay >= 1, JSON.stringify(stack));
  const order = await paintOrderOverCard(page);
  const frontShot = `${QA_SHOTS}/after-chromium-${P === "phone" ? "phone-390x844" : "desktop-1280x800"}.png`;
  await page.screenshot({ path: frontShot, animations: "disabled" });
  ok(`${P} a lit canvas pixel paints over the card`, order.inFront, JSON.stringify({ dist: order.dist, pix: order.pix, pe: order.pe, at: [order.cssX, order.cssY] }));
  const hit = await hitButton(page, "again");
  ok(`${P} e play again is clickable`, hit.pe === "none" && hit.hit, JSON.stringify(hit));
  await page.locator('[data-testid="win-modal"] [data-act="again"]').click();
  await page.waitForTimeout(250);
  fx = await readFx(page);
  ok(`${P} e play again stops effects`, fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));

  await winKlondike(page);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(50);
  fx = await readFx(page);
  ok(`${P} f visibility hidden stops effects`, fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  if (P === "desktop") {
    await winKlondike(page);
    await page.waitForTimeout(200);
    const wait = await page.evaluate(() => (window.__winFx.plan()?.durationMs || 3200) + 1500);
    await page.waitForTimeout(wait);
    fx = await readFx(page);
    ok("g effect ends on its own", fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
  }

  await setTheme(page, true);
  await winKlondike(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SH}/win-bedtime-${P === "phone" ? "390x844" : "1280x800"}.png` });
  fx = await readFx(page);
  ok(`${P} c bedtime is gentler`, fx.canvases === 1 && fx.gentle === "1" && fx.kind === "confetti" && fx.particles === bedtimeParticles[P] && fx.particles < classicParticles[P] && fx.cascade === "7" && fx.dim, note(fx));
  await setTheme(page, false);

  if (P === "desktop") {
    await winKlondike(page, { drawCount: 3 });
    await page.waitForTimeout(200);
    fx = await readFx(page);
    ok("b klondike draw 3 is both", fx.kind === "both" && fx.canvases === 1 && fx.particles === bothParticles, note(fx));
    await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
    await page.waitForTimeout(250);
    fx = await readFx(page);
    ok("e navigation (popstate) stops effects", fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
  }
  ok(`${P} h no console errors (klondike)`, !page.errs.length, page.errs.join(" | "));
  await ctx.close();

  [ctx, page] = await newPage(P);
  await openGame(page, "freecell");
  await setTheme(page, false);
  const fc = await winFreeCell(page);
  await page.waitForTimeout(300);
  fx = await readFx(page);
  ok(`${P} b freecell fireworks`, fc?.ok === true && fx.canvases === 1 && fx.kind === "fireworks" && fx.game === "freecell" && fx.gentle === "0", `${note(fx)} ${fc?.reason || ""}`);
  const fcHit = await hitButton(page, "new");
  ok(`${P} e freecell new deal is clickable`, fcHit.pe === "none" && fcHit.hit, JSON.stringify(fcHit));
  await page.locator('[data-testid="win-modal"] [data-act="new"]').click();
  await page.waitForTimeout(250);
  fx = await readFx(page);
  ok(`${P} e freecell new deal stops effects`, fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
  ok(`${P} h no console errors (freecell)`, !page.errs.length, page.errs.join(" | "));
  await ctx.close();

  [ctx, page] = await newPage(P);
  await openGame(page, "golf");
  await setTheme(page, false);
  const golf = await winGolf(page);
  await page.waitForTimeout(300);
  fx = await readFx(page);
  ok(`${P} b golf confetti`, golf?.ok === true && fx.canvases === 1 && fx.kind === "confetti" && fx.game === "golf" && fx.cascade === "16", `${note(fx)} ${golf?.reason || ""}`);
  const replayHit = await hitButton(page, "replay");
  ok(`${P} e golf replay is clickable`, replayHit.pe === "none" && replayHit.hit, JSON.stringify(replayHit));
  await page.locator('[data-testid="win-modal"] [data-act="replay"]').click();
  await page.waitForTimeout(250);
  fx = await readFx(page);
  ok(`${P} e golf replay stops effects`, fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
  ok(`${P} h no console errors (golf)`, !page.errs.length, page.errs.join(" | "));
  await ctx.close();

  [ctx, page] = await newPage(P);
  await openGame(page, "kings");
  await setTheme(page, false);
  const kings = await winKings(page);
  await page.waitForTimeout(300);
  fx = await readFx(page);
  ok(`${P} b kings confetti`, kings?.ok === true && fx.canvases === 1 && fx.kind === "confetti" && fx.game === "kings", `${note(fx)} ${kings?.reason || ""}`);
  await page.locator('[data-testid="win-modal"] [data-act="replay"]').click();
  await page.waitForTimeout(250);
  fx = await readFx(page);
  ok(`${P} e kings replay stops effects`, fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
  ok(`${P} h no console errors (kings)`, !page.errs.length, page.errs.join(" | "));
  await ctx.close();

  [ctx, page] = await newPage(P, { reducedMotion: "reduce" });
  await openGame(page, "klondike");
  await setTheme(page, false);
  await winKlondike(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SH}/win-reduced-${P === "phone" ? "390x844" : "1280x800"}.png` });
  fx = await readFx(page);
  ok(`${P} d reduced motion is glow only`, fx.canvases === 0 && fx.glow && fx.win && fx.raf === false && fx.cascade === "0" && fx.cards === 0 && fx.planKind === "glow", note(fx));
  ok(`${P} h no console errors (reduced)`, !page.errs.length, page.errs.join(" | "));
  await ctx.close();
}

{
  const [ctx, page] = await newPage("desktop");
  await openGame(page, "klondike", "&daily=1");
  await setTheme(page, false);
  const daily = await winKlondike(page, { keepDaily: "2026-11-20" });
  await page.waitForTimeout(250);
  const fx = await readFx(page);
  const dailyOn = await page.evaluate(() => window.__solitaire.getState().daily);
  ok("b daily deal fireworks", daily?.ok === true && !!dailyOn && fx.kind === "fireworks" && fx.canvases === 1 && fx.game === "klondike", `${note(fx)} daily ${dailyOn || ""}`);
  const daily3 = await winKlondike(page, { keepDaily: "2026-11-20", drawCount: 3 });
  await page.waitForTimeout(200);
  const fx3 = await readFx(page);
  ok("b daily draw 3 is both", daily3?.ok === true && fx3.kind === "both" && fx3.canvases === 1 && fx3.particles === bothParticles, `${note(fx3)} ${daily3?.reason || ""}`);
  ok("h no console errors (daily)", !page.errs.length, page.errs.join(" | "));
  await ctx.close();
}

{
  const [ctx, page] = await newPage("desktop");
  await page.goto(BASE);
  await page.waitForSelector("[data-testid='app-version']");
  const today = await page.evaluate(() => window.__solitaire.pickToday());
  if (today?.game === "klondike") {
    await openGame(page, "klondike", "&pick=1");
    await setTheme(page, false);
    const moved = await winKlondike(page, { pick: today.date || "1" });
    await page.waitForTimeout(250);
    const fx = await readFx(page);
    ok("b grok pick is both", moved?.ok === true && fx.kind === "both" && fx.canvases === 1, note(fx));
  } else {
    console.log(`NOTE today's Grok's pick is ${today?.game || "unknown"} (${today?.date || ""}), not klondike. Injecting state.pick for a Klondike both.`);
    await openGame(page, "klondike");
    await setTheme(page, false);
    const moved = await winKlondike(page, { pick: "2026-11-18" });
    await page.waitForTimeout(250);
    const fx = await readFx(page);
    ok("b grok pick is both", moved?.ok === true && fx.kind === "both" && fx.canvases === 1 && fx.particles === bothParticles, `${note(fx)} ${moved?.reason || ""}`);
  }
  ok("h no console errors (pick)", !page.errs.length, page.errs.join(" | "));
  await ctx.close();
}

{
  let wk;
  try {
    wk = await webkit.launch();
  } catch (e) {
    ok("webkit iPhone 13 available", false, e.message.split("\n")[0]);
    wk = null;
  }
  if (wk) {
    const ctx = await wk.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    page.errs = [];
    page.on("pageerror", (e) => page.errs.push(e.message));
    await openGame(page, "klondike");
    await setTheme(page, false);
    const move = await winKlondike(page, { drawCount: 3 });
    await page.waitForTimeout(600);
    const stack = await page.evaluate(() => {
      const canvas = document.querySelector('canvas[data-testid="win-fx"]');
      const overlay = document.getElementById("overlay");
      return {
        canvas: canvas ? Number(getComputedStyle(canvas).zIndex) : -1,
        overlay: overlay ? Number(getComputedStyle(overlay).zIndex) : -1,
        pe: canvas ? getComputedStyle(canvas).pointerEvents : "",
        kind: canvas?.dataset.kind || "",
      };
    });
    ok("webkit iPhone 13 fireworks sit in front of the win dialog", stack.canvas > stack.overlay && stack.overlay >= 1, JSON.stringify(stack));
    const order = await paintOrderOverCard(page);
    await page.screenshot({ path: `${QA_SHOTS}/after-webkit-iphone13.png`, animations: "disabled" });
    ok("webkit iPhone 13 a lit canvas pixel paints over the card", order.inFront, JSON.stringify({ dist: order.dist, pix: order.pix, pe: order.pe }));
    const hit = await hitButton(page, "again");
    ok("webkit iPhone 13 play again is clickable", hit.pe === "none" && hit.hit && move?.ok === true, JSON.stringify(hit));
    await page.locator('[data-testid="win-modal"] [data-act="again"]').click();
    await page.waitForTimeout(250);
    const fx = await readFx(page);
    ok("webkit iPhone 13 play again stops effects", fx.canvases === 0 && fx.raf === false && fx.active === false, note(fx));
    ok("webkit iPhone 13 no console errors", !page.errs.length, page.errs.join(" | "));
    await ctx.close();
    await wk.close();
  }
}

await browser.close();
const failed = results.filter((row) => !row.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
