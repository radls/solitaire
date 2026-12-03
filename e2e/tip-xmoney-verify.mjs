// X Money tip option beside Bitcoin. v1.5.4.
// GITHUB_PAGES=true npm run build, then the preview on :4173 serves dist/.
//   SHOTS=/workspace/qa/solitaire-v154-evidence/r2 BASE=http://127.0.0.1:4173/solitaire/ node e2e/tip-xmoney-verify.mjs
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
  return /favicon/i.test(blob) && /404|not found|failed to load/i.test(blob);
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
  return (words) => {
    const el = document.querySelector('[data-testid="tip-x-link"]');
    if (!el) return { ok: false, reason: "missing link" };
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

async function popupUrl(page) {
  const context = page.context();
  const navs = [];
  const onRequest = (req) => {
    if (req.isNavigationRequest() && /x\.com/i.test(req.url())) navs.push(req.url());
  };
  context.on("request", onRequest);
  const popupPromise = context.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await page.locator('[data-testid="tip-x-link"]').click();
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

  const words = await page.evaluate(wordBreakScript(), X_WORDS);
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
} finally {
  if (chrome) await chrome.close().catch(() => {});
  if (wk) await wk.close().catch(() => {});
}

const gcCount = gcAll.reduce((sum, list) => sum + list.length, 0);
ok("goatcounter requests are 0", gcCount === 0, String(gcCount));

const failed = results.filter((row) => !row.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
