export function scheduleGlowClear(session, paint, delay = 1800) {
  if (session.glowTimer) clearTimeout(session.glowTimer);
  session.glowTimer = setTimeout(() => {
    session.glowTimer = 0;
    if (session.alive === false) return;
    paint();
  }, delay);
}

export function stopBoardPaint(session) {
  session.alive = false;
  if (session.glowTimer) clearTimeout(session.glowTimer);
  session.glowTimer = 0;
}
