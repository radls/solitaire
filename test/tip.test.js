import { describe, expect, it } from "vitest";
import { CONTACT_EMAIL, SITE_URL, TIP_BTC_ADDRESS, TIP_X_HANDLE } from "../src/config.js";
import {
  bitcoinUri,
  isLikelyBech32Btc,
  markTipCta,
  readTipCtaDay,
  shouldShowTipCta,
  streakLine,
  roundEndTipHTML,
  stuckTipHTML,
  TIP_STORE_KEY,
  creditHTML,
  tipCtaHTML,
  tipEntryHTML,
  tipPanelMarkup,
  tipSections,
  winScreenTipHTML,
  winTipHTML,
} from "../src/tip.js";

const LIVE = { TIP_BTC_ADDRESS, TIP_X_HANDLE, SITE_URL };

function withBadChar(bad) {
  return `bc1${bad}${TIP_BTC_ADDRESS.slice(4)}`;
}

describe("isLikelyBech32Btc", () => {
  it("accepts the configured address", () => {
    expect(TIP_BTC_ADDRESS).toHaveLength(42);
    expect(isLikelyBech32Btc(TIP_BTC_ADDRESS)).toBe(true);
  });

  it("accepts a 62-character lowercase bc1 address", () => {
    const long = `bc1${"q".repeat(59)}`;
    expect(long).toHaveLength(62);
    expect(isLikelyBech32Btc(long)).toBe(true);
  });

  it("rejects an empty address", () => {
    expect(isLikelyBech32Btc("")).toBe(false);
  });

  it("rejects uppercase and mixed case", () => {
    expect(isLikelyBech32Btc(TIP_BTC_ADDRESS.toUpperCase())).toBe(false);
    expect(isLikelyBech32Btc(`BC1${TIP_BTC_ADDRESS.slice(3)}`)).toBe(false);
    expect(isLikelyBech32Btc(`bc1${TIP_BTC_ADDRESS.slice(3).toUpperCase()}`)).toBe(false);
  });

  it("rejects a wrong prefix", () => {
    expect(isLikelyBech32Btc(`tb1${TIP_BTC_ADDRESS.slice(3)}`)).toBe(false);
    expect(isLikelyBech32Btc(`1${TIP_BTC_ADDRESS.slice(1)}`)).toBe(false);
    expect(isLikelyBech32Btc(`bc2${TIP_BTC_ADDRESS.slice(3)}`)).toBe(false);
  });

  it("rejects b, i, o, and 1 after the prefix", () => {
    for (const bad of ["b", "i", "o", "1"]) {
      const addr = withBadChar(bad);
      expect(addr).toHaveLength(42);
      expect(isLikelyBech32Btc(addr)).toBe(false);
    }
  });

  it("rejects the wrong length", () => {
    expect(isLikelyBech32Btc(TIP_BTC_ADDRESS.slice(0, -1))).toBe(false);
    expect(isLikelyBech32Btc(`${TIP_BTC_ADDRESS}q`)).toBe(false);
    expect(isLikelyBech32Btc(`bc1${"q".repeat(38)}`)).toBe(false);
    expect(isLikelyBech32Btc(`bc1${"q".repeat(40)}`)).toBe(false);
    expect(isLikelyBech32Btc(`bc1${"q".repeat(58)}`)).toBe(false);
    expect(isLikelyBech32Btc(`bc1${"q".repeat(60)}`)).toBe(false);
  });
});

describe("bitcoinUri", () => {
  it("prefixes the address with bitcoin:", () => {
    expect(bitcoinUri(TIP_BTC_ADDRESS)).toBe(`bitcoin:${TIP_BTC_ADDRESS}`);
  });
});

describe("streakLine", () => {
  it("stays empty below three wins", () => {
    for (const value of [undefined, null, "", 0, 1, 2, -4, 2.9, NaN, Infinity]) {
      expect(streakLine(value)).toBe("");
    }
  });

  it("writes one quiet line at three wins and above", () => {
    const line = "3 wins in a row. If these games help you unwind, a few tokens are always welcome.";
    expect(streakLine(3)).toBe(line);
    expect(streakLine(3.8)).toBe(line);
    expect(streakLine(12)).toBe(
      "12 wins in a row. If these games help you unwind, a few tokens are always welcome.",
    );
    expect(streakLine(4)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("winTipHTML", () => {
  it("keeps the tip button on its own row and the streak line above it", () => {
    const quiet = winTipHTML(2);
    expect(quiet).not.toContain("tip-streak");
    expect(quiet).toContain('data-testid="btn-tip"');
    expect(quiet).toContain("Donate BTC for tokens for Grok Bot");
    expect(quiet).toContain('class="tip-offer"');

    const loud = winTipHTML(3);
    const streakAt = loud.indexOf('data-testid="tip-streak"');
    const buttonAt = loud.indexOf('data-testid="btn-tip"');
    expect(streakAt).toBeGreaterThanOrEqual(0);
    expect(buttonAt).toBeGreaterThan(streakAt);
    expect(loud).toContain("3 wins in a row. If these games help you unwind, a few tokens are always welcome.");
    expect(loud).toContain('data-testid="win-xmoney-link"');
    expect(loud).toContain(">Donate with X Money</a>");
    expect(loud.indexOf('data-testid="tip-streak"')).toBeLessThan(loud.indexOf('data-testid="win-xmoney-link"'));
  });
});

describe("tipSections", () => {
  it("shows Bitcoin and the X Money profile link for the live config", () => {
    const sections = tipSections(LIVE);
    expect(sections.btc).toBe(true);
    expect(sections.x).toBe(true);
    expect(sections.fallback).toBe(false);
    expect(sections.address).toBe(TIP_BTC_ADDRESS);
    expect(sections.uri).toBe(`bitcoin:${TIP_BTC_ADDRESS}`);
    expect(sections.handle).toBe("ZeusRadls");
    expect(sections.xHref).toBe("https://x.com/ZeusRadls");
    expect(sections.xLabel).toBe("Send a tip with X Money on X");
    expect(JSON.stringify(sections)).not.toMatch(/stripe/i);
    expect(sections.shareUrl).toBe("");
  });

  it("hides Bitcoin when the address is empty or invalid", () => {
    expect(tipSections({ ...LIVE, TIP_BTC_ADDRESS: "" }).btc).toBe(false);
    expect(tipSections({ ...LIVE, TIP_BTC_ADDRESS: "not-an-address" }).btc).toBe(false);
    const sections = tipSections({ ...LIVE, TIP_BTC_ADDRESS: "" });
    expect(sections.x).toBe(true);
    expect(sections.fallback).toBe(false);
    expect(sections.address).toBe("");
  });

  it("hides the X Money option when the handle is empty", () => {
    for (const handle of ["", "   ", "@"]) {
      const sections = tipSections({ ...LIVE, TIP_X_HANDLE: handle });
      expect(sections.x).toBe(false);
      expect(sections.xHref).toBe("");
      expect(sections.xLabel).toBe("");
      expect(sections.btc).toBe(true);
      expect(sections.fallback).toBe(false);
      expect(JSON.stringify(sections)).not.toMatch(/stripe/i);
    }
  });

  it("falls back to thanks and a real site link when neither part is available", () => {
    const sections = tipSections({ TIP_BTC_ADDRESS: "", TIP_X_HANDLE: "  ", SITE_URL });
    expect(sections.btc).toBe(false);
    expect(sections.x).toBe(false);
    expect(sections.fallback).toBe(true);
    expect(sections.fallbackNote).toBe("Thanks for playing");
    expect(sections.shareUrl).toBe(SITE_URL);
  });

  it("shows the once-a-day CTA on a new day, and not again the same day", () => {
    expect(shouldShowTipCta("2026-10-10", "2026-10-10")).toBe(false);
    expect(shouldShowTipCta(" 2026-10-10 ", "2026-10-10")).toBe(false);
    expect(shouldShowTipCta("2026-10-09", "2026-10-10")).toBe(true);
    expect(shouldShowTipCta("2025-01-01", "2026-10-10")).toBe(true);
  });

  it("treats a missing saved day as not yet shown", () => {
    for (const saved of [undefined, null, "", "   ", 0, 12, {}, []]) {
      expect(shouldShowTipCta(saved, "2026-10-10")).toBe(true);
    }
    expect(shouldShowTipCta("2026-10-10", "")).toBe(true);
    expect(shouldShowTipCta("2026-10-10", null)).toBe(true);
  });

  it("remembers the local day and ignores broken storage", () => {
    const box = {};
    const storage = {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(box, key) ? box[key] : null;
      },
      setItem(key, value) {
        box[key] = String(value);
      },
    };
    expect(readTipCtaDay(storage)).toBe(null);
    expect(markTipCta("2026-10-10", storage)).toBe(true);
    expect(box[TIP_STORE_KEY]).toBe(JSON.stringify({ ctaDay: "2026-10-10" }));
    expect(readTipCtaDay(storage)).toBe("2026-10-10");
    expect(shouldShowTipCta(readTipCtaDay(storage), "2026-10-10")).toBe(false);
    expect(shouldShowTipCta(readTipCtaDay(storage), "2026-10-11")).toBe(true);

    const broken = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("quota");
      },
    };
    expect(() => readTipCtaDay(broken)).not.toThrow();
    expect(readTipCtaDay(broken)).toBe(null);
    expect(() => markTipCta("2026-10-10", broken)).not.toThrow();
    expect(markTipCta("2026-10-10", broken)).toBe(false);
    expect(markTipCta("2026-10-10", null)).toBe(false);
    expect(shouldShowTipCta(readTipCtaDay(broken), "2026-10-10")).toBe(true);

    const corrupt = {
      getItem() {
        return "{not json";
      },
      setItem() {},
    };
    expect(readTipCtaDay(corrupt)).toBe(null);
    expect(readTipCtaDay({ getItem: () => JSON.stringify({ ctaDay: 4 }), setItem() {} })).toBe(null);
    expect(readTipCtaDay({ getItem: () => "null", setItem() {} })).toBe(null);
  });

  it("shows the CTA once per day, then the small tip button", () => {
    const box = {};
    const storage = {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(box, key) ? box[key] : null;
      },
      setItem(key, value) {
        box[key] = String(value);
      },
    };
    const first = winScreenTipHTML(4, "2026-10-10", storage);
    expect(first).toContain('data-testid="tip-cta"');
    expect(first).toContain("Enjoying a quiet game? A small BTC tip keeps it going.");
    expect(first).toContain('data-testid="btn-tip"');
    expect(first).toContain("Donate BTC for tokens for Grok Bot");
    expect(first).toContain('data-testid="win-xmoney-link"');
    expect(first).toContain(">Donate with X Money</a>");
    expect(first).not.toContain("tip-streak");
    expect(first).not.toMatch(/!/);
    expect(first).not.toMatch(/stripe/i);

    const again = winScreenTipHTML(4, "2026-10-10", storage);
    expect(again).not.toContain("tip-cta");
    expect(again).toContain('data-testid="btn-tip"');
    expect(again).toContain('data-testid="tip-streak"');
    expect(again).toContain('data-testid="win-xmoney-link"');
    expect(stuckTipHTML("2026-10-10", storage)).toBe("");

    const next = stuckTipHTML("2026-10-11", storage);
    expect(next).toContain('data-testid="tip-cta"');
    expect(next).not.toMatch(/x\.com|win-xmoney-link/i);
    expect(winScreenTipHTML(1, "2026-10-11", storage)).not.toContain("tip-cta");
    expect(winScreenTipHTML(1, "2026-10-11", storage)).toContain('data-testid="btn-tip"');
  });

  it("does not show or claim the donate prompt after a loss", () => {
    const box = {};
    const storage = {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(box, key) ? box[key] : null;
      },
      setItem(key, value) {
        box[key] = String(value);
      },
    };
    expect(roundEndTipHTML(false, 2, "2026-10-12", storage)).toBe("");
    expect(box).toEqual({});
    const win = roundEndTipHTML(true, 2, "2026-10-12", storage);
    expect(win).toContain('data-testid="tip-cta"');
    expect(win).toContain("Donate BTC for tokens for Grok Bot");
    expect(roundEndTipHTML(false, 0, "2026-10-13", storage)).toBe("");
  });

  it("keeps a quiet tip entry free of the address", () => {
    const entry = tipEntryHTML("help-tip");
    expect(entry).toContain('data-testid="help-tip"');
    expect(entry).toContain('data-act="tip"');
    expect(entry).toContain("Donate BTC for tokens for Grok Bot");
    expect(entry).not.toContain(TIP_BTC_ADDRESS);
    expect(entry).not.toMatch(/!/);
    const cta = tipCtaHTML();
    expect(cta).toContain('data-testid="tip-cta"');
    expect(cta.indexOf('data-testid="btn-tip"')).toBeGreaterThan(cta.indexOf("Enjoying a quiet game?"));
  });

  it("renders a quiet maker credit with no link on the credit line", () => {
    const picker = creditHTML("credit");
    expect(picker).toContain('data-testid="credit"');
    expect(picker).toContain("Made by Grok Bot");
    expect(picker).not.toMatch(/\p{Extended_Pictographic}/u);
    const creditLine = picker.slice(0, picker.indexOf("</p>") + 4);
    expect(creditLine).toBe('<p class="credit" data-testid="credit">Made by Grok Bot</p>');
    expect(creditLine).not.toMatch(/<a\b/i);
    const help = creditHTML("help-credit");
    expect(help.startsWith('<p class="credit" data-testid="help-credit">Made by Grok Bot</p>')).toBe(true);
    expect(help).toContain("Made by Grok Bot");
  });

  it("adds a mailto contact under the credit and hides it when the address is empty", () => {
    expect(CONTACT_EMAIL).toBe("radls@mail.grokbot.com");
    const picker = creditHTML("credit");
    expect(picker).toContain("mailto:radls@mail.grokbot.com");
    expect(picker).toContain(`href="mailto:${CONTACT_EMAIL}"`);
    expect(picker).toContain('data-testid="contact-email">radls@mail.grokbot.com</a>');
    expect(picker).toContain("Questions or ideas:");
    expect(picker.indexOf("Made by Grok Bot")).toBeLessThan(picker.indexOf("mailto:"));
    expect(picker).not.toContain('data-testid="help-contact-email"');

    const help = creditHTML("help-credit");
    expect(help).toContain("mailto:radls@mail.grokbot.com");
    expect(help).toContain('data-testid="help-contact-email"');
    expect(help).not.toContain('data-testid="contact-email"');

    const hidden = creditHTML("credit", "");
    expect(hidden).toBe('<p class="credit" data-testid="credit">Made by Grok Bot</p>');
    expect(hidden).not.toContain("mailto:");
    expect(hidden).not.toContain("contact");
    expect(creditHTML("help-credit", "  ")).not.toContain("mailto:");
    expect(creditHTML("credit", "ada@example.com")).toContain('href="mailto:ada@example.com"');
  });

  it("places the X Money link immediately after Bitcoin", () => {
    const html = tipPanelMarkup(tipSections(LIVE));
    expect(html).toContain('data-testid="tip-btc"');
    expect(html).toContain('data-testid="tip-btc-address"');
    expect(html).toContain('data-testid="tip-btc-copy">Copy address</button>');
    expect(html).toContain('data-testid="tip-btc-qr"');
    expect(html).toContain('data-testid="tip-btc-open">Open in wallet</a>');
    expect(html).toContain(`href="bitcoin:${TIP_BTC_ADDRESS}"`);
    expect(html).toContain(">Bitcoin</p>");
    const link = html.match(
      /<a class="btn" href="([^"]+)" target="([^"]+)" rel="([^"]+)" data-testid="tip-x-link">([^<]+)<\/a>/,
    );
    expect(link).toBeTruthy();
    expect(link[1]).toBe("https://x.com/ZeusRadls");
    expect(link[2]).toBe("_blank");
    expect(link[3]).toBe("noopener noreferrer");
    expect(link[4]).toBe("Send a tip with X Money on X");
    const btcEnd = html.indexOf("</section>");
    expect(html.slice(btcEnd, btcEnd + "</section><section class=\"tip-x\" data-testid=\"tip-x\">".length)).toBe(
      '</section><section class="tip-x" data-testid="tip-x">',
    );
    expect(html).toContain('<div class="tip-options"><section class="tip-btc" data-testid="tip-btc">');
    expect(html).not.toContain("tip-x-note");
    expect(html).not.toMatch(/stripe/i);
    expect(html).not.toMatch(/paypal|venmo|cash\.app|buy\.stripe/i);
  });

  it("omits the X Money option when the handle is empty and still shows Bitcoin", () => {
    const html = tipPanelMarkup(tipSections({ ...LIVE, TIP_X_HANDLE: "" }));
    expect(html).toContain('data-testid="tip-btc"');
    expect(html).toContain(`href="bitcoin:${TIP_BTC_ADDRESS}"`);
    expect(html).toContain('data-testid="tip-btc-copy"');
    expect(html).toContain('data-testid="tip-btc-open"');
    expect(html).not.toContain("tip-x");
    expect(html).not.toContain("x.com");
    expect(html).not.toContain("tip-options");
    expect(html).not.toMatch(/stripe/i);
  });

  it("shows one X Money link on the win screen and the once-a-day win CTA, and keeps it off stuck and the tip entry", () => {
    const box = {};
    const storage = {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(box, key) ? box[key] : null;
      },
      setItem(key, value) {
        box[key] = String(value);
      },
    };
    const link =
      '<a class="btn tip-btn" href="https://x.com/ZeusRadls" target="_blank" rel="noopener noreferrer" data-testid="win-xmoney-link">Donate with X Money</a>';
    const btc =
      '<button type="button" class="btn tip-btn" data-act="tip" data-testid="btn-tip">Donate BTC for tokens for Grok Bot</button>';

    const cta = winScreenTipHTML(2, "2026-12-03", storage);
    expect(cta).toContain('data-testid="tip-cta"');
    expect(cta).toContain("Enjoying a quiet game? A small BTC tip keeps it going.");
    expect(cta.match(/data-testid="win-xmoney-link"/g)).toHaveLength(1);
    expect(cta).toContain(link);
    expect(cta).toContain(btc);
    expect(cta.indexOf(btc)).toBeLessThan(cta.indexOf(link));
    expect(cta).not.toContain("tip-x-link");
    expect(cta).not.toMatch(/data-goatcounter/i);

    const quiet = winTipHTML(2);
    expect(quiet).not.toContain("tip-cta");
    expect(quiet.match(/data-testid="win-xmoney-link"/g)).toHaveLength(1);
    expect(quiet).toContain(link);
    expect(quiet).toContain(btc);
    expect(quiet.indexOf(btc)).toBeLessThan(quiet.indexOf(link));

    const again = winScreenTipHTML(1, "2026-12-03", storage);
    expect(again).not.toContain("tip-cta");
    expect(again.match(/data-testid="win-xmoney-link"/g)).toHaveLength(1);
    expect(again).toContain(link);

    const stuck = stuckTipHTML("2026-12-04", storage);
    expect(stuck).toContain('data-testid="tip-cta"');
    expect(stuck).toContain(btc);
    expect(stuck).not.toMatch(/x\.com|win-xmoney-link|tip-x-link/i);
    expect(tipCtaHTML()).not.toMatch(/x\.com|win-xmoney-link|tip-x-link/i);
    expect(tipEntryHTML("picker-tip")).not.toMatch(/x\.com|win-xmoney-link|tip-x-link/i);
  });

  it("hides the win-screen X Money link when the handle is empty", () => {
    for (const handle of ["", "   ", "@"]) {
      const config = { TIP_X_HANDLE: handle };
      const quiet = winTipHTML(2, config);
      expect(quiet).toContain('data-testid="btn-tip"');
      expect(quiet).toContain("Donate BTC for tokens for Grok Bot");
      expect(quiet).not.toContain("win-xmoney-link");
      expect(quiet).not.toContain("Donate with X Money");
      expect(quiet).not.toMatch(/<a\b|x\.com/i);

      const box = {};
      const storage = {
        getItem(key) {
          return Object.prototype.hasOwnProperty.call(box, key) ? box[key] : null;
        },
        setItem(key, value) {
          box[key] = String(value);
        },
      };
      const cta = winScreenTipHTML(1, "2026-12-08", storage, config);
      expect(cta).toContain('data-testid="tip-cta"');
      expect(cta).toContain('data-testid="btn-tip"');
      expect(cta).not.toContain("win-xmoney-link");
      expect(cta).not.toMatch(/<a\b|x\.com/i);
      expect(tipCtaHTML({ xMoney: true, config })).not.toMatch(/<a\b|x\.com|win-xmoney-link/i);
    }
  });

  it("strips a leading @ from the win-screen X Money handle", () => {
    for (const handle of ["@ZeusRadls", "@@ZeusRadls", "  @ZeusRadls  "]) {
      const html = winTipHTML(0, { TIP_X_HANDLE: handle });
      expect(html).toContain('href="https://x.com/ZeusRadls"');
      expect(html).toContain(">Donate with X Money</a>");
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).not.toContain("%40");
      expect(html).not.toContain("x.com/@");
    }
    const box = {};
    const storage = {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(box, key) ? box[key] : null;
      },
      setItem(key, value) {
        box[key] = String(value);
      },
    };
    const cta = winScreenTipHTML(0, "2026-12-20", storage, { TIP_X_HANDLE: "@ZeusRadls" });
    expect(cta).toContain('href="https://x.com/ZeusRadls"');
    expect(cta).toContain(">Donate with X Money</a>");
    expect(cta).not.toContain("%40");
  });

  it("omits the share link when the site URL is empty", () => {
    const sections = tipSections({ TIP_BTC_ADDRESS: "", TIP_X_HANDLE: "", SITE_URL: "" });
    expect(sections.fallback).toBe(true);
    expect(sections.fallbackNote).toBe("Thanks for playing");
    expect(sections.shareUrl).toBe("");
  });
});
