
export function readRev(record) {
  const value = record && typeof record === "object" ? record.rev : record;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function nextRev(now, knownRev, storedRev) {
  const stamp = typeof now === "number" && Number.isFinite(now) ? now : 0;
  const known = readRev({ rev: knownRev });
  const stored = readRev({ rev: storedRev });
  return Math.max(stamp, known + 1, stored + 1);
}

function readStored(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function createSaveSync({ storage = globalThis.localStorage, key, now = () => Date.now() } = {}) {
  let knownRev = 0;

  function storedRev() {
    return readRev(readStored(storage, key));
  }

  return {
    get knownRev() {
      return knownRev;
    },
    note(rev) {
      knownRev = readRev({ rev });
    },
    storedRev,
    isStale() {
      return storedRev() > knownRev;
    },
    claim() {
      const rev = nextRev(now(), knownRev, storedRev());
      knownRev = rev;
      return rev;
    },
  };
}
