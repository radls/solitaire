import { shareCardHTML } from "./share.js";
import { formatDailyLabel } from "./daily.js";
import { SUIT_GLYPH } from "./game/cards.js";
import { armCardSettle, cancelCardSettle, makeCardElement } from "./card-view.js";
import { setPileSeed } from "./pile-skew.js";
import { applyCardBack, ensureDealBack, nextCardBack, tiltSheenPressed, tiltToggleHTML } from "./card-backs.js";
import {
  cloneState,
  continueClock,
  deal,
  elapsedMs,
  completedFoundationIndexes,
  foundationCountLabel,
  foundationStep,
  hint as findHint,
  isTriviallySolvable,
  isWon,
  listLegalMoves,
  moveCards,
} from "./game/freecell.js";
import { meterElapsed, restoreClock, syncClock, undoAfterEndBlocked } from "./game/clock.js";
import { resumeAudio, sounds } from "./audio.js";
import { FREECELL_KEY, loadFreeCell, loadPrefs, markPickDone, saveFreeCell, savePrefs } from "./storage.js";
import { createSaveSync } from "./save-sync.js";
import { offerInstallHint } from "./install-hint.js";
import { paintDragTilt, shakeMoved } from "./motion.js";
import { createSlides } from "./slide.js";
import { creditHTML, tipEntryHTML, toggleTipPanel, winScreenTipHTML } from "./tip.js";
import {
  canResume,
  creditDailyWin,
  dailyDoneText,
  dailyFreeCellDeal,
  seedStatusText,
  todayKey,
  tomorrowDealHTML,
} from "./daily.js";
import { winCelebrateHTML } from "./celebrate.js";
import { dismissWinEffects, presentWinEffects } from "./win-effects.js";
import { clearCombo, offerCombo } from "./combo-effects.js";
import { bumpWinStreak, coerceStreak, notePersonalBest, personalBestHTML } from "./records.js";
import { createDealTracker, stampNewDeal } from "./history-tracker.js";
import { abandonsStreak, dailyAlongsidePlan, flattenSlots, isDailyBoard, placeBoard, takeSlots } from "./slots.js";
import { formatPickResult, pickForDate, pickOpenPlan } from "./groks-pick.js";
import {
  bindThumb,
  fanPeek,
  isPhonePortrait,
  kbdTipsHTML,
  layoutBottomInset,
  listenLayout,
  shrinkToFit,
  syncThumbDisabled,
  touchTipsHTML,
} from "./phone-layout.js";

const DRAG_THRESHOLD = 7;
const DOUBLE_MS = 420;
const HISTORY_CAP = 200;
const GAP = 4;
const PHONE_GAP = 2;
const PHONE_RATIO = 1.5;

const ICONS = {
  mute: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg>`,
  unmute: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4zm11.5-4.5-1.4 1.4A6.5 6.5 0 0 1 18 12a6.5 6.5 0 0 1-3.9 5.9l1.4 1.4A8.5 8.5 0 0 0 20 12a8.5 8.5 0 0 0-4.5-7.5zM16 4.2 4.2 16l1.4 1.4L17.4 5.6 16 4.2z"/></svg>`,
};

function randomDeal() {
  return 1 + Math.floor(Math.random() * 32000);
}

export function mount(options = {}) {
  const ac = new AbortController();
  const listen = (target, type, handler, options) => {
    if (!target) return;
    target.addEventListener(type, handler, { ...options, signal: ac.signal });
  };

  const kicker = document.getElementById("game-kicker");
  if (kicker) kicker.textContent = "FreeCell";
  const scoreWrap = document.getElementById("meter-score-wrap");
  if (scoreWrap) scoreWrap.hidden = true;
  document.body.dataset.game = "freecell";

  const toolbar = document.getElementById("toolbar");
  if (toolbar) {
    toolbar.innerHTML = `
      <button type="button" class="btn" id="btn-undo" data-testid="btn-undo" title="Undo (U)">Undo</button>
      <button type="button" class="btn" id="btn-new" data-testid="btn-new" aria-label="New deal" title="New deal (N)">New</button>
      <button type="button" class="btn" id="btn-hint" data-testid="btn-hint" title="Hint (H)">Hint</button>
      <button type="button" class="btn" id="btn-finish" data-testid="btn-finish" hidden title="Send remaining cards to the foundations">Finish</button>
      <button type="button" class="icon-btn" id="btn-help" data-testid="btn-help" aria-label="Help">?</button>
      <button type="button" class="icon-btn" id="btn-mute" data-testid="btn-sound" aria-label="Turn sound on"></button>`;
  }

  const root = {
    table: document.getElementById("table"),
    overlay: document.getElementById("overlay"),
    dragLayer: document.getElementById("drag-layer"),
    time: document.getElementById("meter-time"),
    moves: document.getElementById("meter-moves"),
    status: document.getElementById("status-text"),
    seed: document.getElementById("status-seed"),
    undo: document.getElementById("btn-undo"),
    finish: document.getElementById("btn-finish"),
    mute: document.getElementById("btn-mute"),
  };

  const saved = loadFreeCell();
  const sync = createSaveSync({ key: FREECELL_KEY });
  sync.note(saved.rev);
  let holdWrite = false;
  const slots0 = takeSlots(saved, { nested: false });
  const session = {
    state: null,
    history: [],
    slots: slots0,
    stats: saved.stats,
    bestNote: "",
    glow: { foundations: [] },
    glowTimer: 0,
    selected: null,
    hintMove: null,
    drag: null,
    lastClick: { key: "", at: 0 },
    muted: loadPrefs().sound !== true,
    modal: null,
    countedPlay: false,
    countedWin: false,
    winShown: false,
    autoTimer: 0,
    clockPlayed: false,
    animating: false,
    landedId: null,
    cardBack: null,
  };

  const slides = createSlides();

  const params = new URLSearchParams(location.search);
  const rawDeal = Number(params.get("deal"));
  // Shared links open the same Microsoft deal: ?game=freecell&deal=N.
  const urlDeal = params.get("game") === "freecell" && Number.isInteger(rawDeal) && rawDeal >= 1 && rawDeal <= 32000 ? rawDeal : null;
  const badDeal = params.get("game") === "freecell" && params.has("deal") && urlDeal == null;
  const today = todayKey();
  const pickEntry = pickForDate(today);
  const wantPick = pickEntry?.game === "freecell" && (options.pick === true || params.get("pick") === "1");
  const wantDaily = !wantPick && (options.daily === true || (params.get("daily") === "1" && params.get("game") === "freecell"));
  const wantCasual = options.casual === true;
  const openRules = {
    isFinished: (state) => !!(state.won || isWon(state)),
    needsConfirm: (state) => state.moves > 0 && !state.won && !isWon(state),
  };
  let bootPickConfirm = false;
  const doneFree = (state) => !!(state?.won || isWon(state));

  function adopt(pack) {
    session.state = structuredClone(pack.state);
    session.history = structuredClone(pack.history ?? []).slice(-HISTORY_CAP);
    session.countedPlay = session.state.moves > 0;
    if (!session.state.startedAt || typeof pack.savedAt === "number") restoreClock(session.state, pack.savedAt);
    session.cardBack = nextCardBack(pack?.cardBack, "resume");
    applyCardBack(session.cardBack);
  }

  if (wantPick) {
    const casual = slots0.casual?.state && !doneFree(slots0.casual.state) ? slots0.casual : null;
    const plan = pickOpenPlan(casual?.state ?? null, today, openRules);
    // Resume only today's unfinished pick. Another in-progress save confirms first.
    if ((plan === "resume" || plan === "confirm") && casual) {
      adopt(casual);
      bootPickConfirm = plan === "confirm";
    } else {
      session.state = deal(pickEntry.seed);
      session.state.daily = today;
      session.state.pick = today;
    }
  } else if (wantDaily) {
    const plan = dailyAlongsidePlan(slots0.daily?.state, today, doneFree);
    if ((plan === "resume" || plan === "done") && slots0.daily?.state) adopt(slots0.daily);
    else {
      session.state = deal(dailyFreeCellDeal(today));
      session.state.daily = today;
    }
  } else if (urlDeal != null) {
    session.state = deal(urlDeal);
  } else if (!wantCasual && slots0.active === "daily" && slots0.daily?.state && !doneFree(slots0.daily.state)) {
    adopt(slots0.daily);
  } else if (slots0.casual?.state && !doneFree(slots0.casual.state)) {
    adopt(slots0.casual);
  } else {
    session.state = deal(randomDeal());
  }

  let alive = true;

  const historyTracker = createDealTracker({ game: "freecell" });
  let adopting = false;

  function closeStaleModal(prev) {
    if (!session.modal || session.modal === "help") return;
    const now = session.state;
    const same = !!(prev?.dealId && now?.dealId && prev.dealId === now.dealId);
    const won = !!(now?.won || (now && isWon(now)));
    if (same && session.modal === "win" && won) return;
    if (session.modal === "win" || session.modal === "confirm") hideOverlay();
  }

  function holdFresh() {
    holdWrite = true;
    historyTracker.rebase(null);
    session.history = [];
    session.selected = null;
    session.hintMove = null;
    session.drag = null;
    session.clockPlayed = false;
    session.countedPlay = false;
    session.countedWin = false;
    session.winShown = false;
    session.landedId = null;
    session.state = stampNewDeal(deal(randomDeal()));
  }

  function adoptRemote() {
    if (adopting) return;
    adopting = true;
    try {
      interruptMotion();
      const record = loadFreeCell();
      sync.note(record.rev);
      const prev = session.state;
      session.slots = takeSlots(record, { nested: false });
      if (record.stats) session.stats = record.stats;
      const pack = session.slots.active === "daily" ? session.slots.daily : session.slots.casual;
      if (!pack?.state) {
        holdFresh();
        closeStaleModal(prev);
        render();
        refreshMeters();
        return;
      }
      holdWrite = false;
      adopt(pack);
      session.selected = null;
      session.hintMove = null;
      session.drag = null;
      session.clockPlayed = session.state.moves > 0 || session.history.length > 0;
      session.countedPlay = session.state.moves > 0;
      session.winShown = !!(session.state.won || isWon(session.state));
      session.countedWin = session.winShown;
      historyTracker.rebase(session.state);
      closeStaleModal(prev);
      render();
      refreshMeters();
    } finally {
      adopting = false;
    }
  }

  function acceptLive() {
    if (!sync.isStale()) return true;
    adoptRemote();
    return false;
  }

  function persist(fromUser = false) {
    if (!session.state) {
      if (sync.isStale()) adoptRemote();
      return false;
    }
    if (sync.isStale()) {
      adoptRemote();
      return false;
    }
    if (holdWrite && !fromUser) return false;
    holdWrite = false;
    const rev = sync.claim();
    historyTracker.observe(session.state);
    session.cardBack = ensureDealBack(session.cardBack);
    applyCardBack(session.cardBack);
    session.slots = placeBoard(session.slots, session.state, session.history.slice(-HISTORY_CAP), Date.now(), {
      cardBack: session.cardBack,
    });
    saveFreeCell({ ...flattenSlots(session.slots, { stats: session.stats }), rev });
    return true;
  }

  function setStatus(text) {
    root.status.textContent = text;
    if (window.innerWidth <= 600) requestAnimationFrame(() => fit());
  }

  function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function locKey(loc) {
    if (!loc) return "";
    return `${loc.zone}:${loc.index ?? ""}:${loc.count ?? 1}`;
  }

  function parseLoc(el) {
    if (!el?.dataset?.zone) return null;
    return {
      zone: el.dataset.zone,
      index: el.dataset.index == null || el.dataset.index === "" ? undefined : Number(el.dataset.index),
      count: Number(el.dataset.count || 1),
    };
  }

  function parseDrop(el) {
    const raw = el?.closest?.("[data-drop]")?.dataset.drop;
    if (!raw) return null;
    const [zone, index] = raw.split(":");
    return { zone, index: Number(index) };
  }

  function isSelected(loc, count) {
    const sel = session.selected;
    if (!sel) return false;
    return sel.zone === loc.zone && sel.index === loc.index && (sel.count ?? 1) === count;
  }

  function prefersReducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  }

  function stepDelay() {
    return prefersReducedMotion() ? 0 : 90;
  }

  function makeCard(card, loc, count, playable) {
    const el = makeCardElement(card, loc, count, playable, isSelected(loc, count));
    if (
      session.landedId &&
      card.id === session.landedId &&
      loc.zone === "foundation" &&
      !prefersReducedMotion()
    ) {
      el.classList.add("fc-land");
    }
    if (el.classList.contains("selected")) el.style.zIndex = "40";
    return el;
  }

  function foundationLandedId(before, after) {
    for (let i = 0; i < after.foundations.length; i++) {
      const next = after.foundations[i];
      const prev = before.foundations[i] ?? [];
      if (next.length > prev.length) return next[next.length - 1].id;
    }
    return null;
  }

  function well(content = "") {
    const el = document.createElement("div");
    el.className = "well";
    el.innerHTML = content;
    return el;
  }

  function renderSlot(zone, index, fill) {
    const slot = document.createElement("div");
    slot.className = `slot ${zone}`;
    slot.dataset.drop = `${zone}:${index}`;
    slot.dataset.zone = zone;
    slot.dataset.index = String(index);
    fill(slot);
    return slot;
  }

  function clearLayoutVars() {
    for (const key of ["--card-w", "--card-h", "--fc-peek", "--peek-up", "--peek-down", "--col-gap", "--waste-extra", "--waste-spread"]) {
      document.body.style.removeProperty(key);
    }
  }

  function applyFreeCellFit(cardW, cardH, peek, gap = GAP) {
    const style = document.body.style;
    style.setProperty("--card-w", `${cardW}px`);
    style.setProperty("--card-h", `${cardH}px`);
    style.setProperty("--fc-peek", `${peek}px`);
    style.setProperty("--col-gap", `${gap}px`);
  }

  function fit() {
    const board = root.table.querySelector(".board.freecell");
    if (!board) return;
    const width = board.clientWidth;
    if (!width) return;
    const phone = window.innerWidth <= 600;
    // Phones: tighter gaps so the eight columns get wider cards, and a taller card face.
    const gapPx = phone ? PHONE_GAP : GAP;
    const ratio = phone ? PHONE_RATIO : 1.42;
    let cardW = Math.max(30, Math.min(110, Math.floor((width - gapPx * 7) / 8)));
    let cardH = Math.round(cardW * ratio);
    const longest = Math.max(1, ...session.state.cascades.map((pile) => pile.length));
    const headerH = document.querySelector(".topbar")?.offsetHeight ?? 0;
    const statusH = document.querySelector(".status")?.offsetHeight ?? 0;
    const topH = board.querySelector(".fc-top")?.offsetHeight || cardH;
    const table = root.table;
    const ts = table ? getComputedStyle(table) : null;
    const padY = ts ? (parseFloat(ts.paddingTop) || 0) + (parseFloat(ts.paddingBottom) || 0) : 0;
    const gap = parseFloat(getComputedStyle(board).rowGap) || 0;
    let peek = Math.round(cardW * 0.34);

    if (window.innerWidth <= 600) {
      const contentSpace = Math.floor(window.innerHeight - layoutBottomInset() - headerH - statusH - padY - gap - 4);
      const steps = Math.max(0, longest - 1);
      const fitsWidth = (w) => {
        const ch = Math.round(w * ratio);
        return ch + ch + steps <= contentSpace;
      };
      if (!fitsWidth(cardW)) cardW = shrinkToFit(cardW, 24, fitsWidth);
      cardH = Math.round(cardW * ratio);
      peek = Math.round(cardW * 0.5);
      const availH = contentSpace - cardH;
      if (steps > 0) {
        if (isPhonePortrait()) {
          // FreeCell is face-up: let the overlap open up to 60% of a card so ranks and pips read clearly.
          const fill = Math.floor((availH - cardH) / steps);
          peek = fill >= peek ? Math.min(fill, Math.round(cardH * 0.6)) : fanPeek(peek, cardH, availH, steps);
        }
        else {
          const room = Math.floor((availH - cardH) / steps);
          const natural = peek;
          if (room >= 14) peek = Math.min(natural, room);
          else peek = Math.max(1, Math.min(natural, room));
        }
      }
      applyFreeCellFit(cardW, cardH, peek, gapPx);
      return;
    }

    const availH = window.innerHeight - layoutBottomInset() - headerH - statusH - topH - padY - gap - 4;
    if (longest > 1) {
      const room = Math.floor((availH - cardH) / (longest - 1));
      const natural = Math.round(cardW * 0.34);
      if (room >= 14) peek = Math.min(natural, room);
      else peek = Math.max(1, Math.min(natural, room));
    }
    applyFreeCellFit(cardW, cardH, peek);
  }

  function updateMute() {
    root.mute.innerHTML = session.muted ? ICONS.unmute : ICONS.mute;
    root.mute.setAttribute("aria-label", session.muted ? "Turn sound on" : "Turn sound off");
    root.mute.setAttribute("aria-pressed", session.muted ? "false" : "true");
  }

  function nudgeBoard(from) {
    shakeMoved(from || session.selected);
  }

  function render() {
    const slideFrom = slides.capture(root.table);
    const state = session.state;
    setPileSeed(state?.seed ?? state?.dealNumber ?? 0);
    applyCardBack(session.cardBack);
    const board = document.createElement("div");
    board.className = "board freecell";

    const top = document.createElement("div");
    top.className = "fc-top";
    top.setAttribute("aria-label", "Free cells and foundations");
    state.freecells.forEach((card, index) => {
      top.appendChild(
        renderSlot("freecell", index, (slot) => {
          slot.appendChild(well(""));
          if (card) slot.appendChild(makeCard(card, { zone: "freecell", index }, 1, true));
        }),
      );
    });
    state.foundations.forEach((pile, index) => {
      top.appendChild(
        renderSlot("foundation", index, (slot) => {
          const glyph = pile.length ? SUIT_GLYPH[pile[pile.length - 1].suit] : "A";
          slot.appendChild(well(glyph));
          if (session.glow.foundations.includes(index)) slot.classList.add("pile-glow");
          const count = document.createElement("span");
          count.className = "badge foundation-count";
          count.dataset.testid = "foundation-count";
          count.textContent = foundationCountLabel(pile);
          slot.appendChild(count);
          if (pile.length) {
            const card = pile[pile.length - 1];
            slot.appendChild(makeCard(card, { zone: "foundation", index }, 1, false));
          }
        }),
      );
    });

    const cascades = document.createElement("div");
    cascades.className = "fc-cascades";
    cascades.setAttribute("aria-label", "Cascades");
    state.cascades.forEach((pile, index) => {
      cascades.appendChild(
        renderSlot("cascade", index, (slot) => {
          slot.appendChild(well(""));
          const stack = document.createElement("div");
          stack.className = "pile";
          pile.forEach((card, row) => {
            const count = pile.length - row;
            const el = makeCard(card, { zone: "cascade", index }, count, true);
            if (!el.style.zIndex) el.style.zIndex = String(row + 1);
            stack.appendChild(el);
          });
          slot.appendChild(stack);
        }),
      );
    });

    board.append(top, cascades);
    root.table.replaceChildren(board);
    session.landedId = null;
    root.moves.textContent = String(state.moves);
    root.seed.textContent = seedStatusText(state);
    root.undo.disabled = session.history.length === 0 || undoClosed();
    syncThumbDisabled();
    if (root.finish) {
      const home = state.won || isWon(state);
      root.finish.hidden = home || !isTriviallySolvable(state);
    }
    applyHintHighlight();
    updateMute();
    fit();
    requestAnimationFrame(() => {
      if (alive) fit();
    });
    if (slideFrom.size === 0 && (state.moves ?? 0) === 0) slides.setDeal(true);
    slides.play(root.table, slideFrom);
  }

  function syncPlayClock() {
    if (!session.state || !root.overlay) return;
    const paused = !root.overlay.hidden || document.visibilityState === "hidden";
    syncClock(session.state, paused);
  }

  function readMeter(now = Date.now()) {
    const state = session.state;
    if (!state) return 0;
    if (state.moves > 0 || session.history.length > 0) session.clockPlayed = true;
    const historyLength = session.history.length > 0 ? session.history.length : session.clockPlayed ? 1 : 0;
    return meterElapsed(state, historyLength, now);
  }

  function refreshMeters() {
    if (!alive) return;
    syncPlayClock();
    root.time.textContent = formatTime(readMeter());
  }

  function hideOverlay() {
    const celebrate = session.modal === "win" && !!session.state && !!(session.state.won || isWon(session.state));
    dismissWinEffects(session);
    session.modal = null;
    root.overlay.hidden = true;
    root.overlay.innerHTML = "";
    syncPlayClock();
    if (celebrate) offerInstallHint();
  }

  function applyHintHighlight() {
    const move = session.hintMove;
    if (!move) return;
    const fromSel = `.card[data-zone="${move.from.zone}"][data-index="${move.from.index}"][data-count="${move.from.count ?? 1}"]`;
    document.querySelector(fromSel)?.classList.add("hint-from");
    document.querySelector(`[data-drop="${move.to.zone}:${move.to.index}"]`)?.classList.add("hint-to");
  }

  function showWin() {
    const state = session.state;
    const won = session.stats.won || 0;
    const played = Math.max(session.stats.played || 0, won);
    session.winShown = true;
    session.modal = "win";
    root.overlay.hidden = false;
    root.overlay.innerHTML = `<div class="modal win" data-testid="win-modal">
      <p class="big">Well played</p>
      ${winCelebrateHTML()}
      <p>${state.moves} moves · ${formatTime(elapsedMs(state))}</p>
      <p data-testid="win-count">Wins ${won} of ${played}</p>
      ${personalBestHTML(session.bestNote)}
      ${dailyDoneHTML()}
      ${state.daily === todayKey() ? tomorrowDealHTML() : ""}
      ${pickResultHTML()}
      ${winScreenTipHTML(session.stats.streak)}
      <div class="modal-actions">
        <button type="button" class="btn primary" data-act="new">New deal</button>
      </div>
    </div>`;
    syncPlayClock();
    presentWinEffects(session, "freecell", state);
  }

  function showHelp() {
    dismissWinEffects(session);
    session.modal = "help";
    root.overlay.hidden = false;
    const gestures = `<p>Tap a card, then tap a free cell, cascade, or foundation.</p><p>Drag to choose the spot. Double-tap sends one card to a foundation, or into an open free cell.</p>`;
    const shortcuts = `<li><kbd>N</kbd> new deal</li><li><kbd>U</kbd> or <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo</li><li><kbd>H</kbd> hint</li>`;
    root.overlay.innerHTML = `<div class="modal" data-testid="help-modal">
      <h2>FreeCell</h2>
      <div class="help-tip-row">${tipEntryHTML("help-tip")}</div>
      ${touchTipsHTML(gestures)}
      <p>Microsoft deal numbers 1–32000. Eight cascades, all cards face up. Four free cells and four foundations.</p>
      <p>Build cascades down by alternating color. Any card or legal run may move to an empty cascade. Build foundations up by suit, ace through king. A free cell holds one card.</p>
      ${tiltToggleHTML(tiltSheenPressed())}
      <p data-testid="deal-number">Deal #${session.state.dealNumber}</p>
      <form class="deal-form" data-deal-form>
        <input data-testid="deal-input" inputmode="numeric" type="text" autocomplete="off" value="${session.state.dealNumber}" aria-label="Deal number" style="font-size:16px" />
        <button type="submit" class="btn primary">Deal</button>
      </form>
      ${kbdTipsHTML(shortcuts)}
      <div class="modal-actions">
        <button type="button" class="btn primary" data-act="close">Close</button>
      </div>
      ${creditHTML("help-credit")}
    </div>`;
    syncPlayClock();
  }

  function gameInProgress() {
    return session.state.moves > 0 && !session.state.won && !isWon(session.state);
  }

  // dealNumber is set when the player asked for a specific deal (Help → Deal form); otherwise a random deal.
  function confirmNewDeal(dealNumber, extra = {}) {
    interruptMotion();
    if (!acceptLive()) return;
    dismissWinEffects(session);
    if (extra.daily || (isDailyBoard(session.state) && !extra.pick)) {
      if (extra.pick) startPick();
      else if (extra.daily) startDaily();
      else startDeal(dealNumber ?? randomDeal());
      return;
    }
    const ask = extra.pick ? canResume(session.state) : gameInProgress();
    if (!ask) {
      if (extra.pick) startPick();
      else if (extra.daily) startDaily();
      else startDeal(dealNumber ?? randomDeal());
      return;
    }
    session.modal = "confirm";
    const dailyAttr = extra.daily ? ` data-daily="1"` : "";
    const pickAttr = extra.pick ? ` data-pick="1"` : "";
    root.overlay.hidden = false;
    root.overlay.innerHTML = `<div class="modal" data-testid="confirm-modal">
      <h2>Start a new deal?</h2>
      <p>The current deal will be abandoned.</p>
      <div class="modal-actions">
        <button type="button" class="btn" data-act="close" data-testid="confirm-cancel">Keep playing</button>
        <button type="button" class="btn primary" data-act="new" data-testid="confirm-ok"${dailyAttr}${pickAttr}${dealNumber && !extra.daily && !extra.pick ? ` data-deal="${dealNumber}"` : ""}>New deal</button>
      </div>
    </div>`;
    syncPlayClock();
  }

  function interruptMotion() {
    slides.interrupt();
    session.animating = false;
    if (session.autoTimer) window.clearTimeout(session.autoTimer);
    session.autoTimer = 0;
    clearCombo();
  }

  function stopAuto() {
    interruptMotion();
  }

  function creditDaily() {
    creditDailyWin(session.stats, session.state, !!(session.state?.won || (session.state && isWon(session.state))));
  }

  function dailyDoneHTML() {
    const key = todayKey();
    if (session.state?.daily !== key) return "";
    if (session.stats.dailyLast !== key) {
      creditDaily();
      persist(true);
    }
    if (session.stats.dailyLast !== key) return "";
    return `<p class="daily-done" data-testid="daily-done">${dailyDoneText(session.stats.dailyStreak)}</p>${shareCardHTML({
      game: "freecell",
      dateLabel: formatDailyLabel(key).replace("Daily · ", ""),
      time: formatTime(elapsedMs(session.state, session.state.wonAt || Date.now())),
      moves: session.state.moves,
      streak: session.stats.dailyStreak,
      seed: session.state.dealNumber,
      drawCount: undefined,
    })}`;
  }

  function pickResultHTML() {
    const state = session.state;
    if (!state?.pick) return "";
    const entry = pickForDate(state.pick);
    if (!entry) return "";
    const view = formatPickResult(entry, {
      won: true,
      moves: state.moves || 0,
      elapsedMs: elapsedMs(state, state.wonAt || Date.now()),
      undoUsed: state.undoUsed === true,
      cardsLeft: 0,
    });
    if (view.met) markPickDone(state.pick);
    return view.html;
  }

  function markFoundationGlow(before, after) {
    session.glow = { foundations: completedFoundationIndexes(before, after) };
    if (session.glowTimer) window.clearTimeout(session.glowTimer);
    if (session.glow.foundations.length) {
      session.glowTimer = window.setTimeout(() => {
        session.glow = { foundations: [] };
        session.glowTimer = 0;
        if (alive) render();
      }, 1800);
    }
  }

  function startDeal(dealNumber, extra = {}) {
    clearCombo();
    if (!acceptLive()) return;
    const startingDaily = !!(extra.daily || extra.dailyKey) && !extra.pick;
    if (abandonsStreak(session.state, { toDaily: startingDaily })) session.stats.streak = 0;
    session.slots = placeBoard(session.slots, session.state, session.history, Date.now(), {
      cardBack: session.cardBack,
    });
    session.cardBack = nextCardBack(session.cardBack, "deal");
    applyCardBack(session.cardBack);
    stopAuto();
    hideOverlay();
    const todayNow = todayKey();
    const entry = extra.pick ? pickForDate(todayNow) : null;
    const pickEntryNow = entry?.game === "freecell" ? entry : null;
    const dailyKey = extra.pick || extra.daily ? todayNow : extra.dailyKey || null;
    const pickKey = extra.pick ? todayNow : extra.pickKey || null;
    const number = pickEntryNow ? pickEntryNow.seed : extra.daily ? dailyFreeCellDeal(dailyKey) : dealNumber;
    session.history = [];
    session.clockPlayed = false;
    session.selected = null;
    session.hintMove = null;
    session.landedId = null;
    session.winShown = false;
    session.countedWin = false;
    session.countedPlay = false;
    session.state = stampNewDeal(deal(number));
    if (dailyKey) session.state.daily = dailyKey;
    if (pickKey) session.state.pick = pickKey;
    persist(true);
    render();
    setStatus(`Deal #${session.state.dealNumber}.`);
  }

  function startDaily() {
    startDeal(undefined, { daily: true });
  }

  function startPick() {
    startDeal(undefined, { pick: true });
  }

  function statusForSuccess(result, from, to) {
    const count = from?.count ?? 1;
    const auto = result.autoMoved ?? 0;
    let msg;
    if (to?.zone === "freecell") msg = "Moved to a free cell.";
    else if (to?.zone === "foundation") msg = "Moved to the foundation.";
    else if (count > 1) msg = `Moved ${count} cards.`;
    else if (to?.zone === "cascade" && Number.isInteger(to.index)) msg = `Moved to column ${to.index + 1}.`;
    else msg = "Moved the card.";
    if (auto === 1) msg += " Auto-played a card.";
    else if (auto > 1) msg += ` Auto-played ${auto} cards.`;
    return msg;
  }

  function recordWin() {
    if (session.winShown) return;
    if (!session.countedWin) {
      if (!session.countedPlay) {
        session.stats.played = (Number(session.stats.played) || 0) + 1;
        session.countedPlay = true;
      }
      session.stats.won += 1;
      const bumped = bumpWinStreak(session.stats);
      session.stats.streak = bumped.streak;
      session.stats.bestStreak = bumped.bestStreak;
      const judged = notePersonalBest(session.stats, {
        timeMs: elapsedMs(session.state, session.state.wonAt || Date.now()),
        moves: session.state.moves,
      });
      session.stats.bestTimeMs = judged.stats.bestTimeMs;
      session.stats.fewestMoves = judged.stats.fewestMoves;
      session.bestNote = judged.note;
      session.countedWin = true;
      creditDaily();
    }
    persist(true);
    sounds.win(session.muted);
    showWin();
    setStatus("All cards are home.");
  }

  async function pumpAuto(token) {
    let moved = 0;
    let intact = true;
    while (slides.chainIs(token) && alive && !session.state.won && !isWon(session.state)) {
      if (!acceptLive()) {
        intact = false;
        break;
      }
      const finishMode = isTriviallySolvable(session.state);
      const before = session.state;
      const result = foundationStep(before, { safeOnly: !finishMode });
      if (!result.ok) break;
      moved += 1;
      session.landedId = foundationLandedId(before, result.state);
      markFoundationGlow(before, result.state);
      session.state = result.state;
      session.selected = null;
      session.hintMove = null;
      if (!persist(true)) {
        intact = false;
        break;
      }
      slides.setFast(true);
      render();
      if (session.state.won || isWon(session.state)) {
        recordWin();
        break;
      }
      if (isTriviallySolvable(session.state)) setStatus("Finishing…");
      if (!slides.chainIs(token)) break;
      await slides.whenDone();
    }
    if (intact && alive && slides.chainIs(token)) {
      offerCombo(moved, !!(session.state?.won || (session.state && isWon(session.state))));
    }
  }

  function queueAuto() {
    if (!alive || session.animating) return;
    if (session.state.won || isWon(session.state)) return;
    const finishMode = isTriviallySolvable(session.state);
    const probe = foundationStep(session.state, { safeOnly: !finishMode });
    if (!probe.ok) return;
    const token = slides.beginChain();
    session.animating = true;
    if (finishMode) setStatus("Finishing…");
    void (async () => {
      try {
        await slides.whenDone();
        if (!slides.chainIs(token) || !alive) return;
        await pumpAuto(token);
      } finally {
        if (slides.chainIs(token)) session.animating = false;
      }
    })();
  }

  function commit(result, from, to) {
    if (!acceptLive()) return false;
    if (session.animating) return false;
    if (!result.ok) {
      sounds.illegal(session.muted);
      setStatus("That card cannot move there.");
      nudgeBoard(from);
      return false;
    }
    if (!session.countedPlay) {
      session.stats.played += 1;
      session.countedPlay = true;
    }
    const before = session.state;
    session.history.push(cloneState(before));
    if (session.history.length > HISTORY_CAP) session.history.shift();
    session.landedId = foundationLandedId(before, result.state);
    markFoundationGlow(before, result.state);
    session.state = result.state;
    session.selected = null;
    session.hintMove = null;
    if (!persist(true)) return false;
    render();
    sounds.place(session.muted);
    if (session.state.won || isWon(session.state)) {
      recordWin();
      return true;
    }
    setStatus(statusForSuccess(result, from, to));
    queueAuto();
    return true;
  }

  function tryMove(from, to) {
    if (!acceptLive()) return false;
    if (session.animating) return false;
    const src = { ...from, count: from.count ?? 1 };
    return commit(moveCards(session.state, src, to), src, to);
  }

  function doDouble(from) {
    if (!acceptLive()) return;
    if (session.animating) return;
    if ((from.count ?? 1) !== 1 || from.zone === "foundation") {
      if ((from.count ?? 1) !== 1 && from.zone !== "foundation") {
        sounds.illegal(session.muted);
        setStatus("That card cannot move there.");
        nudgeBoard(from);
      }
      return;
    }
    const single = { zone: from.zone, index: from.index, count: 1 };
    const toFoundation = moveCards(session.state, single, { zone: "foundation" });
    if (toFoundation.ok) {
      commit(toFoundation, single, { zone: "foundation" });
      return;
    }
    if (from.zone === "freecell") {
      sounds.illegal(session.muted);
      setStatus("That card cannot move to a foundation.");
      nudgeBoard(single);
      return;
    }
    const index = session.state.freecells.findIndex((card) => card == null);
    if (index < 0) {
      sounds.illegal(session.muted);
      setStatus("No free cell is open.");
      nudgeBoard(single);
      return;
    }
    const toCell = moveCards(session.state, single, { zone: "freecell", index });
    if (!commit(toCell, single, { zone: "freecell", index })) setStatus("That card cannot move there.");
  }

  function doFinish() {
    if (!acceptLive()) return;
    if (!alive || !root.overlay.hidden) return;
    if (session.state.won || isWon(session.state)) return;
    if (!isTriviallySolvable(session.state)) return;
    if (session.animating) {
      interruptMotion();
      return;
    }
    const snapshot = cloneState(session.state);
    session.history.push(snapshot);
    if (session.history.length > HISTORY_CAP) session.history.shift();
    session.selected = null;
    session.hintMove = null;
    if (root.undo) root.undo.disabled = false;
    syncThumbDisabled();
    const token = slides.beginChain();
    session.animating = true;
    setStatus("Finishing…");
    void (async () => {
      try {
        await pumpAuto(token);
      } finally {
        if (slides.chainIs(token)) session.animating = false;
      }
    })();
    if (!session.animating && session.history[session.history.length - 1] === snapshot) {
      session.history.pop();
    }
  }

  function undoClosed() {
    const state = session.state;
    return undoAfterEndBlocked({ won: !!(state?.won || (state && isWon(state))) });
  }

  function doUndo() {
    interruptMotion();
    if (!acceptLive()) return;
    session.landedId = null;
    if (!session.history.length || undoClosed()) return;
    const wasWin = session.countedWin && session.state.won;
    session.state = continueClock(session.state, session.history.pop());
    session.state.undoUsed = true;
    session.selected = null;
    session.hintMove = null;
    session.winShown = false;
    if (wasWin && !session.state.won) {
      session.stats.won = Math.max(0, session.stats.won - 1);
      session.stats.streak = Math.max(0, coerceStreak(session.stats.streak) - 1);
      session.countedWin = false;
    }
    hideOverlay();
    persist(true);
    render();
    sounds.undo(session.muted);
    setStatus("Undid the last move.");
  }

  function cardsFor(from) {
    if (from.zone === "freecell") {
      const card = session.state.freecells[from.index];
      return card ? [card] : [];
    }
    const pile = session.state.cascades[from.index] ?? [];
    return pile.slice(pile.length - (from.count ?? 1));
  }

  function highlightDrops(from, on) {
    document.querySelectorAll(".slot.drop-ok").forEach((el) => el.classList.remove("drop-ok"));
    if (!on || !from) return;
    for (const move of listLegalMoves(session.state)) {
      if (locKey(move.from) !== locKey(from)) continue;
      document.querySelector(`[data-drop="${move.to.zone}:${move.to.index}"]`)?.classList.add("drop-ok");
    }
  }

  function startDrag(from, x, y, originEl) {
    const cards = cardsFor(from);
    if (!cards.length) return;
    session.drag = { from, x, y, originEl };
    document.documentElement.classList.add("is-dragging");
    const ghost = document.createElement("div");
    ghost.className = "ghost";
    cards.forEach((card, i) => {
      ghost.appendChild(makeCard(card, from, cards.length - i, false));
    });
    root.dragLayer.appendChild(ghost);
    session.drag.ghost = ghost;
    originEl.classList.add("is-ghost-source");
    if (from.zone === "cascade") {
      originEl.parentElement?.querySelectorAll(".card").forEach((el) => {
        if (Number(el.dataset.count) <= from.count) el.classList.add("is-ghost-source");
      });
    }
    moveGhost(x, y);
    highlightDrops(from, true);
  }

  function moveGhost(x, y) {
    const ghost = session.drag?.ghost;
    if (!ghost) return;
    const cardW = ghost.querySelector(".card")?.offsetWidth || 36;
    ghost.style.transform = `translate(${x - cardW / 2}px, ${y - 18}px)`;
    paintDragTilt(ghost, session.drag, x, undefined, y);
  }

  function endDrag(x, y) {
    const drag = session.drag;
    const tilt = drag?.tilt || 0;
    const ids = drag?.from ? cardsFor(drag.from).map((card) => card.id) : [];
    const ghosts = slides.capture(root.dragLayer);
    session.drag = null;
    document.documentElement.classList.remove("is-dragging");
    root.dragLayer.innerHTML = "";
    document.querySelectorAll(".is-ghost-source").forEach((el) => el.classList.remove("is-ghost-source"));
    highlightDrops(null, false);
    if (!drag) return false;
    const to = parseDrop(document.elementFromPoint(x, y));
    if (to && canMove(drag.from, to)) {
      slides.prefer(ghosts);
      armCardSettle(ids, tilt);
    }
    if (to) {
      const ok = tryMove(drag.from, to);
      if (!ok) {
        cancelCardSettle();
        slides.clearPrefer();
      }
      return ok;
    }
    slides.clearPrefer();
    sounds.illegal(session.muted);
    setStatus("That card cannot move there.");
    nudgeBoard(drag.from);
    return false;
  }

  function onActivate(loc, cardEl, isDouble) {
    if (isDouble) {
      doDouble(loc);
      return;
    }
    const dest = { zone: loc.zone, index: loc.index };
    if (session.selected) {
      if (locKey(session.selected) === locKey(loc)) {
        session.selected = null;
        render();
        return;
      }
      if (canMove(session.selected, dest)) {
        tryMove(session.selected, dest);
        return;
      }
      if (cardEl?.classList.contains("playable")) {
        const from = { ...session.selected };
        session.selected = loc;
        render();
        sounds.illegal(session.muted);
        setStatus("That card cannot move there.");
        nudgeBoard(from);
        return;
      }
    }
    if (cardEl?.classList.contains("playable")) {
      session.selected = loc;
      render();
      setStatus("Choose a destination, or drag the card.");
      return;
    }
    if (session.selected) tryMove(session.selected, dest);
  }

  function canMove(from, to) {
    return listLegalMoves(session.state).some(
      (move) =>
        locKey(move.from) === locKey(from) &&
        move.to.zone === to.zone &&
        move.to.index === to.index,
    );
  }

  function onPointerDown(event) {
    const moving = slides.pickAt(event.clientX, event.clientY);
    if (session.animating) interruptMotion();
    else if (moving) slides.finishNow();
    if (event.button != null && event.button !== 0) return;
    if (!root.overlay.hidden) return;
    resumeAudio();
    const cardEl = moving || event.target.closest(".card");
    const slot = (moving || event.target).closest("[data-drop]");
    if (!cardEl && !slot) {
      if (session.selected) {
        session.selected = null;
        render();
      }
      return;
    }
    if (!cardEl || cardEl.dataset.zone === "foundation") {
      const dest = parseDrop(slot);
      if (session.selected && dest) tryMove(session.selected, dest);
      return;
    }
    const loc = parseLoc(cardEl);
    if (!loc) return;
    event.preventDefault();
    cardEl.setPointerCapture?.(event.pointerId);
    session.drag = {
      from: loc,
      x: event.clientX,
      y: event.clientY,
      originEl: cardEl,
      pending: true,
    };
  }

  function onPointerMove(event) {
    const drag = session.drag;
    if (!drag?.pending && !drag?.ghost) return;
    if (!drag || drag.clickOnly) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (drag.pending && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (drag.pending) {
      drag.pending = false;
      startDrag(drag.from, event.clientX, event.clientY, drag.originEl);
    } else {
      moveGhost(event.clientX, event.clientY);
    }
  }

  function onPointerUp(event) {
    const drag = session.drag;
    if (!drag) return;
    if (drag.ghost) {
      endDrag(event.clientX, event.clientY);
      session.lastClick = { key: "", at: 0 };
      return;
    }
    session.drag = null;
    const key = locKey(drag.from);
    const now = performance.now();
    const isDouble = key && key === session.lastClick.key && now - session.lastClick.at < DOUBLE_MS;
    session.lastClick = { key, at: now };
    onActivate(drag.from, drag.originEl, isDouble);
  }

  listen(root.table, "pointerdown", onPointerDown);
  listen(window, "pointermove", onPointerMove);
  listen(window, "pointerup", onPointerUp);
  listen(window, "pointercancel", () => {
    document.documentElement.classList.remove("is-dragging");
    if (session.drag?.ghost) endDrag(-1, -1);
    session.drag = null;
  });
  listenLayout(listen, fit);
  function doHint() {
    interruptMotion();
    if (!acceptLive()) return null;
    const move = findHint(session.state);
    session.hintMove = move;
    render();
    if (!move) setStatus("No moves — try Undo or a new deal.");
    else setStatus("A legal move is highlighted.");
    return move;
  }

  listen(root.undo, "click", doUndo);
  listen(root.finish, "click", doFinish);
  const onNew = () => confirmNewDeal();
  listen(document.getElementById("btn-new"), "click", onNew);
  listen(document.getElementById("btn-hint"), "click", doHint);
  bindThumb(listen, { undo: doUndo, hint: doHint, newGame: onNew });
  listen(document.getElementById("btn-help"), "click", showHelp);
  listen(root.mute, "click", () => {
    session.muted = !session.muted;
    savePrefs({ sound: !session.muted });
    updateMute();
  });
  listen(root.overlay, "click", (event) => {
    if (event.target.closest(".tip-panel")) return;
    if (event.target === root.overlay) {
      if (session.modal === "confirm" || session.modal === "help") hideOverlay();
      return;
    }
    const btn = event.target.closest("[data-act]");
    if (!btn) return;
    if (btn.dataset.act === "tip") {
      toggleTipPanel(btn.closest(".modal"));
      return;
    }
    if (btn.dataset.act === "close") hideOverlay();
    else if (btn.dataset.act === "new") {
      if (btn.dataset.pick === "1") startPick();
      else if (btn.dataset.daily === "1") startDaily();
      else startDeal(Number(btn.dataset.deal) || randomDeal());
    }
  });
  listen(root.overlay, "submit", (event) => {
    if (!event.target.closest("[data-deal-form]")) return;
    event.preventDefault();
    const input = root.overlay.querySelector("[data-testid='deal-input']");
    const raw = String(input?.value ?? "").trim();
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < 1 || n > 32000) {
      setStatus("Enter a deal from 1 to 32000.");
      return;
    }
    confirmNewDeal(n);
  });
  listen(window, "keydown", (event) => {
    if (event.target.matches("input, textarea")) {
      if (event.key === "Escape") hideOverlay();
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "escape") {
      if (!root.overlay.hidden) hideOverlay();
      else if (session.selected) {
        session.selected = null;
        render();
      }
      return;
    }
    if (!root.overlay.hidden) return;
    if (key === "u" || (key === "z" && (event.ctrlKey || event.metaKey))) {
      event.preventDefault();
      doUndo();
    } else if (key === "n") confirmNewDeal();
    else if (key === "h") doHint();
    else if (key === "?" || (event.shiftKey && key === "/")) showHelp();
  });

  const timer = window.setInterval(refreshMeters, 250);
  const clockObserver = new MutationObserver(() => syncPlayClock());
  if (root.overlay) {
    clockObserver.observe(root.overlay, { attributes: true, attributeFilter: ["hidden"] });
  }
  listen(document, "visibilitychange", () => {
    syncPlayClock();
    refreshMeters();
    if (document.visibilityState === "visible" && sync.isStale()) {
      adoptRemote();
      return;
    }
    if (session.state) persist();
  });
  // Save the frozen elapsed time when the page goes away (reload, close, app switch).
  // A newer save from another instance is adopted instead of overwritten.
  listen(window, "pagehide", () => {
    if (session.state || sync.isStale()) persist();
  });
  listen(window, "pageshow", (event) => {
    if (!event.persisted) return;
    syncPlayClock();
    refreshMeters();
    if (sync.isStale()) adoptRemote();
  });
  listen(window, "storage", (event) => {
    if (event.key !== FREECELL_KEY) return;
    if (sync.isStale()) adoptRemote();
  });
  render();
  refreshMeters();
  setStatus(badDeal ? "Link deal not found, dealt a random one." : "Move a card into a free cell, cascade, or foundation.");
  persist();
  if (bootPickConfirm) confirmNewDeal(undefined, { pick: true });
  else if (session.state && (session.state.won || isWon(session.state))) showWin();

  return {
    getState: () => session.state,
    setState(next) {
      stopAuto();
      session.landedId = null;
      session.state = next;
      session.selected = null;
      session.hintMove = null;
      session.winShown = false;
      session.clockPlayed = (next?.moves > 0) || session.history.length > 0;
      persist(true);
      render();
      refreshMeters();
      if (session.state?.won) showWin();
      else hideOverlay();
    },
    newGame: (dealNumber) => startDeal(Number.isInteger(dealNumber) ? dealNumber : randomDeal()),
    hint: doHint,
    undo: doUndo,
    move(from, to) {
      if (!acceptLive()) return { ok: false, reason: "stale", state: session.state };
      if (session.animating) interruptMotion();
      const result = moveCards(session.state, from, to);
      if (!result.ok) {
        sounds.illegal(session.muted);
        setStatus("That card cannot move there.");
        nudgeBoard(from);
        return result;
      }
      commit(result, from, to);
      return { ok: true, state: session.state };
    },
    isAnimating: () => session.animating === true || slides.running(),
    historyLength: () => session.history.length,
    listMoves: () => listLegalMoves(session.state),
    unmount() {
      if (sync.isStale()) adoptRemote();
      else if (session.state) {
        persist();
        if (!holdWrite) historyTracker.leave(session.state);
      }
      alive = false;
      stopAuto();
      document.documentElement.classList.remove("is-dragging");
      ac.abort();
      window.clearInterval(timer);
      clockObserver.disconnect();
      session.drag = null;
      clearLayoutVars();
      if (root.dragLayer) root.dragLayer.innerHTML = "";
      if (root.table) root.table.innerHTML = "";
      if (toolbar) toolbar.innerHTML = "";
      hideOverlay();
    },
  };
}
