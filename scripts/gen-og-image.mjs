// Regenerate public/og-image.png:
//   node scripts/gen-og-image.mjs
// Builds with GITHUB_PAGES=true, serves dist on 127.0.0.1:4190 (strict port),
// opens Klondike seed 1 draw 1, plays the frozen legal moves below through
// window.__solitaire, screenshots the classic felt board at 1200x630, then
// compresses with pngquant.
import { spawn } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import http from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const distDir = resolve(root, "dist");
const outPath = resolve(root, "public/og-image.png");
const port = 4190;
// Tried seed: draw-1 deal 1. Eighteen legal moves (listMoves + move/draw)
// leave foundations [2, 1, 1, 0] and 15 face-up tableau cards.
const SEED = 1;
const DRAW = 1;
const STEPS = [
  { type: "move", from: { zone: "tableau", index: 3, count: 1 }, to: { zone: "tableau", index: 5 } },
  { type: "move", from: { zone: "tableau", index: 1, count: 1 }, to: { zone: "tableau", index: 4 } },
  { type: "move", from: { zone: "tableau", index: 5, count: 2 }, to: { zone: "tableau", index: 2 } },
  { type: "draw" },
  { type: "move", from: { zone: "tableau", index: 2, count: 3 }, to: { zone: "tableau", index: 3 } },
  { type: "move", from: { zone: "tableau", index: 6, count: 1 }, to: { zone: "tableau", index: 2 } },
  { type: "draw" },
  { type: "draw" },
  { type: "draw" },
  { type: "move", from: { zone: "waste" }, to: { zone: "tableau", index: 4 } },
  { type: "move", from: { zone: "waste" }, to: { zone: "foundation", index: 1 } },
  { type: "move", from: { zone: "tableau", index: 6, count: 1 }, to: { zone: "tableau", index: 4 } },
  { type: "move", from: { zone: "waste" }, to: { zone: "foundation", index: 2 } },
  { type: "move", from: { zone: "waste" }, to: { zone: "tableau", index: 6 } },
  { type: "draw" },
  { type: "draw" },
  { type: "move", from: { zone: "waste" }, to: { zone: "foundation", index: 0 } },
  { type: "move", from: { zone: "tableau", index: 5, count: 1 }, to: { zone: "foundation", index: 0 } },
];
const pageUrl = `http://127.0.0.1:${port}/solitaire/?game=klondike&seed=${SEED}&draw=${DRAW}`;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".woff2": "font/woff2",
};

function run(command, args, env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolveRun();
      else reject(new Error(`${command} ${args.join(" ")} exited ${code}`));
    });
  });
}

function tryRun(command, args) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit" });
    child.on("error", () => resolveRun(1));
    child.on("exit", (code) => resolveRun(code ?? 1));
  });
}

function which(command) {
  return new Promise((resolveWhich) => {
    const child = spawn("which", [command], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
    });
    child.on("exit", (code) => resolveWhich(code === 0 ? out.trim() : ""));
    child.on("error", () => resolveWhich(""));
  });
}

function safeFile(pathname) {
  const base = resolve(distDir);
  const file = resolve(base, `.${pathname}`);
  if (file !== base && !file.startsWith(base + sep)) return null;
  return file;
}

function startServer() {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === "/solitaire" || pathname.startsWith("/solitaire/")) {
        pathname = pathname.slice("/solitaire".length) || "/";
      }
      if (pathname.endsWith("/")) pathname += "index.html";
      const file = safeFile(pathname);
      if (!file || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] || "application/octet-stream",
        "cache-control": "no-store",
      });
      createReadStream(file).pipe(res);
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(String(err && err.message ? err.message : err));
    }
  });
  return new Promise((resolveListen, reject) => {
    server.once("error", (err) => {
      if (err && err.code === "EADDRINUSE") {
        reject(new Error(`127.0.0.1:${port} is already in use. Refusing to start, and not touching servers on 4173, 4174, or 4179.`));
        return;
      }
      reject(err);
    });
    server.listen(port, "127.0.0.1", () => resolveListen(server));
  });
}

function closeServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

function pngIhdr(file) {
  const buf = readFileSync(file);
  if (buf.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("not a PNG");
  }
  if (buf.toString("ascii", 12, 16) !== "IHDR") throw new Error("missing IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

function compressWithPython(file) {
  const py = `
from PIL import Image
import os
p = ${JSON.stringify(file)}
src = Image.open(p).convert("RGB")
colors = 128
while True:
    q = src.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    q.save(p, optimize=True)
    size = os.path.getsize(p)
    print(f"pil colors={colors} bytes={size} size={q.size}")
    if size <= 150000 or colors <= 32:
        break
    colors //= 2
`;
  return run("python3", ["-c", py], {});
}

async function compress(file) {
  const raw = "/tmp/solitaire-og-raw.png";
  copyFileSync(file, raw);
  let bytes = statSync(raw).size;
  console.log(`captured ${bytes} bytes`);
  try {
    if (bytes <= 150000) return;
    const pngquant = await which("pngquant");
    if (pngquant) {
      for (const quality of ["70-95", "55-85", "40-75"]) {
        console.log(`compress with ${pngquant} --quality=${quality}`);
        const code = await tryRun(pngquant, ["--force", "--speed", "1", `--quality=${quality}`, "--output", file, raw]);
        if (code !== 0 || !existsSync(file)) {
          console.log(`pngquant quality ${quality} exit ${code}`);
          copyFileSync(raw, file);
          continue;
        }
        bytes = statSync(file).size;
        const info = pngIhdr(file);
        console.log(`pngquant quality ${quality} -> ${bytes} bytes ${info.width}x${info.height}`);
        if (info.width === 1200 && info.height === 630 && bytes <= 150000) return;
        copyFileSync(raw, file);
      }
    }
    const convert = await which("convert");
    if (convert) {
      console.log(`compress with ${convert} -colors 128`);
      const code = await tryRun(convert, [raw, "-colors", "128", file]);
      if (code === 0 && statSync(file).size <= 150000 && pngIhdr(file).width === 1200) return;
      copyFileSync(raw, file);
    }
    console.log("quantizing with Python PIL");
    copyFileSync(raw, file);
    await compressWithPython(file);
    bytes = statSync(file).size;
    if (bytes > 150000) throw new Error(`og image is ${bytes} bytes, over 150000`);
  } finally {
    unlinkSync(raw);
  }
}

async function hideChrome(page) {
  return page.evaluate(() => {
    const hide = (sel) => {
      for (const el of document.querySelectorAll(sel)) {
        el.style.setProperty("display", "none", "important");
      }
    };
    hide(".topbar");
    hide(".status");
    hide("#install-hint");
    hide(".thumb-bar");
    const overlay = document.getElementById("overlay");
    if (overlay && !overlay.hidden) {
      return { ok: false, reason: "overlay open", text: (overlay.innerText || "").replace(/\s+/g, " ").trim().slice(0, 180) };
    }
    return { ok: true };
  });
}

async function boardFacts(page) {
  return page.evaluate(() => {
    const rank = (n) => ({ 1: "A", 11: "J", 12: "Q", 13: "K" }[n] || String(n));
    const name = (card) => (card ? `${rank(card.rank)} ${card.suit}` : null);
    const state = window.__solitaire.getState();
    const faceUp = state.tableau.reduce((n, pile) => n + pile.filter((card) => card.faceUp).length, 0);
    const faceDown = state.tableau.reduce((n, pile) => n + pile.filter((card) => !card.faceUp).length, 0);
    const overlay = document.getElementById("overlay");
    return {
      game: window.__solitaire.game(),
      seed: state.seed,
      drawCount: state.drawCount,
      moves: state.moves,
      foundationLengths: state.foundations.map((pile) => pile.length),
      foundations: state.foundations.map((pile) => ({
        length: pile.length,
        top: name(pile[pile.length - 1]),
      })),
      faceUpTableau: faceUp,
      faceDownTableau: faceDown,
      tableau: state.tableau.map((pile) => ({
        length: pile.length,
        faceUp: pile.filter((card) => card.faceUp).map(name),
      })),
      stock: state.stock.length,
      waste: state.waste.length,
      wasteTop: name(state.waste[state.waste.length - 1]),
      theme: document.documentElement.dataset.theme,
      table: document.documentElement.dataset.table,
      felt: getComputedStyle(document.documentElement).getPropertyValue("--felt").trim(),
      overlayHidden: !overlay || overlay.hidden,
    };
  });
}

async function playDeal(page) {
  return page.evaluate(({ steps }) => {
    const api = window.__solitaire;
    const same = (a, b) => !!a && !!b && a.zone === b.zone && (a.index ?? null) === (b.index ?? null) && (a.count ?? null) === (b.count ?? null);
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      const legal = api.listMoves();
      if (step.type === "draw") {
        if (!legal.some((move) => move.kind === "draw")) {
          return { ok: false, index: i, reason: "draw is not legal", legal };
        }
        const before = api.getState().moves;
        api.draw();
        if (api.getState().moves === before) return { ok: false, index: i, reason: "draw did not apply" };
      } else {
        const hit = legal.some((move) => same(move.from, step.from) && same(move.to, step.to));
        if (!hit) return { ok: false, index: i, reason: "move is not in listMoves()", step, legal };
        const result = api.move(step.from, step.to);
        if (!result?.ok) return { ok: false, index: i, reason: result?.reason || "move failed", step };
      }
    }
    return { ok: true, moves: api.getState().moves };
  }, { steps: STEPS });
}

async function settle(page) {
  await page.waitForFunction(
    () => !document.querySelector(".pile-glow") && window.__solitaire?.isAnimating?.() !== true,
    { timeout: 5000 },
  );
  await page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

async function frameBoard(page) {
  return page.evaluate(() => {
    const board = document.querySelector("#table .board");
    if (!board) return { ok: false, reason: "no board" };
    const before = board.getBoundingClientRect();
    const slack = window.innerHeight - before.bottom;
    const shift = Math.max(0, Math.floor(slack / 2) - 4);
    const table = document.getElementById("table");
    if (shift > 8) {
      const pad = parseFloat(getComputedStyle(table).paddingTop) || 0;
      table.style.paddingTop = `${pad + shift}px`;
    }
    const cards = [...document.querySelectorAll("#table .card")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        left: Math.round(r.left),
        right: Math.round(r.right),
        faceUp: el.classList.contains("face-up"),
      };
    });
    const clipped = cards.filter((box) => box.top < 0 || box.left < 0 || box.bottom > window.innerHeight + 1 || box.right > window.innerWidth + 1);
    const faceUp = cards.filter((box) => box.faceUp).length;
    return {
      ok: clipped.length === 0 && faceUp > 0,
      shift,
      faceUp,
      cards: cards.length,
      clipped: clipped.slice(0, 6),
      board: {
        top: Math.round(board.getBoundingClientRect().top),
        bottom: Math.round(board.getBoundingClientRect().bottom),
        left: Math.round(board.getBoundingClientRect().left),
        right: Math.round(board.getBoundingClientRect().right),
      },
    };
  });
}

let server;
let browser;
try {
  await run("npm", ["run", "build"], { GITHUB_PAGES: "true" });
  server = await startServer();
  console.log(`serving ${pageUrl}`);
  const executablePath = process.env.CHROME_PATH || "/usr/bin/google-chrome";
  browser = await chromium.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars"],
  });
  const context = await browser.newContext({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  await context.addInitScript(() => {
    localStorage.setItem("grok-solitaire:table", "classic-felt");
    localStorage.setItem("grok-solitaire:prefs", JSON.stringify({
      theme: "classic",
      sound: false,
      installHint: "dismissed",
    }));
    localStorage.setItem("grok-solitaire:table-note", "dismissed");
    localStorage.setItem("grok-solitaire:tip", JSON.stringify({ ctaDay: "2099-01-01" }));
  });
  const page = await context.newPage();
  await page.goto(pageUrl, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector("#table .board .card", { timeout: 15000 });
  await page.waitForFunction(
    (seed) => window.__solitaire?.game?.() === "klondike" && window.__solitaire.getState?.()?.seed === seed,
    SEED,
    { timeout: 15000 },
  );
  await page.evaluate(async () => {
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      if (link.media === "print") link.media = "all";
    }
    await document.fonts.ready;
    await Promise.all([
      document.fonts.load("700 48px Cormorant Garamond").catch(() => {}),
      document.fonts.load("600 32px Cormorant Garamond").catch(() => {}),
    ]);
  });
  const hidden = await hideChrome(page);
  if (!hidden.ok) throw new Error(`could not clear the board for the shot: ${JSON.stringify(hidden)}`);
  const opening = await boardFacts(page);
  console.log(`seed ${SEED} draw ${DRAW}`);
  console.log(`moves ${JSON.stringify(STEPS)}`);
  console.log(`opening ${JSON.stringify(opening)}`);
  if (opening.theme !== "classic" || opening.table !== "classic-felt" || opening.felt !== "#14633f") {
    throw new Error(`expected Classic felt, got ${JSON.stringify(opening)}`);
  }
  if (opening.seed !== SEED || opening.drawCount !== DRAW || opening.moves !== 0) {
    throw new Error(`expected a fresh seed ${SEED} draw ${DRAW} deal, got ${JSON.stringify(opening)}`);
  }
  const played = await playDeal(page);
  console.log(`played ${JSON.stringify(played)}`);
  if (!played.ok) throw new Error(`legal move sequence failed: ${JSON.stringify(played)}`);
  await settle(page);
  const finalBoard = await boardFacts(page);
  console.log(`board ${JSON.stringify(finalBoard)}`);
  if (finalBoard.foundationLengths.join(",") !== "2,1,1,0" || finalBoard.faceUpTableau !== 15) {
    throw new Error(`board did not match the frozen deal: ${JSON.stringify(finalBoard)}`);
  }
  if (!finalBoard.overlayHidden) throw new Error("overlay is open over the board");
  const frame = await frameBoard(page);
  console.log(`frame ${JSON.stringify(frame)}`);
  if (!frame.ok) throw new Error(`cards do not fit the 1200x630 frame: ${JSON.stringify(frame)}`);
  await page.screenshot({
    path: outPath,
    type: "png",
    fullPage: false,
    animations: "disabled",
    caret: "hide",
  });
  await browser.close();
  browser = null;
  await closeServer(server);
  server = null;
  await compress(outPath);
  const info = pngIhdr(outPath);
  console.log(JSON.stringify(info));
  if (info.width !== 1200 || info.height !== 630) {
    throw new Error(`expected 1200x630, got ${info.width}x${info.height}`);
  }
  if (info.bytes > 150000) throw new Error(`og image is ${info.bytes} bytes`);
  if (existsSync(distDir)) {
    const distImage = resolve(distDir, "og-image.png");
    copyFileSync(outPath, distImage);
    console.log(`copied ${distImage}`);
  }
  await tryRun("file", [outPath]);
  await tryRun("ls", ["-l", outPath]);
} finally {
  if (browser) await browser.close().catch(() => {});
  await closeServer(server);
}
