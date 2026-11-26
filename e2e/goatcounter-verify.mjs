// Path-only GoatCounter pixel check. Serve a GITHUB_PAGES build of dist/
// on a host-agnostic static server (Vite preview rejects mapped Host).
// Example:
//   python3 -m http.server 4179 --bind 127.0.0.1 --directory /tmp/gc-preview
//   PIXEL_BASE_LOCAL=http://127.0.0.1:4179/solitaire/ \
//   PIXEL_BASE_MAP=http://radls.github.io:4179/solitaire/ \
//   node e2e/goatcounter-verify.mjs
import { chromium } from "playwright-core";

const LOCAL = process.env.PIXEL_BASE_LOCAL || "http://127.0.0.1:4179/solitaire/";
const MAP = process.env.PIXEL_BASE_MAP || "http://radls.github.io:4179/solitaire/";
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const GC_RE = /goatcounter\.com|gc\.zgo\.at/i;
const COUNT_RE = /radls\.goatcounter\.com\/count/;

const results = [];
const ok = (name, cond, note = "") => {
  results.push({ name, pass: !!cond, note });
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${note ? " — " + note : ""}`);
};

function parseCount(rec) {
  const url = new URL(rec.url);
  return {
    url: rec.url,
    method: rec.method,
    type: rec.resourceType,
    keys: [...url.searchParams.keys()].sort(),
    p: url.searchParams.get("p"),
    q: url.searchParams.get("q"),
    r: url.searchParams.get("r"),
    t: url.searchParams.get("t"),
    s: url.searchParams.get("s"),
    e: url.searchParams.get("e"),
    b: url.searchParams.get("b"),
    rnd: url.searchParams.get("rnd"),
    host: url.host,
    path: url.pathname,
    referer: rec.headers.referer || rec.headers.referrer || "",
    cookie: rec.headers.cookie || "",
    origin: rec.headers.origin || "",
  };
}

function attachNet(ctx) {
  const log = [];
  ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    if (!GC_RE.test(url)) return route.continue();
    log.push({
      url,
      method: req.method(),
      headers: req.headers(),
      post: req.postData(),
      resourceType: req.resourceType(),
    });
    if (COUNT_RE.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: "image/gif",
        body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
        headers: { "cache-control": "no-store" },
      });
    }
    return route.abort("blockedbyclient");
  });
  return log;
}

async function open(browser, { url, spoofWd, referer, extraHTTPHeaders } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders });
  const log = attachNet(ctx);
  if (spoofWd === false) {
    await ctx.addInitScript(() => { Object.defineProperty(navigator, "webdriver", { get: () => false }); });
  }
  if (spoofWd === true) {
    await ctx.addInitScript(() => { Object.defineProperty(navigator, "webdriver", { get: () => true }); });
  }
  const page = await ctx.newPage();
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  const gotoOpts = { waitUntil: "domcontentloaded" };
  if (referer) gotoOpts.referer = referer;
  await page.goto(url, gotoOpts);
  await page.waitForTimeout(1800);
  return { ctx, page, log };
}

function countsOf(log) {
  return log.filter((r) => COUNT_RE.test(r.url)).map(parseCount);
}
function scriptsOf(log) {
  return log.filter((r) => /gc\.zgo\.at|count\.js/i.test(r.url));
}

function assertPathOnly(tag, counts, { expectOne = true } = {}) {
  if (expectOne) ok(`${tag}: exactly one count request`, counts.length === 1, JSON.stringify(counts));
  if (!counts.length) return;
  const c = counts[0];
  ok(`${tag}: GET https://radls.goatcounter.com/count`, c.method === "GET" && c.host === "radls.goatcounter.com" && c.path === "/count");
  ok(`${tag}: p=/solitaire only, optional rnd`, c.p === "/solitaire" && c.keys.every((k) => k === "p" || k === "rnd"));
  ok(`${tag}: no q, r, t, s, e, or b`, [c.q, c.r, c.t, c.s, c.e, c.b].every((v) => v == null));
  ok(`${tag}: query does not leak deal params`, !/game=|seed=|draw=/.test(c.url));
  ok(`${tag}: no Referer or cookie on the count request`, c.referer === "" && c.cookie === "", JSON.stringify({ referer: c.referer, cookie: c.cookie, origin: c.origin }));
}

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--host-resolver-rules=MAP radls.github.io 127.0.0.1"],
});

try {
  {
    const { ctx, page, log } = await open(browser, { url: LOCAL });
    const inj = await page.evaluate(() => ({
      scripts: document.querySelectorAll("script[data-goatcounter]").length,
      wd: navigator.webdriver,
      host: location.hostname,
    }));
    ok("localhost default webdriver: no script tag", inj.scripts === 0 && inj.wd === true && inj.host === "127.0.0.1", JSON.stringify(inj));
    ok("localhost default webdriver: 0 GoatCounter requests", log.length === 0, JSON.stringify(log.map((r) => r.url)));
    await ctx.close();
  }

  {
    const { ctx, log } = await open(browser, { url: LOCAL, spoofWd: false });
    ok("localhost webdriver=false: 0 GoatCounter requests", log.length === 0, JSON.stringify(log.map((r) => r.url)));
    await ctx.close();
  }

  {
    const { ctx, page, log } = await open(browser, {
      url: MAP + "?game=klondike&seed=42&draw=1",
      spoofWd: false,
      referer: "https://news.example/daily-solitaire",
    });
    const pageInfo = await page.evaluate(() => ({
      href: location.href,
      search: location.search,
      referrer: document.referrer,
      title: document.title,
      scripts: document.querySelectorAll("script[data-goatcounter]").length,
      wd: navigator.webdriver,
      host: location.hostname,
      ver: [...document.querySelectorAll("*")].find((n) => /v1\.\d/.test(n.textContent) && !n.children.length)?.textContent.trim() || "",
    }));
    ok(
      "shared-deal load is the mapped host with query and referrer",
      pageInfo.host === "radls.github.io"
        && pageInfo.search === "?game=klondike&seed=42&draw=1"
        && pageInfo.referrer === "https://news.example/daily-solitaire"
        && pageInfo.wd === false,
      JSON.stringify(pageInfo),
    );
    ok("shared-deal load injects no count.js script tag", pageInfo.scripts === 0);
    ok("shared-deal load requests no gc.zgo.at/count.js", scriptsOf(log).length === 0, JSON.stringify(scriptsOf(log).map((r) => r.url)));
    assertPathOnly("shared-deal load", countsOf(log));
    ok("shared-deal load has no page errors", page.errs.length === 0, page.errs.join(" | "));
    // Mid-session actions must not send a second count.
    await page.click('[data-testid="btn-home"]').catch(() => {});
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(600);
    ok("shared-deal mid-session still one count", countsOf(log).length === 1, String(countsOf(log).length));
    await ctx.close();
  }

  {
    const { ctx, log } = await open(browser, {
      url: MAP + "?game=klondike&seed=42&draw=1",
      spoofWd: false,
      referer: "https://news.example/daily-solitaire",
    });
    assertPathOnly("second fresh load", countsOf(log));
    await ctx.close();
  }

  {
    const { ctx, page, log } = await open(browser, { url: MAP });
    const inj = await page.evaluate(() => ({ scripts: document.querySelectorAll("script[data-goatcounter]").length, wd: navigator.webdriver, host: location.hostname }));
    ok("mapped host default webdriver: no requests", inj.wd === true && log.length === 0, JSON.stringify({ inj, urls: log.map((r) => r.url) }));
    await ctx.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
