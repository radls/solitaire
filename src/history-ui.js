/**
 * Game history screen. Reads and clears only the history key.
 * Rows are built with DOM APIs so stored text never goes through innerHTML.
 */
import { HISTORY_KEY, clearHistory, filterEntries, loadHistory, sortEntries, summarize } from "./history.js";
import { formatDuration, formatEntryDate, gameLabel, resultLabel, scoreLabel } from "./history-format.js";

const SORTS = [
  ["newest", "Newest"],
  ["best-time", "Best time"],
  ["worst-time", "Worst time"],
  ["fewest-moves", "Fewest moves"],
  ["most-moves", "Most moves"],
];

const GAMES = [
  ["all", "All games"],
  ["klondike", "Klondike"],
  ["freecell", "FreeCell"],
  ["golf", "Golf"],
  ["kings", "Kings"],
];

const EMPTY_ALL = "No games yet. Finished and abandoned deals appear here.";
const EMPTY_FILTER = "No games match these filters.";

function el(tag, attrs = {}) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  return node;
}

function option(value, label) {
  const node = el("option", { value, text: label });
  return node;
}

export function mountHistory({ container, onClose, storage } = {}) {
  const ac = new AbortController();
  const { signal } = ac;
  let confirmOpen = false;
  let alive = true;

  if (!container) {
    return { unmount() {} };
  }

  const root = el("div", {
    class: "history",
    "data-testid": "history",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "history-title",
  });
  const head = el("div", { class: "history-head" });
  const title = el("h2", { id: "history-title", class: "history-title", tabindex: "-1", text: "Game history" });
  const back = el("button", { type: "button", class: "btn history-back", "data-testid": "history-back", text: "Back" });
  head.append(title, back);

  const summary = el("dl", { class: "history-summary", "data-testid": "history-summary" });
  const gamesDd = el("dd", { "data-testid": "history-games", text: "0" });
  const winsDd = el("dd", { "data-testid": "history-wins", text: "0" });
  const bestDd = el("dd", { "data-testid": "history-best", text: "\u2014" });
  const leastDd = el("dd", { "data-testid": "history-least-moves", text: "\u2014" });
  for (const [label, dd] of [
    ["Games", gamesDd],
    ["Wins", winsDd],
    ["Best time", bestDd],
    ["Least moves", leastDd],
  ]) {
    const item = el("div");
    item.append(el("dt", { text: label }), dd);
    summary.append(item);
  }

  const controls = el("div", { class: "history-controls" });
  const sort = el("select", { id: "history-sort-select", "data-testid": "history-sort" });
  for (const [value, label] of SORTS) sort.append(option(value, label));
  const sortLabel = el("label", { class: "history-field", for: "history-sort-select" });
  sortLabel.append(el("span", { text: "Sort" }), sort);

  const game = el("select", { id: "history-game-select", "data-testid": "history-filter-game" });
  for (const [value, label] of GAMES) game.append(option(value, label));
  const gameLabelEl = el("label", { class: "history-field", for: "history-game-select" });
  gameLabelEl.append(el("span", { text: "Game" }), game);

  const wins = el("input", { type: "checkbox", id: "history-wins-only", "data-testid": "history-wins-only" });
  const winsLabel = el("label", { class: "history-check", for: "history-wins-only" });
  winsLabel.append(wins, el("span", { text: "Wins only" }));

  const clearBtn = el("button", {
    type: "button",
    class: "btn history-clear",
    "data-testid": "history-clear",
    text: "Clear history",
  });
  controls.append(sortLabel, gameLabelEl, winsLabel, clearBtn);

  const count = el("p", { class: "history-count", "data-testid": "history-count", "aria-live": "polite" });
  const scroller = el("div", {
    class: "history-scroll",
    tabindex: "0",
    role: "region",
    "aria-label": "Game history",
  });
  const empty = el("p", { class: "history-empty", "data-testid": "history-empty", hidden: "" });
  const table = el("table", { class: "history-table", "data-testid": "history-table" });
  const caption = el("caption", { class: "sr-only", text: "Finished and abandoned deals" });
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const label of ["Date", "Game", "Result", "Time", "Moves"]) {
    const th = el("th", { scope: "col", text: label });
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement("tbody");
  table.append(caption, thead, tbody);
  scroller.append(empty, table);

  root.append(head, summary, controls, count, scroller);
  container.replaceChildren(root);

  function closeConfirm() {
    const overlay = document.getElementById("overlay");
    if (!overlay?.querySelector("[data-testid='history-clear-confirm']")) {
      confirmOpen = false;
      return;
    }
    overlay.hidden = true;
    overlay.innerHTML = "";
    confirmOpen = false;
  }

  function focusables(modal) {
    return [...modal.querySelectorAll("button, [href], input, select, textarea, [tabindex]")].filter(
      (node) => !node.disabled && node.tabIndex !== -1,
    );
  }

  const inertHeld = [];
  function holdBackground() {
    const selectors = ["header.topbar", "footer.status", "#thumb-bar", "#install-hint", "#drag-layer"];
    for (const sel of selectors) {
      const node = document.querySelector(sel);
      if (!node || node.hasAttribute("inert")) continue;
      node.setAttribute("inert", "");
      inertHeld.push(node);
    }
  }
  function releaseBackground() {
    for (const node of inertHeld) node.removeAttribute("inert");
    inertHeld.length = 0;
  }

  function openConfirm() {
    const overlay = document.getElementById("overlay");
    if (!overlay || confirmOpen) return;
    overlay.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="history-clear-title" data-testid="history-clear-confirm">
      <h2 id="history-clear-title">Clear game history?</h2>
      <p>This only erases this list of finished and abandoned deals on this device. Stats and saved games are kept.</p>
      <div class="modal-actions">
        <button type="button" class="btn" data-testid="history-clear-cancel">Cancel</button>
        <button type="button" class="btn primary" data-testid="history-clear-ok">Clear history</button>
      </div>
    </div>`;
    overlay.hidden = false;
    confirmOpen = true;
    const cancel = overlay.querySelector("[data-testid='history-clear-cancel']");
    const ok = overlay.querySelector("[data-testid='history-clear-ok']");
    cancel?.addEventListener("click", () => {
      closeConfirm();
      clearBtn.focus();
    }, { signal });
    ok?.addEventListener("click", () => {
      clearHistory(storage);
      closeConfirm();
      render();
      try {
        title.focus({ preventScroll: true });
      } catch {
        title.focus();
      }
    }, { signal });
    try {
      cancel?.focus({ preventScroll: true });
    } catch {
      cancel?.focus();
    }
  }

  function render() {
    const all = loadHistory(storage);
    const totals = summarize(all);
    const view = filterEntries(all, { game: game.value || "all", winsOnly: wins.checked });
    const stats = summarize(view);
    gamesDd.textContent = String(totals.games);
    winsDd.textContent = String(totals.wins);
    bestDd.textContent = formatDuration(stats.bestTimeMs);
    leastDd.textContent = stats.leastMoves == null ? "\u2014" : String(stats.leastMoves);
    clearBtn.disabled = all.length === 0;

    const shown = sortEntries(view, sort.value || "newest");
    count.textContent = `Showing ${shown.length} of ${all.length} games`;

    tbody.replaceChildren();
    if (!shown.length) {
      table.hidden = true;
      empty.hidden = false;
      empty.textContent = all.length === 0 ? EMPTY_ALL : EMPTY_FILTER;
      return;
    }
    empty.hidden = true;
    table.hidden = false;
    for (const entry of shown) tbody.append(rowFor(entry));
  }

  function rowFor(entry) {
    const tr = document.createElement("tr");
    tr.dataset.testid = "history-row";
    tr.dataset.id = entry.id;
    tr.dataset.game = entry.game;
    tr.dataset.result = entry.end;

    const dateTd = document.createElement("td");
    dateTd.className = "history-date";
    const time = document.createElement("time");
    time.dateTime = entry.at;
    time.textContent = formatEntryDate(entry.at);
    dateTd.append(time);

    const gameTd = document.createElement("td");
    gameTd.className = "history-game";
    const name = document.createElement("span");
    name.className = "history-game-name";
    name.textContent = gameLabel(entry);
    gameTd.append(name);
    if (entry.daily) {
      const badge = document.createElement("span");
      badge.className = "history-daily";
      badge.textContent = "Daily";
      gameTd.append(badge);
    }
    const score = scoreLabel(entry);
    if (score) {
      const scoreEl = document.createElement("span");
      scoreEl.className = "history-score";
      scoreEl.textContent = score;
      gameTd.append(scoreEl);
    }

    const resultTd = document.createElement("td");
    resultTd.className = "history-result";
    resultTd.dataset.result = entry.end;
    resultTd.textContent = resultLabel(entry);

    const timeTd = document.createElement("td");
    timeTd.className = "history-time";
    timeTd.textContent = formatDuration(entry.timeMs);

    const movesTd = document.createElement("td");
    movesTd.className = "history-moves";
    movesTd.textContent = String(entry.moves);

    tr.append(dateTd, gameTd, resultTd, timeTd, movesTd);
    return tr;
  }

  function trapTab(scope, event) {
    const items = focusables(scope);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const outside = !scope.contains(active);
    if (event.shiftKey && (active === first || outside || active === title)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || outside)) {
      event.preventDefault();
      first.focus();
    }
  }

  function onKey(event) {
    if (!alive) return;
    if (confirmOpen && event.key === "Tab") {
      const modal = document.querySelector("[data-testid='history-clear-confirm']");
      if (modal) trapTab(modal, event);
      return;
    }
    if (!confirmOpen && event.key === "Tab") {
      trapTab(root, event);
      return;
    }
    if (event.key !== "Escape") return;
    if (confirmOpen) {
      event.preventDefault();
      closeConfirm();
      clearBtn.focus();
      return;
    }
    event.preventDefault();
    onClose?.();
  }

  back.addEventListener("click", () => onClose?.(), { signal });
  sort.addEventListener("change", render, { signal });
  game.addEventListener("change", render, { signal });
  wins.addEventListener("change", render, { signal });
  clearBtn.addEventListener("click", () => {
    if (clearBtn.disabled || confirmOpen) return;
    openConfirm();
  }, { signal });
  document.addEventListener("keydown", onKey, { signal });
  window.addEventListener("storage", (event) => {
    if (!alive) return;
    if (event.key !== HISTORY_KEY && event.key !== null) return;
    render();
  }, { signal });

  holdBackground();
  render();
  try {
    title.focus({ preventScroll: true });
  } catch {
    title.focus();
  }

  return {
    unmount() {
      alive = false;
      ac.abort();
      releaseBackground();
      closeConfirm();
      if (container.contains(root)) container.replaceChildren();
    },
  };
}
