
export function startClock(state, now = Date.now()) {
  if (!state || state.startedAt) return state;
  state.startedAt = now;
  return state;
}

export function pauseClock(state, now = Date.now()) {
  if (!state || !state.startedAt || state.pausedAt) return state;
  state.pausedAt = now;
  return state;
}

export function resumeClock(state, now = Date.now()) {
  if (!state || !state.pausedAt) return state;
  const delta = Math.max(0, now - state.pausedAt);
  state.startedAt += delta;
  if (state.wonAt) state.wonAt += delta;
  state.pausedAt = 0;
  return state;
}

export function syncClock(state, paused, now = Date.now()) {
  if (!state) return state;
  return paused ? pauseClock(state, now) : resumeClock(state, now);
}

export function elapsed(state, now = Date.now()) {
  if (!state?.startedAt) return 0;
  let end = now;
  if (state.pausedAt) end = state.pausedAt;
  if (state.wonAt && state.wonAt < end) end = state.wonAt;
  return Math.max(0, end - state.startedAt);
}

export function meterElapsed(state, historyLength = 0, now = Date.now()) {
  if (!state) return 0;
  if (state.moves === 0 && !(historyLength > 0) && !state.won && !state.over) {
    if (state.startedAt || state.pausedAt) {
      state.startedAt = 0;
      state.pausedAt = 0;
    }
    return 0;
  }
  return elapsed(state, now);
}

export function restoreClock(state, savedAt, now = Date.now()) {
  if (!state) return state;
// Legacy saves started the clock at deal time; no moves means the deal was never played.
  if (!state.startedAt || (state.moves === 0 && !state.won && !state.over)) {
    state.startedAt = 0;
    state.pausedAt = 0;
    return state;
  }
  const at = typeof savedAt === "number" ? savedAt : state.startedAt;
  const frozen = elapsed(state, at);
  const nextStart = now - frozen;
  const delta = nextStart - state.startedAt;
  state.startedAt = nextStart;
  if (state.wonAt) state.wonAt += delta;
  state.pausedAt = 0;
  return state;
}

export function transferClock(current, next) {
  if (!next) return next;
  next.startedAt = current?.startedAt || 0;
  next.pausedAt = current?.pausedAt || 0;
  return next;
}

export function undoAfterEndBlocked(flags = {}) {
  return !!(flags?.won || flags?.over || flags?.notedEnd);
}
