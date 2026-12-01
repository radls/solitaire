import { afterAll, afterEach, describe, expect, it } from "vitest";
import { winEffectsPlan } from "../src/win-effects-plan.js";
import { dismissWinEffects, nextShedLevel, presentWinEffects, startWinEffects, stopWinEffects } from "../src/win-effects.js";

const origNow = performance.now.bind(performance);
let now = 5000;
performance.now = () => now;

function classList() {
  const set = new Set();
  return {
    add(name) { set.add(name); },
    remove(name) { set.delete(name); },
    contains(name) { return set.has(name); },
  };
}

function listeners() {
  const list = [];
  return {
    list,
    addEventListener(type, fn) { list.push({ type, fn }); },
    removeEventListener(type, fn) {
      const i = list.findIndex((entry) => entry.type === type && entry.fn === fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
}

function installDom() {
  const nodes = [];
  const modal = { classList: classList() };
  const docListen = listeners();
  const winListen = listeners();
  let created = 0;
  const cancelled = [];
  let rafSeq = 0;
  let frame = null;
  const document = {
    hidden: false,
    visibilityState: "visible",
    documentElement: { dataset: { theme: "classic", motion: "" }, classList: classList() },
    body: {
      appendChild(node) {
        nodes.push(node);
        node.remove = () => {
          const i = nodes.indexOf(node);
          if (i >= 0) nodes.splice(i, 1);
        };
        return node;
      },
    },
    createElement() {
      created += 1;
      const canvas = {
        tag: "canvas",
        width: 0,
        height: 0,
        dataset: {},
        style: {},
        setAttribute(name, value) {
          if (name === "data-testid") canvas.dataset.testid = value;
          if (name === "aria-hidden") canvas.ariaHidden = value;
        },
        getContext() {
          return {
            setTransform() {},
            clearRect() {},
            fillRect() {},
            beginPath() {},
            arc() {},
            fill() {},
            save() {},
            restore() {},
            translate() {},
            rotate() {},
            globalAlpha: 1,
            fillStyle: "",
          };
        },
      };
      return canvas;
    },
    addEventListener: docListen.addEventListener,
    removeEventListener: docListen.removeEventListener,
    querySelector(sel) {
      if (sel === "#overlay .modal.win") return modal;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'canvas[data-testid="win-fx"]') return nodes.filter((node) => node.dataset.testid === "win-fx");
      if (sel === ".win-glow") return modal.classList.contains("win-glow") ? [modal] : [];
      return [];
    },
  };
  const window = {
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 3,
    requestAnimationFrame(fn) {
      frame = fn;
      rafSeq += 1;
      return rafSeq;
    },
    cancelAnimationFrame(id) { cancelled.push(id); },
    matchMedia() { return { matches: false }; },
    addEventListener: winListen.addEventListener,
    removeEventListener: winListen.removeEventListener,
  };
  globalThis.document = document;
  globalThis.window = window;
  return { nodes, modal, document, window, docListen, winListen, cancelled, created: () => created, frame: () => frame };
}

let env = installDom();

afterEach(() => {
  stopWinEffects();
});

afterAll(() => {
  performance.now = origNow;
  delete globalThis.document;
  delete globalThis.window;
});

function fresh() {
  stopWinEffects();
  now = 5000;
  env = installDom();
  return env;
}

function dimColor(color) {
  const match = String(color).match(/hsla\(\s*[\d.]+\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*,\s*([\d.]+)\s*\)/i);
  if (!match) return false;
  return Number(match[1]) <= 40 && Number(match[2]) <= 55 && Number(match[3]) <= 0.6;
}

function spawned(plan) {
  const confetti = plan.kind === "confetti" || plan.kind === "both" ? plan.confetti : 0;
  const bursts = plan.kind === "fireworks" || plan.kind === "both" ? plan.bursts : 0;
  const sparks = bursts ? plan.sparks : 0;
  const crackle = bursts && !plan.gentle ? plan.crackle || 0 : 0;
  return confetti + bursts * (1 + sparks + crackle);
}

describe("winEffectsPlan", () => {
  const games = ["klondike", "freecell", "golf", "kings"];

  it("maps every casual game, daily, pick, and draw 3", () => {
    expect(winEffectsPlan({ game: "klondike", drawCount: 1 }).kind).toBe("confetti");
    expect(winEffectsPlan({ game: "klondike" }).kind).toBe("confetti");
    expect(winEffectsPlan({ game: "klondike", drawCount: 3 }).kind).toBe("both");
    expect(winEffectsPlan({ game: "freecell" }).kind).toBe("fireworks");
    expect(winEffectsPlan({ game: "golf" }).kind).toBe("confetti");
    expect(winEffectsPlan({ game: "kings" }).kind).toBe("confetti");
    for (const game of games) {
      expect(winEffectsPlan({ game, daily: true }).kind).toBe(game === "klondike" ? "fireworks" : "fireworks");
      expect(winEffectsPlan({ game, daily: true, drawCount: 1 }).kind).toBe("fireworks");
      expect(winEffectsPlan({ game, pick: true }).kind).toBe("both");
      expect(winEffectsPlan({ game, daily: true, pick: true }).kind).toBe("both");
      expect(winEffectsPlan({ game, daily: true, drawCount: 3, pick: true }).kind).toBe("both");
    }
    expect(winEffectsPlan({ game: "klondike", daily: true, drawCount: 3 }).kind).toBe("both");
    expect(winEffectsPlan({ game: "klondike", daily: true, drawCount: 1 }).kind).toBe("fireworks");
    expect(winEffectsPlan({ game: "golf", daily: true, drawCount: 3 }).kind).toBe("fireworks");
    expect(winEffectsPlan({ game: "freecell", daily: true, drawCount: 3 }).kind).toBe("fireworks");
    expect(winEffectsPlan({ game: "kings", daily: true }).kind).toBe("fireworks");
  });

  it("uses the classic show, a calm bedtime budget, and glow when reduced", () => {
    const classic = winEffectsPlan({ game: "klondike" });
    const narrow = winEffectsPlan({ game: "klondike", narrow: true });
    const bed = winEffectsPlan({ game: "klondike", bedtime: true });
    const bedNarrow = winEffectsPlan({ game: "golf", bedtime: true, narrow: true });
    expect(classic).toMatchObject({
      kind: "confetti", gentle: false, confetti: 160, bursts: 12, sparks: 40, crackle: 12,
      durationMs: 6400, speed: 1, glow: true,
    });
    expect(narrow).toMatchObject({
      confetti: 80, bursts: 8, sparks: 28, crackle: 6, speed: 1, durationMs: 6400,
    });
    expect(bed).toMatchObject({
      gentle: true, confetti: 30, bursts: 2, sparks: 12, crackle: 0, durationMs: 4200, speed: 0.5,
    });
    expect(bedNarrow).toMatchObject({ gentle: true, confetti: 18, bursts: 1, sparks: 9, crackle: 0, speed: 0.5 });
    expect(classic.confetti).toBeGreaterThan(90);
    expect(classic.bursts).toBeGreaterThan(5);
    expect(classic.durationMs).toBeGreaterThan(3200);
    expect(bed.confetti).toBeLessThan(classic.confetti);
    expect(bed.bursts).toBeLessThan(classic.bursts);
    expect(bed.sparks).toBeLessThan(classic.sparks);
    expect(bed.speed).toBeLessThan(1);
    expect(bed.palette.every(dimColor)).toBe(true);
    expect(classic.palette.every((color) => color.startsWith("#"))).toBe(true);
    expect(classic).not.toHaveProperty("flash");
    for (const game of games) {
      const reduced = winEffectsPlan({ game, reduce: true, daily: true, pick: true, drawCount: 3, bedtime: true });
      expect(reduced).toMatchObject({
        kind: "glow", gentle: true, confetti: 0, bursts: 0, sparks: 0, crackle: 0, durationMs: 0, glow: true,
      });
      expect(reduced).not.toHaveProperty("flash");
      expect(spawned(reduced)).toBe(0);
    }
  });

  it("applies bedtime as exactly one third of the calm baseline, then the caps", () => {
    const calm = { confetti: 90, bursts: 5, sparks: 36 };
    const calmNarrow = { confetti: 55, bursts: 4, sparks: 26 };
    const bed = winEffectsPlan({ game: "klondike", bedtime: true });
    const narrow = winEffectsPlan({ game: "golf", bedtime: true, narrow: true });
    expect(bed.confetti).toBe(Math.min(30, Math.round(calm.confetti / 3)));
    expect(bed.bursts).toBe(Math.min(2, Math.max(1, Math.round(calm.bursts / 3))));
    expect(bed.sparks).toBe(Math.min(16, Math.round(calm.sparks / 3)));
    expect(bed).toMatchObject({ confetti: 30, bursts: 2, sparks: 12, crackle: 0, durationMs: 4200, speed: 0.5 });
    expect(narrow.confetti).toBe(Math.min(30, Math.round(calmNarrow.confetti / 3)));
    expect(narrow.bursts).toBe(Math.min(2, Math.max(1, Math.round(calmNarrow.bursts / 3))));
    expect(narrow.sparks).toBe(Math.min(16, Math.round(calmNarrow.sparks / 3)));
    expect(narrow).toMatchObject({ confetti: 18, bursts: 1, sparks: 9, crackle: 0 });
    expect(bed.confetti).toBe(30);
    expect(narrow.confetti).toBe(18);
  });

  it("stays inside the live particle caps", () => {
    const flags = [false, true];
    for (const game of games) {
      for (const narrow of flags) {
        for (const bedtime of flags) {
          for (const daily of flags) {
            for (const pick of flags) {
              const plan = winEffectsPlan({ game, narrow, bedtime, daily, pick, drawCount: pick ? 1 : 3 });
              expect(spawned(plan)).toBeLessThanOrEqual(narrow ? 450 : 900);
              expect(plan).not.toHaveProperty("flash");
              expect(plan.glow).toBe(true);
              if (bedtime && !plan.kind) expect(plan.crackle).toBe(0);
              if (bedtime) expect(plan.crackle).toBe(0);
            }
          }
        }
      }
    }
    const show = winEffectsPlan({ game: "klondike", drawCount: 3 });
    const phone = winEffectsPlan({ game: "klondike", drawCount: 3, narrow: true });
    expect(spawned(show)).toBeGreaterThan(90 + 5 + 5 * 36);
    expect(spawned(show)).toBeLessThanOrEqual(900);
    expect(spawned(phone)).toBeLessThanOrEqual(450);
    expect(spawned(phone)).toBeGreaterThan(55);
  });
});

describe("startWinEffects", () => {
  it("creates one canvas, replaces it on a second start, and stops cleanly", () => {
    const dom = fresh();
    const plan = winEffectsPlan({ game: "klondike" });
    plan.game = "klondike";
    startWinEffects(plan);
    expect(dom.nodes).toHaveLength(1);
    expect(dom.created()).toBe(1);
    const canvas = dom.nodes[0];
    expect(canvas.dataset).toMatchObject({
      testid: "win-fx", kind: "confetti", gentle: "0", particles: String(spawned(plan)), game: "klondike",
    });
    expect(canvas.style.pointerEvents).toBe("none");
    expect(canvas.style.position).toBe("fixed");
    expect(canvas.style.zIndex).toBe("49");
    expect(canvas.width).toBe(1280 * 2);
    expect(canvas.height).toBe(800 * 2);
    const fx = globalThis.__winFx;
    expect(fx.raf()).toBe(true);
    expect(fx.active()).toBe(true);
    expect(fx.canvases()).toBe(1);
    expect(fx.plan().kind).toBe("confetti");
    expect(fx.starts).toBe(1);
    expect(fx.stops).toBe(0);
    const firstId = dom.cancelled.length;
    startWinEffects(plan);
    expect(dom.nodes).toHaveLength(1);
    expect(dom.created()).toBe(2);
    expect(dom.cancelled.length).toBeGreaterThan(firstId);
    expect(fx.canvases()).toBe(1);
    expect(fx.starts).toBe(2);
    const liveId = dom.winListen.list.find((entry) => entry.type === "resize") ? true : false;
    expect(liveId).toBe(true);
    const rafBefore = dom.cancelled.length;
    stopWinEffects();
    expect(dom.nodes).toHaveLength(0);
    expect(dom.cancelled.length).toBeGreaterThan(rafBefore);
    expect(fx.raf()).toBe(false);
    expect(fx.active()).toBe(false);
    expect(fx.canvases()).toBe(0);
    expect(dom.docListen.list).toHaveLength(0);
    expect(dom.winListen.list).toHaveLength(0);
    expect(fx.stops).toBe(2);
    stopWinEffects();
    expect(fx.stops).toBe(2);
    expect(fx.plan()).toBe(plan);
  });

  it("draws a frame, ignores a stale frame, and removes the canvas when time is up", () => {
    const dom = fresh();
    const fireworks = winEffectsPlan({ game: "freecell" });
    startWinEffects(fireworks);
    expect(dom.nodes[0].dataset.kind).toBe("fireworks");
    expect(dom.nodes[0].dataset.particles).toBe(String(spawned(fireworks)));
    expect(() => dom.frame()(now + 16)).not.toThrow();
    expect(globalThis.__winFx.raf()).toBe(true);
    expect(dom.nodes).toHaveLength(1);
    const stale = dom.frame();
    stopWinEffects();
    expect(() => stale(now + 40)).not.toThrow();
    expect(dom.nodes).toHaveLength(0);
    now = 8000;
    const both = winEffectsPlan({ game: "klondike", drawCount: 3 });
    startWinEffects(both);
    expect(dom.nodes[0].dataset.particles).toBe(String(spawned(both)));
    expect(Number(dom.nodes[0].dataset.particles)).toBeLessThanOrEqual(900);
    dom.frame()(now + both.durationMs + 700);
    expect(dom.nodes).toHaveLength(0);
    expect(globalThis.__winFx.raf()).toBe(false);
    expect(globalThis.__winFx.active()).toBe(false);
  });

  it("stops when the page is hidden and draws no canvas for a glow plan", () => {
    const dom = fresh();
    startWinEffects(winEffectsPlan({ game: "golf", reduce: true }));
    expect(dom.created()).toBe(0);
    expect(dom.nodes).toHaveLength(0);
    expect(dom.modal.classList.contains("win-glow")).toBe(true);
    expect(globalThis.__winFx.raf()).toBe(false);
    expect(globalThis.__winFx.active()).toBe(true);
    expect(globalThis.__winFx.canvases()).toBe(0);
    dom.document.hidden = true;
    dom.document.visibilityState = "hidden";
    const vis = dom.docListen.list.filter((entry) => entry.type === "visibilitychange").map((entry) => entry.fn);
    expect(vis.length).toBeGreaterThan(0);
    vis.forEach((fn) => fn());
    expect(dom.modal.classList.contains("win-glow")).toBe(false);
    expect(globalThis.__winFx.active()).toBe(false);
    expect(dom.docListen.list).toHaveLength(0);
  });

  it("starts once per win and rebuilds a glow without a second start", () => {
    const dom = fresh();
    dom.window.matchMedia = () => ({ matches: false });
    const session = {};
    presentWinEffects(session, "klondike", { wonAt: 11, drawCount: 1 });
    expect(dom.nodes).toHaveLength(1);
    expect(dom.nodes[0].dataset.game).toBe("klondike");
    const starts = globalThis.__winFx.starts;
    presentWinEffects(session, "klondike", { wonAt: 11, drawCount: 1 });
    expect(globalThis.__winFx.starts).toBe(starts);
    expect(dom.nodes).toHaveLength(1);
    presentWinEffects(session, "klondike", { wonAt: 12, drawCount: 3 });
    expect(globalThis.__winFx.starts).toBe(starts + 1);
    expect(dom.nodes[0].dataset.kind).toBe("both");
    dismissWinEffects(session);
    expect(session.fxOn).toBe(false);
    expect(dom.nodes).toHaveLength(0);

    dom.document.documentElement.dataset.theme = "night";
    dom.window.innerWidth = 390;
    presentWinEffects(session, "kings", { wonAt: 20, seed: 4 });
    expect(dom.nodes[0].dataset.gentle).toBe("1");
    expect(Number(dom.nodes[0].dataset.particles)).toBeLessThan(90);
    expect(globalThis.__winFx.plan().speed).toBeLessThan(1);

    dismissWinEffects(session);
    dom.window.matchMedia = () => ({ matches: true });
    dom.document.documentElement.dataset.theme = "classic";
    presentWinEffects(session, "freecell", { wonAt: 30, daily: "2026-11-20", pick: "2026-11-18" });
    const glowStarts = globalThis.__winFx.starts;
    expect(dom.nodes).toHaveLength(0);
    expect(dom.modal.classList.contains("win-glow")).toBe(true);
    expect(globalThis.__winFx.plan().kind).toBe("glow");
    dom.modal.classList.remove("win-glow");
    presentWinEffects(session, "freecell", { wonAt: 30, daily: "2026-11-20", pick: "2026-11-18" });
    expect(globalThis.__winFx.starts).toBe(glowStarts);
    expect(dom.modal.classList.contains("win-glow")).toBe(true);
  });

  it("cancels the loop and falls back to glow when reduced motion turns on", () => {
    const dom = fresh();
    const mqListeners = [];
    let mo = null;
    const Prev = globalThis.MutationObserver;
    dom.window.matchMedia = () => ({
      matches: false,
      addEventListener(type, fn) { mqListeners.push({ type, fn }); },
      removeEventListener(type, fn) {
        const i = mqListeners.findIndex((entry) => entry.fn === fn);
        if (i >= 0) mqListeners.splice(i, 1);
      },
    });
    globalThis.MutationObserver = class {
      constructor(fn) { this.fn = fn; mo = this; }
      observe() {}
      disconnect() { if (mo === this) mo = null; }
    };
    try {
      startWinEffects(winEffectsPlan({ game: "klondike", drawCount: 3 }));
      expect(dom.nodes).toHaveLength(1);
      expect(globalThis.__winFx.raf()).toBe(true);
      const changes = mqListeners.filter((entry) => entry.type === "change");
      expect(changes.length).toBeGreaterThan(0);
      changes.forEach((entry) => entry.fn({ matches: true }));
      expect(dom.nodes).toHaveLength(0);
      expect(dom.modal.classList.contains("win-glow")).toBe(true);
      expect(globalThis.__winFx.raf()).toBe(false);
      expect(globalThis.__winFx.active()).toBe(true);
      expect(globalThis.__winFx.canvases()).toBe(0);
      expect(globalThis.__winFx.plan().kind).toBe("glow");

      stopWinEffects();
      dom.modal.classList.remove("win-glow");
      startWinEffects(winEffectsPlan({ game: "freecell" }));
      expect(dom.nodes).toHaveLength(1);
      dom.document.documentElement.dataset.motion = "reduce";
      expect(typeof mo?.fn).toBe("function");
      mo.fn();
      expect(dom.nodes).toHaveLength(0);
      expect(dom.modal.classList.contains("win-glow")).toBe(true);
      expect(globalThis.__winFx.raf()).toBe(false);

      stopWinEffects();
      dom.document.documentElement.dataset.motion = "";
      dom.document.documentElement.classList.remove("reduce-motion");
      dom.modal.classList.remove("win-glow");
      delete globalThis.MutationObserver;
      startWinEffects(winEffectsPlan({ game: "golf" }));
      expect(dom.nodes).toHaveLength(1);
      dom.document.documentElement.classList.add("reduce-motion");
      expect(() => dom.frame()(now + 30)).not.toThrow();
      expect(dom.nodes).toHaveLength(0);
      expect(globalThis.__winFx.raf()).toBe(false);
      expect(globalThis.__winFx.active()).toBe(true);
      expect(globalThis.__winFx.plan().kind).toBe("glow");
      expect(dom.modal.classList.contains("win-glow")).toBe(true);
    } finally {
      if (Prev) globalThis.MutationObserver = Prev;
      else delete globalThis.MutationObserver;
    }
  });
});

describe("frame-time load shedding", () => {
  it("keeps the full show at 60fps and steps up under sustained load", () => {
    expect(nextShedLevel(16.7, 0)).toBe(0);
    expect(nextShedLevel(25, 0)).toBe(1);
    expect(nextShedLevel(40, 0)).toBe(2);
    expect(nextShedLevel(25, 2)).toBe(2);
  });
  it("steps back down once frames are fast again", () => {
    expect(nextShedLevel(16.7, 2)).toBe(1);
    expect(nextShedLevel(16.7, 1)).toBe(0);
    expect(nextShedLevel(20, 1)).toBe(1);
  });
  it("one slow frame in a full window of fast ones does not shed (samples clamp to 34ms)", () => {
    const avg = (7 * 16.7 + Math.min(34, 167)) / 8;
    expect(nextShedLevel(avg, 0)).toBe(0);
  });
});
