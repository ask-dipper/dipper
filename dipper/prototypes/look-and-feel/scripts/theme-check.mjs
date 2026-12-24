// Check the theme in src/styles/tokens.css against the spec's validation rules
// (concept/themes.md, "Validation"), in light and dark mode and for every accent preset:
//
//   - text contrast meets WCAG AA (4.5:1);
//   - series colors, the brand mark and the send-button icon meet 3:1 (WCAG non-text);
//   - series colors stay distinguishable under simulated color blindness (CIEDE2000);
//   - the numbers font has tabular figures (the `tnum` OpenType feature).
//
//   node scripts/theme-check.mjs      (exits 1 when any check fails)
//
// tokens.css is read with a small regex parser. It understands blocks whose selectors are
// `:root`, `.dark`, `:root[data-accent="x"]` and `.dark[data-accent="x"]`, and applies them in
// CSS cascade order (specificity, then source order). Anything else stops the check.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import {
  differenceCiede2000,
  filterDeficiencyDeuter,
  filterDeficiencyProt,
  filterDeficiencyTrit,
  parse,
  wcagContrast,
} from "culori";

const here = dirname(fileURLToPath(import.meta.url));
const TOKENS = join(here, "../src/styles/tokens.css");
const FONT_DIR = join(here, "../node_modules/@fontsource-variable/plus-jakarta-sans/files");

// ---------------------------------------------------------------- what to check

const SURFACES = ["--background", "--card", "--popover", "--surface-hover", "--surface-sunken", "--surface-selected"];
const TEXT = [
  ...["--foreground", "--foreground-2", "--foreground-3"].flatMap((fg) => SURFACES.map((bg) => [fg, bg])),
  ["--primary-foreground", "--primary"],
  ...["--good", "--bad", "--warning", "--info"].flatMap((s) => [[s, `${s}-bg`], [s, "--card"]]),
  ["--neutral-change", "--neutral-change-bg"],
  ["--chart-label", "--card"],
];
const SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `--series-${n}`).concat("--series-other");
const GRAPHICS = [...SERIES, "--series-prior"].map((s) => [s, "--card"]);
const DECORATIVE = [["--border-strong", "--card"]];
// Brand checks run for the default accent (coral) and every preset. min is the WCAG ratio.
const BRAND = [
  { label: "brand/card", fg: "--brand", bg: "--card", min: 3 },
  { label: "brand/bg", fg: "--brand", bg: "--background", min: 3 },
  { label: "icon/brand", fg: "--brand-foreground", bg: "--brand", min: 3 },
  { label: "strong/card", fg: "--brand-strong", bg: "--card", min: 4.5 },
  { label: "strong/bg", fg: "--brand-strong", bg: "--background", min: 4.5 },
  { label: "strong/tint", fg: "--brand-strong", bg: "--brand-tint", min: 4.5 },
  { label: "fg/tint", fg: "--foreground", bg: "--brand-tint", min: 4.5 },
];
const VISIONS = [
  ["normal", (c) => c],
  ["prot", filterDeficiencyProt(1)],
  ["deut", filterDeficiencyDeuter(1)],
  ["trit", filterDeficiencyTrit(1)],
];
// Normal vision: every pair >= 12. With a deficiency: pairs within series 1-5 >= 8, others >= 5.
const cvdMin = (vision, i, j) => (vision === "normal" ? 12 : i < 5 && j < 5 ? 8 : 5);

// ---------------------------------------------------------------- tokens.css

function parseBlocks(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = [];
  for (const [, selectors, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const decl of body.split(";")) {
      const colon = decl.indexOf(":");
      const name = decl.slice(0, colon).trim();
      if (colon > 0 && name.startsWith("--")) decls[name] = decl.slice(colon + 1).trim();
    }
    for (const selector of selectors.split(",").map((s) => s.trim())) {
      const m = /^(:root|\.dark)(?:\[data-accent="([\w-]+)"\])?$/.exec(selector);
      if (!m) throw new Error(`tokens.css: the checker does not understand the selector "${selector}"`);
      blocks.push({ dark: m[1] === ".dark", accent: m[2] ?? null, decls });
    }
  }
  return blocks;
}

// The custom properties on <html class="dark"? data-accent="accent"?>, in cascade order.
function tokensFor(blocks, dark, accent) {
  const order = (b) => (b.accent ? 1 : 0);
  const matching = blocks.filter((b) => (!b.dark || dark) && (b.accent === null || b.accent === accent));
  const sorted = matching.map((b, i) => ({ b, i })).sort((x, y) => order(x.b) - order(y.b) || x.i - y.i);
  return Object.assign({}, ...sorted.map(({ b }) => b.decls));
}

function resolve(tokens, name, seen = []) {
  if (seen.includes(name)) throw new Error(`tokens.css: var() cycle through ${[...seen, name].join(" -> ")}`);
  const raw = tokens[name];
  if (raw === undefined) return undefined;
  return raw.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_, ref, fallback) => resolve(tokens, ref, [...seen, name]) ?? fallback ?? "");
}

function color(tokens, name) {
  const value = resolve(tokens, name);
  const parsed = value === undefined ? undefined : parse(value);
  if (!parsed) throw new Error(`tokens.css: ${name} is not a plain color (${value ?? "not set"})`);
  return parsed;
}

// ---------------------------------------------------------------- checks

const contrast = (tokens, fg, bg) => wcagContrast(color(tokens, fg), color(tokens, bg));

function checkPairs(tokens, pairs, min) {
  return pairs.map(([fg, bg]) => {
    const value = contrast(tokens, fg, bg);
    return { label: `${fg} on ${bg}`, value, min, pass: value >= min };
  });
}

function checkSeries(tokens) {
  const distance = differenceCiede2000();
  const colors = SERIES.map((s) => color(tokens, s));
  const rows = [];
  for (let i = 0; i < SERIES.length; i++) {
    for (let j = i + 1; j < SERIES.length; j++) {
      const cells = VISIONS.map(([vision, filter]) => {
        const value = distance(filter(colors[i]), filter(colors[j]));
        const min = cvdMin(vision, i, j);
        return { vision, value, min, pass: value >= min };
      });
      rows.push({ label: `${short(SERIES[i])}-${short(SERIES[j])}`, cells });
    }
  }
  return rows;
}

function checkBrand(tokens) {
  const cells = BRAND.map(({ label, fg, bg, min }) => {
    const value = contrast(tokens, fg, bg);
    return { label, value, min, pass: value >= min };
  });
  const distance = differenceCiede2000();
  const brand = color(tokens, "--brand");
  const near = ["--bad", "--good"].map((s) => distance(brand, color(tokens, s)));
  return { cells, near, pass: cells.every((c) => c.pass) };
}

// ---------------------------------------------------------------- tabular figures

// WOFF2 known-table tags, in the spec's index order (W3C WOFF2, section 4.1).
const WOFF2_TAGS = (
  "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern " +
  "LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar " +
  "bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat " +
  "Gloc Feat Sill"
)
  .split(" ")
  .map((t) => t.replace("_", " "));

// Unpack a WOFF2 file's tables with Node's built-in Brotli. Returns Map<tag, Buffer>.
// Only glyf, loca and hmtx can be transformed; GSUB always comes through as stored.
function woff2Tables(buf) {
  if (buf.readUInt32BE(0) !== 0x774f4632) throw new Error("not a WOFF2 file");
  if (buf.readUInt32BE(4) === 0x74746366) throw new Error("font collections are not supported");
  const numTables = buf.readUInt16BE(12);
  const compressedLength = buf.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = buf[p++];
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error("bad UIntBase128");
  };
  const entries = [];
  for (let i = 0; i < numTables; i++) {
    const flags = buf[p++];
    const tag = (flags & 0x3f) === 63 ? buf.toString("latin1", p, (p += 4)) : WOFF2_TAGS[flags & 0x3f];
    const version = flags >> 6;
    const origLength = base128();
    const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    entries.push({ tag, length: transformed ? base128() : origLength });
  }
  const data = brotliDecompressSync(buf.subarray(p, p + compressedLength));
  const tables = new Map();
  let offset = 0;
  for (const { tag, length } of entries) {
    tables.set(tag, data.subarray(offset, (offset += length)));
  }
  if (offset !== data.length) throw new Error("table lengths do not add up to the decompressed size");
  return tables;
}

// GSUB feature tag -> number of lookups it uses.
function gsubFeatures(gsub) {
  const list = gsub.readUInt16BE(6);
  const features = new Map();
  for (let i = 0; i < gsub.readUInt16BE(list); i++) {
    const record = list + 2 + i * 6;
    const tag = gsub.toString("latin1", record, record + 4);
    const lookups = gsub.readUInt16BE(list + gsub.readUInt16BE(record + 4) + 2);
    features.set(tag, (features.get(tag) ?? 0) + lookups);
  }
  return features;
}

function checkTnum() {
  const files = readdirSync(FONT_DIR).filter((f) => /-latin-wght-(normal|italic)\.woff2$/.test(f));
  if (files.length === 0) return [{ label: "no latin woff2 files found", pass: false }];
  return files.map((file) => {
    const gsub = woff2Tables(readFileSync(join(FONT_DIR, file))).get("GSUB");
    const lookups = gsub ? (gsubFeatures(gsub).get("tnum") ?? 0) : 0;
    return { label: file, lookups, pass: lookups > 0 };
  });
}

// ---------------------------------------------------------------- report

const short = (name) => name.replace("--series-", "").replace("other", "O");
const num = (v, w = 6) => v.toFixed(2).padStart(w);
const mark = (c) => `${num(c.value)}${c.pass ? " " : "*"}`;
const status = (pass) => (pass ? "PASS" : "FAIL");
const lines = [];
const out = (s = "") => lines.push(s);

function reportPairs(title, checks, informational = false) {
  out(`  ${title}`);
  for (const c of checks) out(`    ${informational ? "info" : status(c.pass)} ${num(c.value)}  ${c.label}`);
}

function reportSeries(rows) {
  out("  Series under color blindness (CIEDE2000; normal >= 12; deficiency: pairs in 1-5 >= 8, others >= 5)");
  out(`    pair  ${VISIONS.map(([v]) => v.padStart(7)).join(" ")}`);
  for (const row of rows) out(`    ${row.label.padEnd(5)} ${row.cells.map(mark).join(" ")}`);
  for (const [k, [vision]] of VISIONS.entries()) {
    const worst = rows.reduce((a, b) => (b.cells[k].value - b.cells[k].min < a.cells[k].value - a.cells[k].min ? b : a));
    const c = worst.cells[k];
    out(`    worst ${vision.padEnd(6)} ${worst.label.padEnd(5)} ${num(c.value)} (min ${c.min})  ${status(c.pass)}`);
  }
}

const blocks = parseBlocks(readFileSync(TOKENS, "utf8"));
const presets = ["coral", ...new Set(blocks.map((b) => b.accent).filter(Boolean))];
const failures = [];
const summary = [];

for (const dark of [false, true]) {
  const mode = dark ? "dark" : "light";
  const tokens = tokensFor(blocks, dark, null);
  const text = checkPairs(tokens, TEXT, 4.5);
  const graphics = checkPairs(tokens, GRAPHICS, 3);
  const series = checkSeries(tokens);
  out(`${mode.toUpperCase()} MODE (brand checks are in the accent table below)`);
  reportPairs("Text, 4.5:1", text);
  reportPairs("Graphics, 3:1", graphics);
  reportPairs("Decorative (reported, not required)", checkPairs(tokens, DECORATIVE, 3), true);
  reportSeries(series);
  out();
  const cells = series.flatMap((r) => r.cells.map((c) => ({ ...c, label: `${r.label} ${c.vision}` })));
  for (const [group, checks] of [["text", text], ["graphics", graphics], ["color blindness", cells]]) {
    const failed = checks.filter((c) => !c.pass);
    summary.push(`  ${mode.padEnd(5)} ${group.padEnd(16)} ${checks.length - failed.length}/${checks.length} pass`);
    for (const c of failed) failures.push(`${mode} ${group}: ${c.label} = ${c.value.toFixed(2)} (min ${c.min})`);
  }
}

out("ACCENT PRESETS (WCAG ratios; brand, icon >= 3; strong, fg >= 4.5; dE to bad/good is for information)");
out(`  mode  preset    ${BRAND.map((b) => b.label.padStart(12)).join("")}  dE bad dE good`);
let presetPass = 0;
for (const dark of [false, true]) {
  for (const preset of presets) {
    const mode = dark ? "dark" : "light";
    const r = checkBrand(tokensFor(blocks, dark, preset === "coral" ? null : preset));
    out(`  ${mode.padEnd(5)} ${preset.padEnd(9)} ${r.cells.map((c) => mark(c).padStart(12)).join("")} ${r.near.map((d) => num(d, 7)).join("")}  ${status(r.pass)}`);
    if (r.pass) presetPass++;
    for (const c of r.cells.filter((c) => !c.pass)) failures.push(`${mode} accent ${preset}: ${c.label} = ${c.value.toFixed(2)} (min ${c.min})`);
  }
}
summary.push(`  accent presets          ${presetPass}/${presets.length * 2} pass (${presets.join(", ")}; light and dark)`);
out();

let tnum;
try {
  tnum = checkTnum();
} catch (error) {
  tnum = [{ label: `could not read the font: ${error.message}`, pass: false }];
}
out("TABULAR FIGURES (GSUB tnum in Plus Jakarta Sans, latin subset)");
for (const t of tnum) out(`  ${status(t.pass)}  ${t.label}${t.lookups ? `: tnum uses ${t.lookups} lookup(s)` : ""}`);
for (const t of tnum.filter((t) => !t.pass)) failures.push(`tnum: ${t.label}`);
summary.push(`  tabular figures         ${tnum.filter((t) => t.pass).length}/${tnum.length} font files have tnum`);
out();

out("SUMMARY");
for (const s of summary) out(s);
for (const f of failures) out(`  FAIL ${f}`);
out(failures.length ? `RESULT: FAIL (${failures.length} failing checks)` : "RESULT: PASS");
process.stdout.write(`${lines.join("\n")}\n`);
process.exitCode = failures.length ? 1 : 0;
