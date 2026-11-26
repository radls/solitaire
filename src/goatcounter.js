/**
 * Cookieless GoatCounter for the live GitHub Pages game.
 * Dev, file, and automated loads never request the script.
 * count.js sends the only pageview; this module never calls count().
 */

export const GOATCOUNTER_SCRIPT_URL = "https://gc.zgo.at/count.js";
export const GOATCOUNTER_COUNT_ENDPOINT = "https://radls.goatcounter.com/count";
export const GOATCOUNTER_PATH = "/solitaire";

const SETTINGS_JSON = JSON.stringify({ path: GOATCOUNTER_PATH });

function isUncountedHost(hostname) {
  const host = String(hostname ?? "").trim().toLowerCase();
  if (host === "" || host === "localhost" || host === "localhost.") return true;
  if (host.endsWith(".localhost") || host.endsWith(".localhost.")) return true;
  if (host === "0.0.0.0") return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true;
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (bare === "::1" || bare === "0:0:0:0:0:0:0:1") return true;
  if (/^::ffff:127(?:\.\d{1,3}){3}$/.test(bare)) return true;
  return false;
}

/** False for file, loopback, empty host, and browser automation. */
export function shouldCountVisit({ hostname, protocol, webdriver } = {}) {
  if (String(protocol ?? "").toLowerCase() === "file:") return false;
  if (webdriver) return false;
  if (isUncountedHost(hostname)) return false;
  return true;
}

/** Official count.js snippet attributes. https only, never protocol-relative. */
export function goatcounterScriptAttributes() {
  return {
    src: GOATCOUNTER_SCRIPT_URL,
    async: true,
    "data-goatcounter": GOATCOUNTER_COUNT_ENDPOINT,
    "data-goatcounter-settings": SETTINGS_JSON,
  };
}

function appendTarget(document) {
  if (document.head) return document.head;
  if (document.documentElement) return document.documentElement;
  if (document.body) return document.body;
  return null;
}

/**
 * Insert the GoatCounter script once. Never throws.
 * Returns true only when a script element was appended.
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

    const document = env.document;
    if (!document || typeof document.createElement !== "function") return false;
    if (typeof document.querySelector !== "function") return false;
    if (document.querySelector("script[data-goatcounter]")) return false;

    const parent = appendTarget(document);
    if (!parent || typeof parent.appendChild !== "function") return false;

    if (env.goatcounter == null) {
      env.goatcounter = { path: GOATCOUNTER_PATH };
    }

    const attrs = goatcounterScriptAttributes();
    const script = document.createElement("script");
    script.async = attrs.async;
    script.src = attrs.src;
    script.setAttribute("src", attrs.src);
    script.setAttribute("async", "");
    script.setAttribute("data-goatcounter", attrs["data-goatcounter"]);
    script.setAttribute("data-goatcounter-settings", attrs["data-goatcounter-settings"]);
    script.onerror = () => {};
    parent.appendChild(script);
    return true;
  } catch {
    return false;
  }
}
