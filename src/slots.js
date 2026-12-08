
export function isDailyBoard(state) {
  return !!(state && state.daily && !state.pick);
}

export function takeSlots(record, { nested = false } = {}) {
  let casual = null;
  if (nested) {
    if (record?.saved?.state) casual = record.saved;
  } else if (record?.state) {
    casual = {
      state: record.state,
      history: Array.isArray(record.history) ? record.history : [],
      savedAt: typeof record.savedAt === "number" ? record.savedAt : null,
    };
    if (typeof record.cardBack === "string" && record.cardBack) casual.cardBack = record.cardBack;
  }
  let daily = record?.dailySaved?.state ? record.dailySaved : null;
  let active = record?.active === "daily" ? "daily" : "casual";
  if (!daily && casual && isDailyBoard(casual.state)) {
    daily = casual;
    casual = null;
    active = "daily";
  }
  return { casual, daily, active };
}

export function placeBoard(slots, state, history, savedAt, { dropCasual, cardBack } = {}) {
  const next = {
    casual: slots?.casual ?? null,
    daily: slots?.daily ?? null,
    active: slots?.active === "daily" ? "daily" : "casual",
  };
  if (!state) return next;
  const pack = {
    state,
    history: Array.isArray(history) ? history : [],
    savedAt: typeof savedAt === "number" ? savedAt : Date.now(),
  };
  if (typeof cardBack === "string" && cardBack) pack.cardBack = cardBack;
  if (isDailyBoard(state)) {
    next.daily = pack;
    next.active = "daily";
  } else if (typeof dropCasual === "function" && dropCasual(state)) {
    next.casual = null;
    next.active = "casual";
  } else {
    next.casual = pack;
    next.active = "casual";
  }
  return next;
}

export function flattenSlots(slots, { nested = false, stats, extra = {} } = {}) {
  const casual = slots?.casual ?? null;
  const daily = slots?.daily ?? null;
  const active = slots?.active === "daily" ? "daily" : "casual";
  if (nested) {
    return { ...extra, stats, saved: casual, dailySaved: daily, active };
  }
  return {
    ...extra,
    stats,
    state: casual?.state ?? null,
    history: casual?.history ?? [],
    savedAt: casual?.savedAt ?? null,
    cardBack: casual?.cardBack ?? null,
    dailySaved: daily,
    active,
  };
}

export function dailyAlongsidePlan(dailyState, key, isFinished) {
  if (dailyState && dailyState.daily === key && !isFinished(dailyState)) return "resume";
  if (dailyState && dailyState.daily === key && isFinished(dailyState)) return "done";
  return "deal";
}

export function abandonsStreak(state, { toDaily = false } = {}) {
  if (toDaily) return false;
  if (!state || isDailyBoard(state)) return false;
  if (state.won || state.over || state.stuck) return false;
  return state.moves > 0;
}
