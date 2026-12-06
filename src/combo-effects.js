/**
 * Combo word and board shake. DOM only. The plan comes from combo-plan.js.
 *
 * Golf and King's Corners are not wired. They have no foundations and no
 * existing multi-card auto-clear, so there is no chain to present. The
 * helpers here are game-agnostic: pass a plan built from a real chain.
 * A board-clear word is only for a chain that already ended in a win.
 * It sits over the win dialog and the win effects. It does not start them,
 * replace them, or delay them.
 */

import { comboPlan } from "./combo-plan.js";

const WORD_MS = 1000;

const doc = () => globalThis.document;
const view = () => globalThis.window || globalThis;

const hook = {
  active() { return !!wordEl; },
  plan() { return current; },
  shaking() { return !!shakeRoot?.classList?.contains?.("combo-shake"); },
};
let wordEl = null;
let shakeRoot = null;
let current = null;
let wordTimer = 0;
let shakeTimer = 0;
let bound = false;
const ev = [];

function publish() {
  globalThis.__combo = hook;
  if (globalThis.window) globalThis.window.__combo = hook;
}

export function comboContext() {
  const w = view();
  const root = doc()?.documentElement;
  let reduce = false;
  try {
    reduce = w.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    reduce = false;
  }
  if (root?.classList?.contains?.("reduce-motion") || root?.dataset?.motion === "reduce") reduce = true;
  return {
    reduce,
    bedtime: root?.dataset?.theme !== "classic",
    narrow: (w.innerWidth || 0) < 500,
  };
}

function listen(target, type, fn) {
  if (typeof target?.addEventListener !== "function") return;
  target.addEventListener(type, fn);
  ev.push(target, type, fn);
}

function unbind() {
  for (let i = 0; i < ev.length; i += 3) ev[i].removeEventListener(ev[i + 1], ev[i + 2]);
  ev.length = 0;
  bound = false;
}

function onVis() {
  const d = doc();
  if (d && (d.hidden === true || d.visibilityState === "hidden")) clearCombo();
}

function bind() {
  if (bound) return;
  const w = view();
  listen(doc(), "visibilitychange", onVis);
  listen(w, "pagehide", clearCombo);
  listen(w, "popstate", clearCombo);
  bound = true;
}

function dropShake() {
  if (shakeTimer) {
    view().clearTimeout?.(shakeTimer);
    shakeTimer = 0;
  }
  const root = shakeRoot;
  if (!root?.classList) return;
  root.classList.remove("combo-shake");
  if (root.dataset) delete root.dataset.comboShake;
  root.removeEventListener?.("animationend", onShakeEnd);
}

function clearShakeStyle() {
  dropShake();
  const root = shakeRoot || doc()?.getElementById?.("app");
  shakeRoot = null;
  if (!root?.style) return;
  root.style.removeProperty?.("--combo-amp");
  root.style.removeProperty?.("--combo-ms");
  if (root.dataset) {
    delete root.dataset.comboAmp;
    delete root.dataset.comboMs;
  }
}

function onShakeEnd(event) {
  if (event?.animationName !== "combo-shake") return;
  dropShake();
}

function applyShake(plan) {
  const root = doc()?.getElementById?.("app");
  if (!root?.classList || !plan?.shake?.enabled) return;
  dropShake();
  shakeRoot = root;
  root.style?.setProperty?.("--combo-amp", `${plan.shake.amplitudePx}px`);
  root.style?.setProperty?.("--combo-ms", `${plan.shake.durationMs}ms`);
  root.classList.add("combo-shake");
  if (root.dataset) {
    root.dataset.comboShake = "1";
    root.dataset.comboAmp = String(plan.shake.amplitudePx);
    root.dataset.comboMs = String(plan.shake.durationMs);
  }
  root.addEventListener?.("animationend", onShakeEnd);
  const ms = Math.max(0, plan.shake.durationMs) + 80;
  const timeout = view().setTimeout?.bind(view());
  if (timeout) shakeTimer = timeout(dropShake, ms) || 0;
}

function dropWord() {
  if (wordTimer) {
    view().clearTimeout?.(wordTimer);
    wordTimer = 0;
  }
  wordEl?.remove?.();
  wordEl = null;
}

export function clearCombo() {
  dropWord();
  clearShakeStyle();
  current = null;
  unbind();
  publish();
}

export function presentCombo(plan) {
  clearCombo();
  if (!plan?.show) return;
  const d = doc();
  if (!d?.body?.appendChild) return;
  current = plan;
  const el = d.createElement("div");
  el.className = "combo-word";
  el.id = "combo-word";
  el.setAttribute("data-testid", "combo-word");
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  el.setAttribute("aria-atomic", "true");
  if (el.dataset) {
    el.dataset.testid = "combo-word";
    el.dataset.comboCount = String(plan.label?.match?.(/(\d+)\s*$/)?.[1] || "");
    el.dataset.comboTier = plan.tier || "";
    el.dataset.comboBoard = plan.boardClear ? "1" : "0";
    el.dataset.comboTone = d.documentElement?.dataset?.theme === "classic" ? "classic" : "bedtime";
  }
  el.textContent = plan.label || plan.word || "";
  d.body.appendChild(el);
  wordEl = el;
  if (plan.shake?.enabled && !comboContext().reduce) applyShake(plan);
  const timeout = view().setTimeout?.bind(view());
  if (timeout) wordTimer = timeout(() => clearCombo(), WORD_MS) || 0;
  bind();
  publish();
}

/** Build the plan from the live theme and present it when the chain is long enough. */
export function offerCombo(count, boardClear) {
  const plan = comboPlan({ count, boardClear: !!boardClear, ...comboContext() });
  if (plan.show) presentCombo(plan);
  return plan;
}

publish();
