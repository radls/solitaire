import { describe, expect, it } from "vitest";
import {
  GOATCOUNTER_COUNT_ENDPOINT,
  GOATCOUNTER_PATH,
  GOATCOUNTER_SCRIPT_URL,
  goatcounterScriptAttributes,
  installGoatCounter,
  shouldCountVisit,
} from "../src/goatcounter.js";

const PRODUCTION = { hostname: "radls.github.io", protocol: "https:", webdriver: false };

function mockDocument() {
  const nodes = [];
  const head = {
    appendChild(node) {
      nodes.push(node);
      return node;
    },
  };
  return {
    head,
    nodes,
    createElement() {
      const attrs = new Map();
      return {
        async: false,
        src: "",
        onerror: null,
        setAttribute(name, value) {
          attrs.set(name, String(value));
        },
        getAttribute(name) {
          return attrs.has(name) ? attrs.get(name) : null;
        },
      };
    },
    querySelector(selector) {
      if (selector !== "script[data-goatcounter]") return null;
      return nodes.find((node) => node.getAttribute("data-goatcounter")) || null;
    },
  };
}

function productionEnv(overrides = {}) {
  const document = overrides.document === undefined ? mockDocument() : overrides.document;
  return {
    location: {
      hostname: overrides.hostname ?? PRODUCTION.hostname,
      protocol: overrides.protocol ?? PRODUCTION.protocol,
    },
    navigator: { webdriver: overrides.webdriver ?? false },
    document,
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

  it("also skips other cheap loopback forms", () => {
    expect(shouldCountVisit({ hostname: "127.0.0.2", protocol: "http:", webdriver: false })).toBe(false);
    expect(shouldCountVisit({ hostname: "0.0.0.0", protocol: "http:", webdriver: false })).toBe(false);
    expect(shouldCountVisit({ hostname: "app.localhost", protocol: "http:", webdriver: false })).toBe(false);
    expect(shouldCountVisit({ hostname: "0:0:0:0:0:0:0:1", protocol: "http:", webdriver: false })).toBe(false);
  });
});

describe("goatcounterScriptAttributes", () => {
  it("uses the official https snippet and a fixed /solitaire path", () => {
    expect(GOATCOUNTER_SCRIPT_URL).toBe("https://gc.zgo.at/count.js");
    expect(GOATCOUNTER_COUNT_ENDPOINT).toBe("https://radls.goatcounter.com/count");
    expect(GOATCOUNTER_PATH).toBe("/solitaire");

    const attrs = goatcounterScriptAttributes();
    expect(attrs).toEqual({
      src: "https://gc.zgo.at/count.js",
      async: true,
      "data-goatcounter": "https://radls.goatcounter.com/count",
      "data-goatcounter-settings": '{"path":"/solitaire"}',
    });
    expect(attrs.src.startsWith("https://")).toBe(true);
    expect(attrs["data-goatcounter"].startsWith("https://")).toBe(true);
    expect(JSON.stringify(attrs)).not.toContain("radls-solitaire.goatcounter.com");
  });
});

describe("installGoatCounter", () => {
  it("appends one official script on a production page and ignores a second call", () => {
    const env = productionEnv();
    expect(installGoatCounter(env)).toBe(true);
    expect(installGoatCounter(env)).toBe(false);
    expect(env.document.nodes).toHaveLength(1);

    const script = env.document.nodes[0];
    expect(script.async).toBe(true);
    expect(script.src).toBe("https://gc.zgo.at/count.js");
    expect(script.getAttribute("src")).toBe("https://gc.zgo.at/count.js");
    expect(script.getAttribute("data-goatcounter")).toBe("https://radls.goatcounter.com/count");
    expect(script.getAttribute("data-goatcounter-settings")).toBe('{"path":"/solitaire"}');
    expect(env.goatcounter).toEqual({ path: "/solitaire" });
    expect(() => script.onerror()).not.toThrow();
  });

  it("does not replace a goatcounter settings object that is already present", () => {
    const env = productionEnv();
    env.goatcounter = { path: "/already" };
    expect(installGoatCounter(env)).toBe(true);
    expect(env.goatcounter).toEqual({ path: "/already" });
    expect(env.document.nodes[0].getAttribute("data-goatcounter-settings")).toBe('{"path":"/solitaire"}');
  });

  it("appends nothing for localhost, 127.0.0.1, file, or webdriver", () => {
    const cases = [
      { hostname: "localhost", protocol: "http:" },
      { hostname: "127.0.0.1", protocol: "http:" },
      { hostname: "radls.github.io", protocol: "file:" },
      { hostname: "radls.github.io", protocol: "https:", webdriver: true },
    ];
    for (const visit of cases) {
      const env = productionEnv(visit);
      expect(installGoatCounter(env)).toBe(false);
      expect(env.document.nodes).toHaveLength(0);
      expect(env.goatcounter).toBeUndefined();
    }
  });

  it("does not throw when document is missing or DOM calls throw", () => {
    const location = { hostname: "radls.github.io", protocol: "https:" };
    const navigator = { webdriver: false };

    expect(() => installGoatCounter({ location, navigator })).not.toThrow();
    expect(installGoatCounter({ location, navigator })).toBe(false);

    const createBoom = productionEnv({
      document: {
        head: { appendChild() {} },
        querySelector() { return null; },
        createElement() { throw new Error("create failed"); },
      },
    });
    expect(() => installGoatCounter(createBoom)).not.toThrow();
    expect(installGoatCounter(createBoom)).toBe(false);

    const appendBoom = productionEnv({
      document: {
        head: { appendChild() { throw new Error("append failed"); } },
        querySelector() { return null; },
        createElement() {
          return { setAttribute() {}, async: false, src: "" };
        },
      },
    });
    expect(() => installGoatCounter(appendBoom)).not.toThrow();
    expect(installGoatCounter(appendBoom)).toBe(false);
  });

  it("falls back to documentElement when head is missing", () => {
    const appended = [];
    const document = {
      head: null,
      documentElement: {
        appendChild(node) {
          appended.push(node);
          return node;
        },
      },
      querySelector() {
        return appended.find((node) => node.getAttribute("data-goatcounter")) || null;
      },
      createElement() {
        const attrs = new Map();
        return {
          async: false,
          src: "",
          setAttribute(name, value) { attrs.set(name, String(value)); },
          getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
        };
      },
    };
    const env = productionEnv({ document });
    expect(installGoatCounter(env)).toBe(true);
    expect(appended).toHaveLength(1);
    expect(appended[0].getAttribute("data-goatcounter")).toBe("https://radls.goatcounter.com/count");
  });
});
