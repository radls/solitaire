// Regenerate public/og-image.png:
//   node scripts/gen-og-image.mjs
// Builds with GITHUB_PAGES=true, serves dist on 127.0.0.1:4190 (strict port),
// screenshots the Classic felt Games menu at 1200x630, then compresses if needed.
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
const pageUrl = `http://127.0.0.1:${port}/solitaire/`;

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
    server.once("error", reject);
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

async function fitMenu(page) {
  return page.evaluate(() => {
    const hide = (sel) => {
      for (const el of document.querySelectorAll(sel)) {
        el.style.setProperty("display", "none", "important");
      }
    };
    // The 1200x630 frame cannot hold the whole picker. Keep the four game
    // tiles. Leave out the email, the tip, and today's goal so nothing is
    // cropped and no contact line is in the share image.
    hide('[data-testid="groks-pick"]');
    hide(".picker-promise");
    hide(".tip-entry");
    hide(".table-pref");
    hide(".table-themes-note");
    hide(".credit");
    hide(".picker-links");
    hide(".picker-version");
    hide("#install-hint");
    hide("#meters");

    const measure = () => {
      const nodes = [
        document.querySelector(".topbar"),
        document.querySelector(".status"),
        document.querySelector("h1"),
        ...document.querySelectorAll(".pick-tile"),
      ].filter(Boolean);
      return nodes.map((el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          id: el.getAttribute("data-testid") || el.tagName.toLowerCase(),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          left: Math.round(r.left),
          right: Math.round(r.right),
          display: style.display,
          text: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 90),
        };
      });
    };
    const clipped = (boxes) => boxes.filter((box) => {
      if (box.display === "none") return false;
      return box.top < 0 || box.left < 0 || box.bottom > window.innerHeight || box.right > window.innerWidth;
    });

    let boxes = measure();
    let cut = clipped(boxes);
    if (cut.length) {
      hide(".status");
      boxes = measure();
      cut = clipped(boxes);
    }
    if (!cut.length) return { mode: "menu", boxes };

    const app = document.getElementById("app");
    for (const child of app.children) child.style.visibility = "hidden";
    const overlay = document.createElement("div");
    overlay.id = "og-title-overlay";
    overlay.setAttribute("style", [
      "position:fixed",
      "inset:0",
      "z-index:20",
      "display:flex",
      "flex-direction:column",
      "align-items:center",
      "justify-content:center",
      "gap:22px",
      "text-align:center",
      "padding:48px",
      "pointer-events:none",
    ].join(";"));
    const title = document.createElement("div");
    title.textContent = "Solitaire";
    title.setAttribute("style", [
      "font-family:Fraunces,Georgia,serif",
      "font-weight:700",
      "font-size:92px",
      "line-height:1",
      "color:#fbf6ea",
    ].join(";"));
    const sub = document.createElement("div");
    sub.textContent = "Klondike · FreeCell · Golf · King's Corners";
    sub.setAttribute("style", [
      "font-family:Outfit,system-ui,sans-serif",
      "font-weight:500",
      "font-size:28px",
      "line-height:1.3",
      "color:#d4b46a",
    ].join(";"));
    overlay.append(title, sub);
    document.body.appendChild(overlay);
    return { mode: "overlay", cut };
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
    localStorage.setItem("grok-solitaire:prefs", JSON.stringify({ theme: "classic", sound: false }));
    localStorage.setItem("grok-solitaire:table-note", "dismissed");
  });
  const page = await context.newPage();
  await page.goto(pageUrl, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForSelector('[data-testid="picker"]', { timeout: 15000 });
  await page.evaluate(async () => {
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      if (link.media === "print") link.media = "all";
    }
    await document.fonts.ready;
    await Promise.all([
      document.fonts.load("700 28px Fraunces").catch(() => {}),
      document.fonts.load("500 16px Outfit").catch(() => {}),
    ]);
  });
  const look = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const h1 = document.querySelector("h1");
    return {
      theme: document.documentElement.dataset.theme,
      table: document.documentElement.dataset.table,
      felt: rootStyle.getPropertyValue("--felt").trim(),
      gold: rootStyle.getPropertyValue("--gold").trim(),
      h1: h1 ? getComputedStyle(h1).fontFamily : "",
    };
  });
  console.log(JSON.stringify(look));
  if (look.theme !== "classic" || look.table !== "classic-felt" || look.felt !== "#14633f") {
    throw new Error(`expected Classic felt, got ${JSON.stringify(look)}`);
  }
  const layout = await fitMenu(page);
  console.log(JSON.stringify(layout));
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
} finally {
  if (browser) await browser.close().catch(() => {});
  await closeServer(server);
}
