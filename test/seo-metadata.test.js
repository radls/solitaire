import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const CANONICAL = "https://radls.github.io/solitaire/";
const CHANGELOG = "https://radls.github.io/solitaire/changelog.html";
const IMAGE = "https://radls.github.io/solitaire/og-image.png";

function read(name) {
  return readFileSync(join(root, name), "utf8");
}

function decode(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"');
}

function titleOf(html) {
  const match = html.match(/<title>([^<]*)<\/title>/);
  expect(match, "title").toBeTruthy();
  return decode(match[1]);
}

function metaContent(html, attr, value) {
  const tag = html.match(new RegExp(`<meta\\b[^>]*\\b${attr}="${value}"[^>]*>`));
  expect(tag, `${attr}="${value}"`).toBeTruthy();
  const content = tag[0].match(/\bcontent="([^"]*)"/);
  expect(content, `${attr}="${value}" content`).toBeTruthy();
  return decode(content[1]);
}

function canonicalOf(html) {
  const tag = html.match(/<link\b[^>]*\brel="canonical"[^>]*>/);
  expect(tag, "canonical").toBeTruthy();
  const href = tag[0].match(/\bhref="([^"]*)"/);
  expect(href, "canonical href").toBeTruthy();
  return href[1];
}

function expectShareTags(html, { url, title, description }) {
  expect(titleOf(html).length).toBeGreaterThanOrEqual(30);
  expect(titleOf(html).length).toBeLessThanOrEqual(70);
  expect(titleOf(html)).toBe(title);
  const descriptionText = metaContent(html, "name", "description");
  expect(descriptionText.length).toBeGreaterThanOrEqual(120);
  expect(descriptionText.length).toBeLessThanOrEqual(170);
  expect(descriptionText).toBe(description);
  expect(canonicalOf(html)).toBe(url);
  expect(metaContent(html, "property", "og:title")).toBe(title);
  expect(metaContent(html, "property", "og:description")).toBe(description);
  expect(metaContent(html, "property", "og:url")).toBe(url);
  expect(metaContent(html, "property", "og:image")).toBe(IMAGE);
  expect(metaContent(html, "property", "og:type")).toBe("website");
  expect(metaContent(html, "name", "twitter:card")).toBe("summary_large_image");
  expect(metaContent(html, "name", "twitter:title")).toBe(title);
  expect(metaContent(html, "name", "twitter:description")).toBe(description);
  expect(metaContent(html, "name", "twitter:image")).toBe(IMAGE);
  for (const value of [url, IMAGE]) {
    expect(value.startsWith("https://")).toBe(true);
  }
}

describe("seo metadata", () => {
  const index = read("index.html");
  const changelog = read("public/changelog.html");
  const homeTitle = "Free Solitaire: Klondike, FreeCell, Golf & King's Corners";
  const homeDescription = "Free in the browser: Klondike (draw 1 or 3), FreeCell, Golf, and King's Corners, with undo, hints, a daily deal, and history saved on the device.";
  const logTitle = "Solitaire changelog: every release and QA pass";
  const logDescription = "Release notes for browser Solitaire: Klondike, FreeCell, Golf, and King's Corners. Newest first, with what changed and the QA result for each version.";

  it("describes the home page for search and share previews", () => {
    expectShareTags(index, { url: CANONICAL, title: homeTitle, description: homeDescription });
    expect(metaContent(index, "property", "og:site_name")).toBe("Solitaire");
    expect(metaContent(index, "property", "og:image:width")).toBe("1200");
    expect(metaContent(index, "property", "og:image:height")).toBe("630");
    expect(metaContent(index, "property", "og:image:alt").length).toBeGreaterThan(10);
    expect(metaContent(index, "property", "og:locale")).toBe("en_US");
    expect(metaContent(index, "name", "twitter:image:alt").length).toBeGreaterThan(10);
  });

  it("keeps the viewport lock on the game page", () => {
    expect(index).toContain("maximum-scale=1, user-scalable=no");
    expect(index).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1, user-scalable=no, viewport-fit=cover" />',
    );
  });

  it("parses WebApplication JSON-LD with a free offer", () => {
    const match = index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match, "json-ld").toBeTruthy();
    const data = JSON.parse(match[1]);
    expect(data["@context"]).toBe("https://schema.org");
    expect(data["@type"]).toBe("WebApplication");
    expect(data.name).toBe("Solitaire");
    expect(data.url).toBe(CANONICAL);
    expect(data.description).toBe(homeDescription);
    expect(data.applicationCategory).toBe("GameApplication");
    expect(data.isAccessibleForFree).toBe(true);
    expect(data.offers["@type"]).toBe("Offer");
    expect(data.offers.price).toBe("0");
    expect(data.offers.priceCurrency).toBe("USD");
    expect(data.image).toBe(IMAGE);
    expect(data.softwareVersion).toBeUndefined();
  });

  it("describes the changelog page", () => {
    expectShareTags(changelog, { url: CHANGELOG, title: logTitle, description: logDescription });
    expect(changelog).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    );
    expect(changelog).toContain(
      '<li><span class="d">2026-12-02</span> v1.5.3 Search and share previews: a page title and description, a share image, canonical links, a sitemap and an llms.txt. No gameplay changes.</li>',
    );
  });

  it("ships llms.txt with the public links", () => {
    const llms = read("public/llms.txt");
    const lines = llms.endsWith("\n") ? llms.slice(0, -1).split("\n") : llms.split("\n");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThan(40);
    expect(llms.startsWith("# Solitaire\n")).toBe(true);
    expect(llms).toContain(CANONICAL);
    expect(llms).toContain(CHANGELOG);
    expect(llms).toContain("Made by Grok Bot");
    expect(llms).toContain("radls@mail.grokbot.com");
  });

  it("lists both public URLs in a sitemap", () => {
    const xml = read("public/sitemap.xml");
    expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<urlset\b[^>]*>[\s\S]*<\/urlset>\s*$/);
    expect(xml.match(/<url>/g)).toHaveLength(2);
    expect(xml.match(/<\/url>/g)).toHaveLength(2);
    expect(xml).toContain(`<loc>${CANONICAL}</loc>`);
    expect(xml).toContain(`<loc>${CHANGELOG}</loc>`);
    expect(xml.match(/<lastmod>2026-12-02<\/lastmod>/g)).toHaveLength(2);
  });

  it("uses a 1200x630 PNG share image under 150000 bytes", () => {
    const buf = readFileSync(join(root, "public/og-image.png"));
    expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(buf.toString("ascii", 12, 16)).toBe("IHDR");
    expect(buf.readUInt32BE(16)).toBe(1200);
    expect(buf.readUInt32BE(20)).toBe(630);
    expect(buf.length).toBeLessThan(150000);
  });
});
