/**
 * Path-only GoatCounter pixel for the live GitHub Pages game.
 * Dev, private, file, and automated loads never send a request.
 * One GET per fresh load: p=/solitaire and a cache-buster. No q, r, or t.
 */

export const GOATCOUNTER_COUNT_ENDPOINT = "https://radls.goatcounter.com/count";
export const GOATCOUNTER_PATH = "/solitaire";

const SENT = Symbol.for("solitaire.goatcounter.sent");

function isPrivateIpv4(host) {
  if (/^10(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (/^192\.168(?:\.\d{1,3}){2}$/.test(host)) return true;
  const m = host.match(/^172\.(\d{1,3})\.(?:\d{1,3})\.(?:\d{1,3})$/);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function isUncountedHost(hostname) {
  const host = String(hostname ?? "").trim().toLowerCase();
  if (host === "" || host === "localhost" || host === "localhost.") return true;
  if (host.endsWith(".localhost") || host.endsWith(".localhost.")) return true;
  if (host.endsWith(".local") || host.endsWith(".local.")) return true;
  if (host === "0.0.0.0") return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (isPrivateIpv4(host)) return true;
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (bare === "::1" || bare === "0:0:0:0:0:0:0:1") return true;
  if (/^::ffff:127(?:\.\d{1,3}){3}$/.test(bare)) return true;
  const mapped = bare.match(/^::ffff:(.+)$/);
  if (mapped && (mapped[1] === "0.0.0.0" || isPrivateIpv4(mapped[1]) || /^127(?:\.\d{1,3}){3}$/.test(mapped[1]))) {
    return true;
  }
  return false;
}

/** False for file, loopback, private/LAN, empty host, and browser automation. */
export function shouldCountVisit({ hostname, protocol, webdriver } = {}) {
  if (String(protocol ?? "").toLowerCase() === "file:") return false;
  if (webdriver) return false;
  if (isUncountedHost(hostname)) return false;
  return true;
}

/** Documented cache-buster; GoatCounter ignores the value. */
export function goatcounterCacheBuster() {
  return Math.random().toString(36).slice(2, 8);
}

/**
 * Official no-JS pixel URL. Query is only p=/solitaire and optional rnd.
 * Never adds q, r, or t.
 */
export function goatcounterPixelUrl({ rnd } = {}) {
  const url = new URL(GOATCOUNTER_COUNT_ENDPOINT);
  url.searchParams.set("p", GOATCOUNTER_PATH);
  if (rnd != null && String(rnd) !== "") url.searchParams.set("rnd", String(rnd));
  return url.toString();
}

export function goatcounterFetchOptions() {
  return {
    method: "GET",
    mode: "no-cors",
    credentials: "omit",
    keepalive: true,
    referrerPolicy: "no-referrer",
    cache: "no-store",
  };
}

function sendCountPixel(url, env) {
  const fetchFn = env.fetch;
  if (typeof fetchFn === "function") {
    Promise.resolve(fetchFn.call(env, url, goatcounterFetchOptions())).catch(() => {});
    return true;
  }
  const ImageCtor = env.Image;
  if (typeof ImageCtor === "function") {
    const img = new ImageCtor();
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {};
    img.src = url;
    return true;
  }
  return false;
}

/**
 * Send the path-only pixel once. Never throws.
 * Returns true only when a count request was started.
 */
export function installGoatCounter(env = globalThis) {
  try {
    const location = env.location || {};
    const navigator = env.navigator || {};
    if (!shouldCountVisit({
      hostname: location.hostname,
      protocol: location.protocol,
      webdriver: navigator.webdriver,
    })) {
      return false;
    }
    if (env[SENT]) return false;

    const url = goatcounterPixelUrl({ rnd: goatcounterCacheBuster() });
    env[SENT] = true;
    if (!sendCountPixel(url, env)) {
      env[SENT] = false;
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
