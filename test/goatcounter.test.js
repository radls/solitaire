import { describe, expect, it } from "vitest";
import {
  GOATCOUNTER_COUNT_ENDPOINT,
  GOATCOUNTER_PATH,
  goatcounterCacheBuster,
  goatcounterFetchOptions,
  goatcounterPixelUrl,
  installGoatCounter,
  shouldCountVisit,
} from "../src/goatcounter.js";

const PRODUCTION = { hostname: "radls.github.io", protocol: "https:", webdriver: false };
const SENT = Symbol.for("solitaire.goatcounter.sent");

function productionEnv(overrides = {}) {
  const calls = [];
  const env = {
    location: {
      hostname: overrides.hostname ?? PRODUCTION.hostname,
      protocol: overrides.protocol ?? PRODUCTION.protocol,
      search: overrides.search ?? "?game=klondike&seed=42&draw=1",
      href: overrides.href ?? "https://radls.github.io/solitaire/?game=klondike&seed=42&draw=1",
    },
    navigator: { webdriver: overrides.webdriver ?? false },
    document: overrides.document === undefined ? { referrer: "https://news.example/daily-solitaire", title: "Solitaire" } : overrides.document,
    fetch: overrides.fetch === undefined
      ? (url, options) => {
          calls.push({ url, options });
          return Promise.resolve({ ok: true });
        }
      : overrides.fetch,
    Image: overrides.Image,
  };
  if (overrides.fetch === null) delete env.fetch;
  env.calls = calls;
  return env;
}

function pixelParams(url) {
  const parsed = new URL(url);
  return {
    origin: parsed.origin,
    pathname: parsed.pathname,
    keys: [...parsed.searchParams.keys()].sort(),
    p: parsed.searchParams.get("p"),
    q: parsed.searchParams.get("q"),
    r: parsed.searchParams.get("r"),
    t: parsed.searchParams.get("t"),
    s: parsed.searchParams.get("s"),
    e: parsed.searchParams.get("e"),
    b: parsed.searchParams.get("b"),
    rnd: parsed.searchParams.get("rnd"),
  };
}

describe("shouldCountVisit", () => {
  it("counts the live site and any other production host over https", () => {
    expect(shouldCountVisit(PRODUCTION)).toBe(true);
    expect(shouldCountVisit({
      hostname: "example.com",
      protocol: "https:",
      webdriver: false,
    })).toBe(true);
  });

  it("skips loopback, empty host, file URLs, and webdriver", () => {
    const skipped = [
      { hostname: "localhost", protocol: "https:", webdriver: false },
      { hostname: "127.0.0.1", protocol: "http:", webdriver: false },
      { hostname: "::1", protocol: "http:", webdriver: false },
      { hostname: "[::1]", protocol: "http:", webdriver: false },
      { hostname: "", protocol: "https:", webdriver: false },
      { hostname: "radls.github.io", protocol: "file:", webdriver: false },
      { hostname: "radls.github.io", protocol: "https:", webdriver: true },
    ];
    for (const visit of skipped) {
      expect(shouldCountVisit(visit)).toBe(false);
    }
  });

  it("skips other cheap loopback forms", () => {
    expect(shouldCountVisit({ hostname: "127.0.0.2", protocol: "http:", webdriver: false })).toBe(false);
    expect(shouldCountVisit({ hostname: "0.0.0.0", protocol: "http:", webdriver: false })).toBe(false);
    expect(shouldCountVisit({ hostname: "app.localhost", protocol: "http:", webdriver: false })).toBe(false);
    expect(shouldCountVisit({ hostname: "0:0:0:0:0:0:0:1", protocol: "http:", webdriver: false })).toBe(false);
  });

  it("skips private LAN hosts and *.local", () => {
    const privateHosts = [
      "10.0.0.1",
      "10.255.255.254",
      "192.168.0.1",
      "192.168.1.20",
      "172.16.0.1",
      "172.31.255.255",
      "printer.local",
      "nas.local.",
    ];
    for (const hostname of privateHosts) {
      expect(shouldCountVisit({ hostname, protocol: "http:", webdriver: false }), hostname).toBe(false);
    }
    expect(shouldCountVisit({ hostname: "172.15.0.1", protocol: "http:", webdriver: false })).toBe(true);
    expect(shouldCountVisit({ hostname: "172.32.0.1", protocol: "http:", webdriver: false })).toBe(true);
    expect(shouldCountVisit({ hostname: "11.0.0.1", protocol: "http:", webdriver: false })).toBe(true);
  });
});

describe("goatcounterPixelUrl", () => {
  it("sends only p=/solitaire, plus optional rnd, and never q, r, or t", () => {
    expect(GOATCOUNTER_COUNT_ENDPOINT).toBe("https://radls.goatcounter.com/count");
    expect(GOATCOUNTER_PATH).toBe("/solitaire");

    const plain = goatcounterPixelUrl();
    expect(plain).toBe("https://radls.goatcounter.com/count?p=%2Fsolitaire");
    const plainParams = pixelParams(plain);
    expect(plainParams.keys).toEqual(["p"]);
    expect(plainParams.p).toBe("/solitaire");
    expect(plainParams.q).toBeNull();
    expect(plainParams.r).toBeNull();
    expect(plainParams.t).toBeNull();
    expect(plainParams.s).toBeNull();

    const withRnd = goatcounterPixelUrl({ rnd: "abc12" });
    expect(withRnd).toBe("https://radls.goatcounter.com/count?p=%2Fsolitaire&rnd=abc12");
    expect(pixelParams(withRnd).keys).toEqual(["p", "rnd"]);
    expect(withRnd).not.toContain("gc.zgo.at");
    expect(withRnd).not.toContain("radls-solitaire.goatcounter.com");
  });

  it("makes a short cache-buster string", () => {
    const rnd = goatcounterCacheBuster();
    expect(rnd).toMatch(/^[0-9a-z]+$/);
    expect(rnd.length).toBeGreaterThanOrEqual(4);
    expect(rnd.length).toBeLessThanOrEqual(12);
  });
});

describe("installGoatCounter", () => {
  it("sends exactly one path-only pixel on a production page, even with a query and referrer", () => {
    const env = productionEnv();
    expect(installGoatCounter(env)).toBe(true);
    expect(installGoatCounter(env)).toBe(false);
    expect(env.calls).toHaveLength(1);

    const { url, options } = env.calls[0];
    const params = pixelParams(url);
    expect(params.origin + params.pathname).toBe("https://radls.goatcounter.com/count");
    expect(params.p).toBe("/solitaire");
    expect(params.keys).toEqual(["p", "rnd"]);
    expect(params.q).toBeNull();
    expect(params.r).toBeNull();
    expect(params.t).toBeNull();
    expect(params.s).toBeNull();
    expect(params.e).toBeNull();
    expect(params.b).toBeNull();
    expect(url).not.toContain("game=klondike");
    expect(url).not.toContain("seed=42");
    expect(url).not.toContain("news.example");
    expect(url).not.toContain("gc.zgo.at");

    expect(options).toEqual(goatcounterFetchOptions());
    expect(options.mode).toBe("no-cors");
    expect(options.credentials).toBe("omit");
    expect(options.keepalive).toBe(true);
    expect(options.referrerPolicy).toBe("no-referrer");
    expect(options.method).toBe("GET");
  });

  it("falls back to Image with no-referrer when fetch is missing", () => {
    const images = [];
    function ImageMock() {
      this.referrerPolicy = "";
      this.onerror = null;
      this.src = "";
      images.push(this);
    }
    const env = productionEnv({ fetch: null, Image: ImageMock });
    expect(installGoatCounter(env)).toBe(true);
    expect(images).toHaveLength(1);
    expect(images[0].referrerPolicy).toBe("no-referrer");
    expect(pixelParams(images[0].src).p).toBe("/solitaire");
    expect(pixelParams(images[0].src).keys).toEqual(["p", "rnd"]);
    expect(installGoatCounter(env)).toBe(false);
    expect(images).toHaveLength(1);
  });

  it("sends nothing for localhost, 127.0.0.1, file, webdriver, or private LAN", () => {
    const cases = [
      { hostname: "localhost", protocol: "http:" },
      { hostname: "127.0.0.1", protocol: "http:" },
      { hostname: "10.0.0.5", protocol: "http:" },
      { hostname: "192.168.1.10", protocol: "http:" },
      { hostname: "172.16.1.2", protocol: "http:" },
      { hostname: "box.local", protocol: "http:" },
      { hostname: "radls.github.io", protocol: "file:" },
      { hostname: "radls.github.io", protocol: "https:", webdriver: true },
    ];
    for (const visit of cases) {
      const env = productionEnv(visit);
      expect(installGoatCounter(env), JSON.stringify(visit)).toBe(false);
      expect(env.calls, JSON.stringify(visit)).toHaveLength(0);
      expect(env[SENT]).toBeFalsy();
    }
  });

  it("does not throw when fetch and Image are missing or throw", () => {
    const location = { hostname: "radls.github.io", protocol: "https:" };
    const navigator = { webdriver: false };

    expect(() => installGoatCounter({ location, navigator })).not.toThrow();
    expect(installGoatCounter({ location, navigator })).toBe(false);

    const boom = productionEnv({
      fetch: () => { throw new Error("fetch failed"); },
    });
    expect(() => installGoatCounter(boom)).not.toThrow();
    expect(boom.calls).toHaveLength(0);
  });

  it("a rejected fetch still counts as one started request and does not throw", () => {
    const env = productionEnv();
    env.fetch = (url, options) => {
      env.calls.push({ url, options });
      return Promise.reject(new Error("offline"));
    };
    expect(() => expect(installGoatCounter(env)).toBe(true)).not.toThrow();
    expect(installGoatCounter(env)).toBe(false);
    expect(env.calls).toHaveLength(1);
    expect(pixelParams(env.calls[0].url).p).toBe("/solitaire");
  });
});
