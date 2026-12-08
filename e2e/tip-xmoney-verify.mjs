// X Money tip option beside Bitcoin, and the win-screen "Donate with X Money" link. v1.5.6.
// GITHUB_PAGES=true npm run build, then the preview on :4173 serves dist/.
//   SHOTS=/workspace/qa/solitaire-v156-evidence BASE=http://127.0.0.1:4173/solitaire/ node e2e/tip-xmoney-verify.mjs
import { mkdirSync } from "node:fs";
import { chromium, webkit, devices } from "playwright-core";

const BASE = process.env.BASE || "http://127.0.0.1:4173/solitaire/";
const SHOTS = process.env.SHOTS || "/workspace/qa/solitaire-v154-evidence/r2";
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const BTC = "bc1qqhkwfx9l7umufx66s8kzep8yamtvhafea73fdj";
const BTC_URI = `bitcoin:${BTC}`;
const X_URL = "https://x.com/ZeusRadls";
const X_LABEL = "Send a tip with X Money on X";
const X_WORDS = X_LABEL.split(/\s+/).filter(Boolean);
const WIN_LABEL = "Donate with X Money";
const BTC_LABEL = "Donate BTC for tokens for Grok Bot";
const WIN_WORDS = WIN_LABEL.split(/\s+/).filter(Boolean);
const BTC_WORDS = BTC_LABEL.split(/\s+/).filter(Boolean);
const GC_RE = /goatcounter\.com|gc\.zgo\.at/i;
const STACK_MAX = 420;

mkdirSync(SHOTS, { recursive: true });

const results = [];
const ok = (name, cond, note = "") => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${note ? " — " + note : ""}`);
};

function isXProfile(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "");
    return parsed.protocol === "https:" && parsed.hostname === "x.com" && path === "/ZeusRadls" && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function ignoreConsole(text, url = "") {
  const blob = `${text} ${url}`;
  if (/favicon/i.test(blob) && /404|not found|failed to load/i.test(blob)) return true;
  // This sandbox's WebKit has no TLS. The font preconnect is existing markup.
  if (/TLS support is not available/i.test(blob)) return true;
  return false;
}

function attachWatch(ctx) {
  const gc = [];
  ctx.on("request", (req) => {
    if (GC_RE.test(req.url())) gc.push(req.url());
  });
  return gc;
}

function watchPage(page) {
  const errs = [];
  page.on("pageerror", (err) => errs.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    const url = msg.location()?.url || "";
    if (ignoreConsole(text, url)) return;
    errs.push(text);
  });
  return errs;
}

async function openTip(page) {
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector('[data-testid="picker-tip"]', { timeout: 15000 });
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });
  await page.locator('[data-testid="picker-tip"]').click();
  await page.waitForSelector("[data-testid=tip-panel]", { timeout: 10000 });
  await page.waitForSelector('[data-testid="tip-btc-qr"] svg', { timeout: 8000 });
}

// First and last glyph of each word must share a line box. Mid-word wrap fails this.
function wordBreakScript() {
  return ({ words, selector }) => {
    const el = document.querySelector(selector);
    if (!el) return { ok: false, reason: "missing", selector };
    const raw = el.textContent || "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node);
    const charRect = (index) => {
      let left = index;
      for (const textNode of nodes) {
        const len = textNode.data.length;
        if (left < len) {
          const range = document.createRange();
          range.setStart(textNode, left);
          range.setEnd(textNode, left + 1);
          const rects = [...range.getClientRects()];
          return rects[0] || range.getBoundingClientRect();
        }
        left -= len;
      }
      return null;
    };
    const broken = [];
    let searchFrom = 0;
    for (const word of words) {
      const start = raw.indexOf(word, searchFrom);
      if (start < 0) {
        broken.push({ word, reason: "missing" });
        continue;
      }
      const end = start + word.length - 1;
      const first = charRect(start);
      const last = charRect(end);
      searchFrom = start + word.length;
      if (!first || !last || first.width === 0 || last.width === 0) {
        broken.push({ word, reason: "no-rect" });
        continue;
      }
      const slop = Math.min(first.height, last.height) * 0.45;
      if (Math.abs(first.top - last.top) > slop) {
        broken.push({ word, firstTop: first.top, lastTop: last.top, firstLeft: first.left, lastLeft: last.left });
      }
    }
    return { ok: broken.length === 0, text: raw.trim(), words, broken };
  };
}

async function layoutOf(page) {
  return page.evaluate(() => {
    const btc = document.querySelector('[data-testid="tip-btc"]');
    const x = document.querySelector('[data-testid="tip-x"]');
    const link = document.querySelector('[data-testid="tip-x-link"]');
    const qr = document.querySelector('[data-testid="tip-btc-qr"]');
    const copy = document.querySelector('[data-testid="tip-btc-copy"]');
    const open = document.querySelector('[data-testid="tip-btc-open"]');
    const row = document.querySelector(".tip-options");
    if (!btc || !x || !link || !qr || !copy || !open) return null;
    const br = btc.getBoundingClientRect();
    const xr = x.getBoundingClientRect();
    const lr = link.getBoundingClientRect();
    const qrBox = qr.getBoundingClientRect();
    const rowBox = row ? row.getBoundingClientRect() : null;
    return {
      overlapY: Math.min(br.bottom, xr.bottom) - Math.max(br.top, xr.top),
      nextSibling: btc.nextElementSibling === x,
      xLeft: xr.left,
      xTop: xr.top,
      xW: xr.width,
      btcLeft: br.left,
      btcRight: br.right,
      btcBottom: br.bottom,
      btcW: br.width,
      linkLeft: lr.left,
      linkH: lr.height,
      qrW: qrBox.width,
      qrH: qrBox.height,
      copyH: copy.getBoundingClientRect().height,
      openH: open.getBoundingClientRect().height,
      rowW: rowBox ? rowBox.width : 0,
      innerWidth: window.innerWidth,
    };
  });
}

function isStacked(layout) {
  if (!layout || !layout.nextSibling) return false;
  const below = layout.xTop + 1 >= layout.btcBottom - 2;
  const noYOverlap = layout.overlapY <= 2;
  const aligned = Math.abs(layout.xLeft - layout.btcLeft) <= 4;
  const full = layout.xW + 2 >= layout.btcW * 0.9 && (layout.rowW === 0 || layout.xW + 4 >= layout.rowW * 0.9);
  return below && noYOverlap && aligned && full;
}

function isBeside(layout) {
  if (!layout || !layout.nextSibling) return false;
  return layout.overlapY > 8 && layout.xLeft + 1 >= layout.btcRight && layout.linkLeft + 1 >= layout.btcRight;
}

async function popupUrl(page, selector = '[data-testid="tip-x-link"]') {
  const context = page.context();
  const navs = [];
  const onRequest = (req) => {
    if (req.isNavigationRequest() && /x\.com/i.test(req.url())) navs.push(req.url());
  };
  context.on("request", onRequest);
  const popupPromise = context.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await page.locator(selector).click();
  const popup = await popupPromise;
  let url = "";
  if (popup) {
    await popup.waitForLoadState("commit", { timeout: 8000 }).catch(() => {});
    url = popup.url();
    if (!url || url === "about:blank") {
      await popup.waitForTimeout(400).catch(() => {});
      url = popup.url();
    }
    await popup.close().catch(() => {});
  }
  context.off("request", onRequest);
  const requested = navs.find((item) => isXProfile(item)) || navs[0] || "";
  return { popup: url, requested };
}

async function winKlondike(page) {
  return page.evaluate(() => {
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
    delete s.pick;
    delete s.daily;
    window.__solitaire.setState(s);
    return window.__solitaire.move({ zone: "tableau", index: 0 }, { zone: "foundation", index: 0 });
  });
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

async function openGame(page, game) {
  await page.goto(`${BASE}?game=${game}`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(
    () => {
      const state = window.__solitaire?.getState?.();
      return !!state && window.__solitaire.game() === new URLSearchParams(location.search).get("game");
    },
    null,
    { timeout: 15000 },
  );
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });
}

async function setTipDay(page, day) {
  await page.evaluate((value) => {
    if (!value) localStorage.removeItem("grok-solitaire:tip");
    else localStorage.setItem("grok-solitaire:tip", JSON.stringify({ ctaDay: value }));
  }, day || "");
}

async function todayInPage(page) {
  return page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  });
}

async function forceWin(page, game) {
  const result = game === "freecell" ? await winFreeCell(page) : await winKlondike(page);
  await page.waitForSelector('[data-testid="win-modal"] .tip-offer', { timeout: 10000 });
  await page.locator('[data-testid="win-modal"] .tip-offer').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  return result;
}

async function measureWinOffer(page) {
  return page.evaluate(() => {
    const offer = document.querySelector('[data-testid="win-modal"] .tip-offer');
    const btc = offer?.querySelector('[data-testid="btn-tip"]');
    const x = offer?.querySelector('[data-testid="win-xmoney-link"]');
    if (!offer || !btc || !x) return null;
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return {
        left: Math.round(r.left * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        top: Math.round(r.top * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
      };
    };
    const b = box(btc);
    const xr = box(x);
    const overlapY = Math.round((Math.min(b.bottom, xr.bottom) - Math.max(b.top, xr.top)) * 10) / 10;
    const overlapX = Math.round((Math.min(b.right, xr.right) - Math.max(b.left, xr.left)) * 10) / 10;
    const sideBySide = overlapY > 8 && xr.left + 1 >= b.right;
    const stacked = xr.top + 1 >= b.bottom - 2 && overlapY <= 2 && Math.abs(xr.left - b.left) <= 4 && xr.width + 2 >= b.width * 0.9;
    return {
      btc: b,
      x: xr,
      offer: box(offer),
      overlapY,
      overlapX,
      sideBySide,
      stacked,
      btcTag: btc.tagName,
      xTag: x.tagName,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
}

function layoutNote(layout) {
  if (!layout) return "missing";
  const r = (b) => `l${b.left} t${b.top} ${b.width}x${b.height}`;
  return `btc=${r(layout.btc)} x=${r(layout.x)} overlapY=${layout.overlapY} overlapX=${layout.overlapX} side=${layout.sideBySide} stack=${layout.stacked} vw=${layout.innerWidth}`;
}

function shotFor(game, width, mode) {
  if (mode !== "cta") return "";
  if (game === "freecell" && width === 390) return "win-freecell-390.png";
  if (game === "klondike" && width === 390) return "win-klondike-390.png";
  if (game === "klondike" && width === 1280) return "win-desktop-1280.png";
  return "";
}

async function checkWinBlock(page, label, { expectCta, expectLayout, shotName, interact }) {
  const link = page.locator('[data-testid="win-modal"] [data-testid="win-xmoney-link"]');
  const btc = page.locator('[data-testid="win-modal"] [data-testid="btn-tip"]');
  await link.scrollIntoViewIfNeeded();

  const href = await link.getAttribute("href");
  const target = await link.getAttribute("target");
  const rel = await link.getAttribute("rel");
  const text = ((await link.textContent()) || "").trim();
  const tag = await link.evaluate((el) => el.tagName);
  const inOffer = await link.evaluate((el) => !!el.closest(".tip-offer"));
  const order = await page.evaluate(() => [...document.querySelector('[data-testid="win-modal"] .tip-offer').children].map((el) => el.getAttribute("data-testid")));
  ok(`${label} x link in tip-offer`, inOffer && tag === "A", `tag=${tag} inOffer=${inOffer}`);
  ok(`${label} x href`, href === X_URL, href || "");
  ok(`${label} x label`, text === WIN_LABEL, text);
  ok(`${label} x target rel`, target === "_blank" && rel === "noopener noreferrer", `target=${target} rel=${rel}`);
  ok(`${label} order btc then x`, order[0] === "btn-tip" && order[1] === "win-xmoney-link" && order.length === 2, order.join(","));

  const btcText = ((await btc.textContent()) || "").trim();
  const btcTag = await btc.evaluate((el) => el.tagName);
  const btcAct = await btc.getAttribute("data-act");
  ok(`${label} btc button`, btcTag === "BUTTON" && btcAct === "tip" && btcText === BTC_LABEL, `${btcTag} act=${btcAct} ${btcText}`);

  const ctaCount = await page.locator('[data-testid="win-modal"] [data-testid="tip-cta"]').count();
  ok(`${label} cta ${expectCta ? "shown" : "hidden"}`, expectCta ? ctaCount === 1 : ctaCount === 0, `count=${ctaCount}`);
  const linkCount = await page.locator('[data-testid="win-modal"] [data-testid="win-xmoney-link"]').count();
  ok(`${label} exactly one x link`, linkCount === 1, String(linkCount));
  const goat = await link.evaluate((el) => /goatcounter/i.test(el.outerHTML));
  ok(`${label} no goatcounter attr`, goat === false);

  const layout = await measureWinOffer(page);
  console.log(`RECTS ${label} ${JSON.stringify(layout)}`);
  const modeOk = expectLayout === "side" ? !!(layout && layout.sideBySide && !layout.stacked) : !!(layout && layout.stacked && !layout.sideBySide);
  ok(`${label} layout ${expectLayout}`, modeOk, layoutNote(layout));
  ok(`${label} btc height`, !!layout && layout.btc.height >= 43.5, layout ? `${layout.btc.height}px` : "missing");
  ok(`${label} x height`, !!layout && layout.x.height >= 43.5, layout ? `${layout.x.height}px` : "missing");

  const btcWords = await page.evaluate(wordBreakScript(), {
    words: BTC_WORDS,
    selector: '[data-testid="win-modal"] [data-testid="btn-tip"]',
  });
  const xWords = await page.evaluate(wordBreakScript(), {
    words: WIN_WORDS,
    selector: '[data-testid="win-modal"] [data-testid="win-xmoney-link"]',
  });
  ok(`${label} btc no mid-word breaks`, !!btcWords && btcWords.ok, JSON.stringify(btcWords));
  ok(`${label} x no mid-word breaks`, !!xWords && xWords.ok, JSON.stringify(xWords));

  if (shotName) {
    await page.locator('[data-testid="win-modal"] .tip-offer').evaluate((el) => {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    });
    await page.locator('[data-testid="win-modal"]').screenshot({ path: `${SHOTS}/${shotName}`, animations: "disabled" });
    ok(`${label} screenshot`, true, `${SHOTS}/${shotName}`);
  }

  if (!interact) return;
  await btc.scrollIntoViewIfNeeded();
  await btc.click();
  await page.waitForSelector('[data-testid="win-modal"] [data-testid="tip-panel"]', { timeout: 8000 });
  const panelHeading = ((await page.locator('[data-testid="win-modal"] [data-testid="tip-panel"] h3').textContent()) || "").trim();
  ok(`${label} btc opens tip panel`, panelHeading === BTC_LABEL, panelHeading);
  await btc.click();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="win-modal"] [data-testid="tip-panel"]'),
    null,
    { timeout: 5000 },
  );

  const opened = await popupUrl(page, '[data-testid="win-modal"] [data-testid="win-xmoney-link"]');
  const popupOk = isXProfile(opened.popup) || isXProfile(opened.requested);
  const hrefWouldOpen = href === X_URL && target === "_blank";
  ok(
    `${label} x popup`,
    popupOk || (!opened.popup && !opened.requested && hrefWouldOpen),
    `popup=${opened.popup || "(none)"} request=${opened.requested || "(none)"}`,
  );
}

async function checkWins(chrome) {
  const surfaces = [
    { width: 1280, height: 800, mobile: false, expect: "side" },
    { width: 390, height: 844, mobile: true, expect: "stack" },
    { width: 360, height: 800, mobile: true, expect: "stack" },
    { width: 320, height: 800, mobile: true, expect: "stack" },
  ];
  for (const game of ["klondike", "freecell"]) {
    for (const surface of surfaces) {
      const ctx = await chrome.newContext({
        viewport: { width: surface.width, height: surface.height },
        hasTouch: surface.mobile,
        isMobile: surface.mobile,
      });
      gcAll.push(attachWatch(ctx));
      const page = await ctx.newPage();
      const errs = watchPage(page);
      const labelBase = `${game} ${surface.width}x${surface.height}`;
      try {
        await openGame(page, game);
        await setTipDay(page, "");
        const first = await forceWin(page, game);
        ok(`${labelBase} cta win move`, first?.ok === true, JSON.stringify(first && { ok: first.ok, reason: first.reason }));
        await checkWinBlock(page, `${labelBase} cta`, {
          expectCta: true,
          expectLayout: surface.expect,
          shotName: shotFor(game, surface.width, "cta"),
          interact: true,
        });
        const today = await todayInPage(page);
        await setTipDay(page, today);
        await page.evaluate(() => window.__solitaire.newGame());
        await page.waitForFunction(
          () => {
            const state = window.__solitaire.getState();
            return !!state && !state.won && !document.querySelector('[data-testid="win-modal"]');
          },
          null,
          { timeout: 8000 },
        );
        const second = await forceWin(page, game);
        ok(`${labelBase} quiet win move`, second?.ok === true, JSON.stringify(second && { ok: second.ok, reason: second.reason }));
        await checkWinBlock(page, `${labelBase} quiet`, {
          expectCta: false,
          expectLayout: surface.expect,
          shotName: "",
          interact: true,
        });
      } catch (err) {
        ok(`${labelBase} win checks ran`, false, err.stack ? err.stack.split("\n").slice(0, 5).join(" | ") : String(err));
      }
      ok(`${labelBase} no console errors`, errs.length === 0, errs.join(" | "));
      await ctx.close();
    }
  }
}

async function checkStuck(chrome) {
  const ctx = await chrome.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  gcAll.push(attachWatch(ctx));
  const page = await ctx.newPage();
  const errs = watchPage(page);
  try {
    await page.addInitScript(() => localStorage.removeItem("grok-solitaire:tip"));
    await page.goto(`${BASE}?game=klondike&seed=22&draw=3`, { waitUntil: "domcontentloaded", timeout: 30000 });
    const appeared = await page.waitForSelector('[data-testid="stuck-modal"]', { timeout: 8000 }).then(() => true).catch(() => false);
    ok("stuck modal opened", appeared);
    if (!appeared) return;
    const html = await page.locator('[data-testid="stuck-modal"]').innerHTML();
    const cta = await page.locator('[data-testid="stuck-modal"] [data-testid="tip-cta"]').count();
    const xCount = await page.locator('[data-testid="stuck-modal"] [data-testid="win-xmoney-link"]').count();
    const btc = ((await page.locator('[data-testid="stuck-modal"] [data-testid="btn-tip"]').textContent().catch(() => "")) || "").trim();
    ok("stuck once-a-day CTA present", cta === 1, `count=${cta}`);
    ok("stuck CTA has no X link", xCount === 0 && !/x\.com|win-xmoney-link/i.test(html), html.replace(/\s+/g, " ").slice(0, 240));
    ok("stuck CTA keeps the BTC button", btc === BTC_LABEL, btc);
  } catch (err) {
    ok("stuck CTA check ran", false, err.stack ? err.stack.split("\n").slice(0, 4).join(" | ") : String(err));
  }
  ok("stuck no console errors", errs.length === 0, errs.join(" | "));
  await ctx.close();
}

async function checkSurface(page, label, shotName, { stacked }) {
  const errs = watchPage(page);
  await openTip(page);
  await page.screenshot({ path: `${SHOTS}/${shotName}`, animations: "disabled" });
  ok(`${label} screenshot written`, true, `${SHOTS}/${shotName}`);

  const openHref = await page.locator('[data-testid="tip-btc-open"]').getAttribute("href");
  ok(`${label} bitcoin URI`, openHref === BTC_URI, openHref || "");
  const address = ((await page.locator('[data-testid="tip-btc-address"]').textContent()) || "").trim();
  ok(`${label} bitcoin address`, address === BTC, address);

  const copy = page.locator('[data-testid="tip-btc-copy"]');
  await copy.click();
  await page.waitForTimeout(200);
  const copyText = ((await copy.textContent()) || "").trim();
  ok(`${label} copy feedback`, /Copied|Select/i.test(copyText), copyText);

  const href = await page.locator('[data-testid="tip-x-link"]').getAttribute("href");
  const target = await page.locator('[data-testid="tip-x-link"]').getAttribute("target");
  const rel = await page.locator('[data-testid="tip-x-link"]').getAttribute("rel");
  const text = ((await page.locator('[data-testid="tip-x-link"]').textContent()) || "").trim();
  ok(`${label} x href`, href === X_URL, href || "");
  ok(`${label} x target rel`, target === "_blank" && rel === "noopener noreferrer", `target=${target} rel=${rel}`);
  ok(`${label} x label`, text === X_LABEL, text);

  const words = await page.evaluate(wordBreakScript(), { words: X_WORDS, selector: '[data-testid="tip-x-link"]' });
  ok(`${label} no mid-word breaks`, !!words && words.ok, JSON.stringify(words));

  const layout = await layoutOf(page);
  if (stacked) {
    ok(`${label} stacked under Bitcoin`, isStacked(layout), JSON.stringify(layout));
  } else {
    ok(`${label} side by side`, isBeside(layout), JSON.stringify(layout));
  }
  ok(`${label} x link 44px`, !!layout && layout.linkH >= 43.5, layout ? `${layout.linkH}px` : "missing");
  ok(`${label} bitcoin controls stay`, !!layout && layout.qrW >= 120 && layout.qrH >= 120 && layout.copyH >= 43.5 && layout.openH >= 43.5, JSON.stringify(layout));

  const stripe = await page.evaluate(() => /stripe/i.test(document.querySelector("[data-testid=tip-panel]")?.innerHTML || ""));
  ok(`${label} no stripe`, stripe === false);

  const opened = await popupUrl(page);
  const popupOk = isXProfile(opened.popup) || isXProfile(opened.requested);
  const hrefWouldOpen = href === X_URL && target === "_blank";
  ok(
    `${label} x popup`,
    popupOk || (!opened.popup && !opened.requested && hrefWouldOpen),
    `popup=${opened.popup || "(none)"} request=${opened.requested || "(none)"}`,
  );

  ok(`${label} no console errors`, errs.length === 0, errs.join(" | "));
  return errs;
}

const gcAll = [];
let chrome;
let wk;

const chromeSurfaces = [
  { width: 1280, height: 800, mobile: false, stacked: false, shot: "tip-chromium-1280.png", label: "chromium 1280x800" },
  { width: 390, height: 844, mobile: true, stacked: true, shot: "tip-chromium-390.png", label: "chromium 390x844" },
  { width: 360, height: 800, mobile: true, stacked: true, shot: "tip-chromium-360.png", label: "chromium 360x800" },
  { width: 320, height: 800, mobile: true, stacked: true, shot: "tip-chromium-320.png", label: "chromium 320x800" },
];

try {
  chrome = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

  for (const surface of chromeSurfaces) {
    const ctx = await chrome.newContext({
      viewport: { width: surface.width, height: surface.height },
      hasTouch: surface.mobile,
      isMobile: surface.mobile,
    });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE).origin }).catch(() => {});
    gcAll.push(attachWatch(ctx));
    const page = await ctx.newPage();
    ok(`${surface.label} expects ${surface.stacked ? "stack" : "row"}`, surface.width <= STACK_MAX ? surface.stacked : !surface.stacked, `width=${surface.width}`);
    await checkSurface(page, surface.label, surface.shot, { stacked: surface.stacked });
    await ctx.close();
  }

  try {
    wk = await webkit.launch();
  } catch (err) {
    ok("webkit iPhone 13 available", false, err.message.split("\n")[0]);
    wk = null;
  }
  if (wk) {
    const ctx = await wk.newContext({ ...devices["iPhone 13"] });
    gcAll.push(attachWatch(ctx));
    const page = await ctx.newPage();
    await checkSurface(page, "webkit iPhone 13", "tip-webkit-iphone13.png", { stacked: true });
    await ctx.close();
  }

  await checkWins(chrome);
  await checkStuck(chrome);
} finally {
  if (chrome) await chrome.close().catch(() => {});
  if (wk) await wk.close().catch(() => {});
}

const gcCount = gcAll.reduce((sum, list) => sum + list.length, 0);
ok("goatcounter requests are 0", gcCount === 0, String(gcCount));

const failed = results.filter((row) => !row.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
