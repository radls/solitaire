import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gameDir = join(root, "src/game");
const rule = "Card rules and game state live in src/game/ and must not import the DOM.";
const undoRule = "Mutations go through apply(), draw(), or moveCards() so undo stays a stack of snapshots.";

const DOM_GLOBALS = [
  "document",
  "window",
  "localStorage",
  "sessionStorage",
  "navigator",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "HTMLElement",
  "customElements",
  "indexedDB",
  "matchMedia",
];

// drawToggleConfirmCopy formats a daily label. daily.js does not touch the DOM.
const ALLOWED_OUTSIDE = { "klondike.js": new Set(["../daily.js"]) };

const UI_FILES = ["src/ui.js", "src/ui-freecell.js", "src/ui-golf.js", "src/ui-kings.js", "src/main.js"];
const PILE = "(?:tableau|stock|waste|cascades|foundations|freecells|columns|corners|sides)";
const PILE_WRITE = new RegExp(
  `\\b${PILE}\\s*(?:\\.[ \\t]*(?:push|pop|splice|shift|unshift)\\s*\\(|\\[[^\\]\\n]+\\]\\s*(?:=|\\.[ \\t]*(?:push|pop|splice|shift|unshift)))`,
);

function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function importedSpecs(source) {
  const specs = [];
  const fromRe = /(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g;
  const dynRe = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [fromRe, dynRe]) {
    for (const match of source.matchAll(re)) specs.push(match[1]);
  }
  return specs;
}

function outsideGame(spec) {
  if (!spec.startsWith(".")) return true;
  const resolved = resolve(gameDir, spec);
  return resolved !== gameDir && !resolved.startsWith(`${gameDir}/`);
}

function domHits(source) {
  const bare = withoutComments(source);
  return DOM_GLOBALS.filter((name) => new RegExp(`\\b${name}\\b`).test(bare));
}

describe("architecture", () => {
  it("keeps src/game free of the DOM and of imports outside src/game", () => {
    const problems = [];
    for (const file of readdirSync(gameDir).filter((name) => name.endsWith(".js"))) {
      const source = readFileSync(join(gameDir, file), "utf8");
      const allowed = ALLOWED_OUTSIDE[file] ?? new Set();
      for (const spec of importedSpecs(source)) {
        if (!outsideGame(spec)) continue;
        if (!allowed.has(spec)) {
          problems.push(`${file} imports "${spec}" from outside src/game/. ${rule}`);
          continue;
        }
        const target = resolve(gameDir, spec);
        const hits = domHits(readFileSync(target, "utf8"));
        for (const name of hits) {
          problems.push(`${file} imports "${spec}", which touches ${name}. ${rule}`);
        }
      }
      for (const name of domHits(source)) {
        problems.push(`${file} touches ${name}. ${rule}`);
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("keeps UI files from writing game piles directly", () => {
    const problems = [];
    for (const file of UI_FILES) {
      const lines = withoutComments(readFileSync(join(root, file), "utf8")).split("\n");
      for (const line of lines) {
        if (PILE_WRITE.test(line)) problems.push(`${file} writes a game pile directly (${line.trim()}). ${undoRule}`);
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
});
