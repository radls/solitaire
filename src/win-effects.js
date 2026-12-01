import { winEffectsPlan } from "./win-effects-plan.js";

const FADE = 700;
const POOL_MAX = 900;
const FRAME_N = 8;
/** One slow frame (the win dialog's first paint, a GC) must not read as sustained load. */
const FRAME_CLAMP = 34;
const TAU = 6.283185307179586;

const hook = {
  active() { return running; },
  raf() { return live; },
  canvases() {
    const list = doc()?.querySelectorAll?.('canvas[data-testid="win-fx"]');
    return list ? list.length : canvas ? 1 : 0;
  },
  plan() { return last; },
  starts: 0,
  stops: 0,
};
let running = false, live = false, glowOnly = false, rafId = 0, gen = 0, run = 0;
let canvas = null, g = null, last = null, t0 = 0, prev = 0, W = 1, H = 1, dpr = 1;
let count = 0, liveCap = POOL_MAX, shedLevel = 0;
let reduceObserver = null;
const ev = [];
const frameDt = new Float64Array(FRAME_N);
let framePos = 0, frameSum = 0, frameSeen = 0;
const pool = new Array(POOL_MAX);
for (let i = 0; i < POOL_MAX; i++) {
  pool[i] = {
    k: 0, x: 0, y: 0, vx: 0, vy: 0, w: 0, h: 0, rot: 0, vr: 0, ph: 0,
    c: "", delay: 0, life: 0, on: 0, lit: 0, ty: 0, burst: 0,
    s0: 0, s1: 0, c0: 0, c1: 0, keep: 0, spent: 0, parent: 0, ang: 0,
  };
}

const doc = () => globalThis.document;
const view = () => globalThis.window || globalThis;
const clock = () => globalThis.performance?.now?.() ?? Date.now();

function publish() {
  globalThis.__winFx = hook;
  if (globalThis.window) globalThis.window.__winFx = hook;
}
function listen(target, type, fn) {
  if (typeof target?.addEventListener !== "function") return;
  target.addEventListener(type, fn);
  ev.push(target, type, fn);
}
function unbind() {
  for (let i = 0; i < ev.length; i += 3) ev[i].removeEventListener(ev[i + 1], ev[i + 2]);
  ev.length = 0;
  if (reduceObserver) {
    reduceObserver.disconnect?.();
    reduceObserver = null;
  }
}
/** A lighter win backdrop while the full show runs, so the fireworks read through it. Bedtime keeps the usual backdrop. */
function markShow(on) {
  const root = doc()?.documentElement;
  if (!root?.dataset) return;
  if (on) root.dataset.winFx = "show";
  else delete root.dataset.winFx;
}
function addGlow() { doc()?.querySelector?.("#overlay .modal.win")?.classList?.add?.("win-glow"); }
function clearGlow() {
  const list = doc()?.querySelectorAll?.(".win-glow");
  if (!list) return;
  for (let i = 0; i < list.length; i++) list[i].classList?.remove?.("win-glow");
}
function onVis() {
  const d = doc();
  if (d && (d.hidden === true || d.visibilityState === "hidden")) stopWinEffects();
}
/**
 * Load level from the rolling average frame time (each sample clamped to FRAME_CLAMP ms).
 * 0 full show, 1 drop a third of new sparks and confetti, 2 also hold rockets back.
 * Steps down again once frames are fast, so a short stall does not end the show.
 */
export function nextShedLevel(avgMs, level = 0) {
  if (avgMs > 30) return 2;
  if (avgMs > 22) return Math.max(level, 1);
  if (avgMs < 18) return Math.max(0, level - 1);
  return level;
}
function resetFrames() {
  frameDt.fill(0);
  framePos = 0;
  frameSum = 0;
  frameSeen = 0;
  shedLevel = 0;
}
function pushFrame(raw) {
  const dt = Math.min(FRAME_CLAMP, raw);
  if (frameSeen < FRAME_N) {
    frameDt[frameSeen] = dt;
    frameSum += dt;
    frameSeen += 1;
  } else {
    frameSum -= frameDt[framePos];
    frameDt[framePos] = dt;
    frameSum += dt;
    framePos += 1;
    if (framePos === FRAME_N) framePos = 0;
  }
  return frameSum / frameSeen;
}
function fit() {
  if (!canvas) return;
  const w = view();
  W = w.innerWidth || 800;
  H = w.innerHeight || 600;
  dpr = Math.min(2, w.devicePixelRatio || 1);
  canvas.width = Math.max(1, (W * dpr) | 0);
  canvas.height = Math.max(1, (H * dpr) | 0);
  if (canvas.style) { canvas.style.width = W + "px"; canvas.style.height = H + "px"; }
  g?.setTransform?.(dpr, 0, 0, dpr, 0, 0);
}
function reducedNow() {
  const root = doc()?.documentElement;
  let reduce = false;
  try { reduce = view().matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true; } catch { reduce = false; }
  if (root?.classList?.contains?.("reduce-motion") || root?.dataset?.motion === "reduce") reduce = true;
  return reduce;
}
function onReduceEvent(event) {
  if (event?.matches === true || reducedNow()) dropToGlow();
}
function bind() {
  const w = view();
  listen(doc(), "visibilitychange", onVis);
  listen(w, "pagehide", stopWinEffects);
  listen(w, "popstate", stopWinEffects);
  listen(w, "hashchange", stopWinEffects);
  listen(w, "resize", fit);
  let mq = null;
  try { mq = w.matchMedia?.("(prefers-reduced-motion: reduce)"); } catch { mq = null; }
  if (mq) listen(mq, "change", onReduceEvent);
  const root = doc()?.documentElement;
  const MO = w.MutationObserver || globalThis.MutationObserver;
  if (typeof MO === "function" && root) {
    try {
      reduceObserver = new MO(() => { if (reducedNow()) dropToGlow(); });
      reduceObserver.observe(root, { attributes: true, attributeFilter: ["class", "data-motion"] });
    } catch {
      reduceObserver = null;
    }
  }
}
function arm(fn) {
  const w = view();
  const raf = w.requestAnimationFrame?.bind(w) || globalThis.requestAnimationFrame?.bind(globalThis);
  if (!raf) return;
  rafId = raf(fn) || 0;
  live = true;
}
function take() {
  if (count >= liveCap) return null;
  const p = pool[count++];
  p.k = 0; p.x = 0; p.y = 0; p.vx = 0; p.vy = 0; p.w = 0; p.h = 0;
  p.rot = 0; p.vr = 0; p.ph = 0; p.c = ""; p.delay = 0; p.life = 1;
  p.on = 0; p.lit = 0; p.ty = 0; p.burst = 0; p.s0 = 0; p.s1 = 0; p.c0 = 0; p.c1 = 0;
  p.keep = 0; p.spent = 0; p.parent = 0; p.ang = 0;
  return p;
}
function spawn(plan) {
  count = 0;
  liveCap = W < 500 ? 450 : 900;
  const pal = plan.palette?.length ? plan.palette : ["#d4b46a"];
  const gentle = !!plan.gentle;
  const n = plan.kind === "confetti" || plan.kind === "both" ? plan.confetti : 0;
  const bursts = plan.kind === "fireworks" || plan.kind === "both" ? plan.bursts : 0;
  const sparks = bursts ? plan.sparks : 0;
  const crackle = bursts && !gentle ? (plan.crackle || 0) : 0;
  const palN = pal.length;
  for (let i = 0; i < n; i++) {
    const p = take();
    if (!p) break;
    p.k = 0;
    p.x = Math.random() * W;
    p.y = Math.random() * H * 0.55 - 24;
    p.vx = (Math.random() - 0.5) * (gentle ? 1.5 : 2.6);
    p.vy = (gentle ? 0.7 : 1.2) + Math.random() * (gentle ? 1.1 : 2.4);
    p.w = gentle ? 4 + (i % 3) : 6 + (i % 5);
    p.h = gentle ? 7 + (i % 3) : 10 + (i % 6);
    p.rot = Math.random() * TAU;
    p.vr = (Math.random() - 0.5) * (gentle ? 0.12 : 0.28);
    p.ph = Math.random() * TAU;
    p.c = pal[i % palN];
    p.delay = (i % 12) * (gentle ? 50 : 28);
    p.keep = i % 4;
  }
  for (let b = 0; b < bursts; b++) {
    const rocketIndex = count;
    const rocket = take();
    if (!rocket) break;
    const cols = Math.max(1, Math.ceil(Math.sqrt(bursts * (W / Math.max(1, H)))));
    const rows = Math.max(1, Math.ceil(bursts / cols));
    const col = b % cols;
    const row = (b / cols) | 0;
    const jx = ((b * 17) % 7) / 7 - 0.5;
    const jy = ((b * 13) % 5) / 5 - 0.5;
    const tx = W * (0.05 + 0.9 * ((col + 0.5 + jx * 0.28) / cols));
    const ty = H * (0.06 + 0.8 * (((row % rows) + 0.5 + jy * 0.22) / rows));
    const dist = Math.max(48, H + 8 - ty);
    rocket.k = 1;
    rocket.x = tx;
    rocket.y = H + 8;
    rocket.vy = gentle ? -dist / 48 : -dist / 22;
    rocket.ty = ty;
    rocket.c = pal[b % palN];
    rocket.delay = gentle ? 180 + b * 520 : 70 + Math.round((b / Math.max(1, bursts)) * 2800);
    rocket.s0 = count;
    for (let s = 0; s < sparks; s++) {
      const p = take();
      if (!p) break;
      const sp = gentle ? 1.6 + (s % 5) * 0.45 : 7.6 + (s % 8) * 1.1;
      const ang = (s / Math.max(1, sparks)) * TAU;
      p.k = 2;
      p.x = tx;
      p.y = ty;
      p.vx = Math.cos(ang) * sp;
      p.vy = Math.sin(ang) * sp;
      p.w = gentle ? 2.5 : 5;
      p.h = gentle ? 2.5 : 5;
      p.c = pal[(b + s) % palN];
      p.life = 1;
      p.keep = s % 4;
    }
    rocket.s1 = count;
    rocket.c0 = count;
    for (let s = 0; s < crackle; s++) {
      const p = take();
      if (!p) break;
      p.k = 3;
      p.parent = rocketIndex;
      p.ang = (s / Math.max(1, crackle)) * TAU + 0.35;
      p.c = pal[(b + s + 2) % palN];
      p.w = 3;
      p.h = 3;
      p.life = 0.8;
      p.keep = s % 4;
    }
    rocket.c1 = count;
  }
  if (canvas?.dataset) canvas.dataset.particles = String(count);
}
function tick(ts) {
  if (run !== gen || !live || glowOnly) return;
  if (reducedNow()) return dropToGlow();
  const now = ts || clock();
  const elapsed = now - t0;
  if (!last || elapsed >= last.durationMs + FADE) return stopWinEffects();
  const raw = prev ? now - prev : 16.67;
  prev = now;
  const avg = pushFrame(raw);
  if (frameSeen >= FRAME_N) shedLevel = nextShedLevel(avg, shedLevel);
  const k = (Math.min(50, raw) / 16.67) * (last.speed || 1);
  const fade = elapsed <= last.durationMs ? 1 : 1 - (elapsed - last.durationMs) / FADE;
  const gentle = !!last.gentle;
  if (g?.setTransform) { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); }
  if (g) g.lineCap = "round";
  for (let i = 0; i < count; i++) {
    const p = pool[i];
    if (p.k === 0) {
      if (p.delay && elapsed < p.delay) continue;
      if (shedLevel >= 1 && p.keep >= 2) continue;
      if (shedLevel >= 2 && p.keep >= 1) continue;
      p.vy += (gentle ? 0.035 : 0.055) * k;
      p.x += (p.vx + Math.sin(p.ph + elapsed * 0.004) * (gentle ? 0.3 : 0.6)) * k;
      p.y += p.vy * k;
      p.rot += p.vr * k;
      if (!g?.fillRect) continue;
      g.globalAlpha = fade * (gentle ? 0.55 : 0.95);
      g.fillStyle = p.c;
      if (!gentle && shedLevel === 0) {
        const cos = Math.cos(p.rot);
        const sin = Math.sin(p.rot);
        g.setTransform(dpr * cos, dpr * sin, dpr * -sin, dpr * cos, dpr * p.x, dpr * p.y);
        g.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else {
        g.fillRect(p.x, p.y, p.w, p.h);
      }
    } else if (p.k === 1 && !p.lit) {
      if (p.delay && elapsed < p.delay) continue;
      if (shedLevel >= 2) continue;
      p.y += p.vy * k;
      if (p.y <= p.ty) {
        p.y = p.ty;
        p.lit = 1;
        p.burst = elapsed;
        for (let s = p.s0; s < p.s1; s++) {
          const sp = pool[s];
          if (shedLevel >= 2 && sp.keep >= 1) continue;
          if (shedLevel >= 1 && sp.keep >= 2) continue;
          sp.on = 1;
          sp.x = p.x;
          sp.y = p.y;
        }
      } else if (g?.fillRect) {
        g.globalAlpha = fade * (gentle ? 0.45 : 0.95);
        g.fillStyle = p.c;
        g.fillRect(p.x - 2, p.y, gentle ? 3 : 5, gentle ? 8 : 22);
      }
    } else if (p.k === 1 && p.lit && !gentle && g?.arc && elapsed - p.burst < 260) {
      const t = (elapsed - p.burst) / 260;
      g.globalAlpha = fade * (1 - t) * 0.9;
      g.fillStyle = p.c;
      g.beginPath();
      g.arc(p.x, p.y, 16 + 64 * (1 - t), 0, TAU);
      g.fill();
    } else if (p.k === 2 && p.on) {
      if (shedLevel >= 2 && p.keep >= 1) { p.on = 0; continue; }
      if (shedLevel >= 1 && p.keep >= 2) { p.on = 0; continue; }
      p.vy += (gentle ? 0.05 : 0.045) * k;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.life -= (gentle ? 0.014 : 0.0085) * k;
      if (p.life <= 0) { p.on = 0; continue; }
      if (!g?.fillRect) continue;
      g.globalAlpha = p.life * fade * (gentle ? 0.5 : 0.95);
      if (!gentle && shedLevel === 0 && g.stroke) {
        g.strokeStyle = p.c;
        g.lineWidth = p.w;
        g.beginPath();
        g.moveTo(p.x - p.vx * 2.4, p.y - p.vy * 2.4);
        g.lineTo(p.x, p.y);
        g.stroke();
      } else {
        g.fillStyle = p.c;
        g.fillRect(p.x, p.y, p.w, p.h);
      }
    } else if (p.k === 3 && !p.spent && !gentle) {
      if (shedLevel >= 1) { p.spent = 1; continue; }
      if (!p.on) {
        const rocket = pool[p.parent];
        if (!rocket || !rocket.lit || elapsed < rocket.burst + 160) continue;
        const sp = 3.2 + p.keep * 0.4;
        p.x = rocket.x;
        p.y = rocket.y;
        p.vx = Math.cos(p.ang) * sp;
        p.vy = Math.sin(p.ang) * sp;
        p.on = 1;
        p.life = 0.85;
      }
      p.vy += 0.09 * k;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.life -= 0.02 * k;
      if (p.life <= 0) { p.on = 0; p.spent = 1; continue; }
      if (!g?.fillRect) continue;
      g.globalAlpha = p.life * fade * 0.9;
      g.fillStyle = p.c;
      g.fillRect(p.x, p.y, p.w, p.h);
    }
  }
  if (g) g.globalAlpha = 1;
  if (run === gen && live && !glowOnly) arm(tick);
}

function dropToGlow() {
  if (!running) return;
  if (glowOnly && !canvas) {
    addGlow();
    return;
  }
  glowOnly = true;
  live = false;
  const cancel = view().cancelAnimationFrame || globalThis.cancelAnimationFrame;
  if (rafId && cancel) cancel(rafId);
  rafId = 0;
  if (g) {
    g.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    g.clearRect?.(0, 0, W, H);
  }
  canvas?.remove?.();
  canvas = null;
  g = null;
  count = 0;
  markShow(false);
  if (last) last.kind = "glow";
  addGlow();
}

export function stopWinEffects() {
  const was = running || live || !!canvas || ev.length > 0;
  gen += 1;
  live = false;
  running = false;
  glowOnly = false;
  const cancel = view().cancelAnimationFrame || globalThis.cancelAnimationFrame;
  if (rafId && cancel) cancel(rafId);
  rafId = 0;
  canvas?.remove?.();
  canvas = null;
  g = null;
  count = 0;
  unbind();
  clearGlow();
  markShow(false);
  if (was) hook.stops += 1;
}

export function startWinEffects(plan) {
  stopWinEffects();
  run = gen;
  last = plan || null;
  publish();
  hook.starts += 1;
  running = true;
  glowOnly = false;
  resetFrames();
  count = 0;
  if (!plan || plan.kind === "glow") {
    glowOnly = true;
    addGlow();
    bind();
    return;
  }
  const d = doc();
  if (!d?.body?.appendChild) return;
  canvas = d.createElement("canvas");
  canvas.setAttribute?.("data-testid", "win-fx");
  canvas.setAttribute?.("aria-hidden", "true");
  if (canvas.dataset) {
    canvas.dataset.testid = "win-fx";
    canvas.dataset.kind = plan.kind;
    canvas.dataset.gentle = plan.gentle ? "1" : "0";
    canvas.dataset.game = plan.game || "";
    canvas.dataset.particles = "0";
  }
  const style = canvas.style;
  if (style) {
    style.position = "fixed";
    style.inset = "0";
    style.pointerEvents = "none";
    style.zIndex = "49";
  }
  d.body.appendChild(canvas);
  markShow(!plan.gentle);
  g = canvas.getContext?.("2d") || null;
  fit();
  spawn(plan);
  bind();
  t0 = clock();
  prev = 0;
  arm(tick);
}

function presentWinEffects(session, game, state) {
  const token = state?.wonAt ?? state?.seed ?? 1;
  if (session?.fxOn && session.fxToken === token) {
    if (last?.kind === "glow") addGlow();
    return;
  }
  if (session) { session.fxOn = true; session.fxToken = token; }
  const next = winEffectsPlan({
    game, daily: !!state?.daily, pick: !!state?.pick, drawCount: state?.drawCount,
    reduce: reducedNow(), bedtime: doc()?.documentElement?.dataset?.theme !== "classic",
    narrow: (view().innerWidth || 0) < 500,
  });
  next.game = game;
  startWinEffects(next);
}

export { presentWinEffects };

export function dismissWinEffects(session) {
  if (session) { session.fxOn = false; session.fxToken = 0; }
  stopWinEffects();
}

publish();
