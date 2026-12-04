// Build Storybook and screenshot stories with the Chromium that Playwright already cached.
//
//   node scripts/shots.mjs [--out DIR] [--filter TEXT] [--no-build] [--dark] [--accent NAME] [--width 1440 --height 900]
//
// --out: build folder (default storybook-static). Give each parallel worker its own.
// --filter: only stories whose id contains TEXT (for example "dashboard-").
// --accent: an accent preset from tokens.css, such as ocean (default coral).
// Screenshots go to screens/<story-id>[--dark][--accent].png at 2x, the size people see on a laptop.
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const out = resolve(flag("out", "storybook-static"));
const filter = flag("filter", "");
const dark = args.includes("--dark");
const accent = flag("accent", "coral");
const width = Number(flag("width", 1440));
const height = Number(flag("height", 900));

if (!args.includes("--no-build")) {
  const r = spawnSync("pnpm", ["exec", "storybook", "build", "--quiet", "-o", out], { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = join(out, decodeURIComponent((req.url ?? "/").split("?")[0]));
  const file = existsSync(path) && statSync(path).isDirectory() ? join(path, "index.html") : path;
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

const index = JSON.parse(readFileSync(join(out, "index.json"), "utf8"));
const stories = Object.values(index.entries).filter((e) => e.type === "story" && e.id.includes(filter));
mkdirSync("screens", { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
for (const s of stories) {
  const globals = `&globals=mode:${dark ? "dark" : "light"};accent:${accent}`;
  await page.goto(`http://localhost:${port}/iframe.html?id=${s.id}&viewMode=story${globals}`);
  // Storybook adds sb-show-main once the story has rendered (sb-show-errordisplay on failure).
  await page.waitForSelector("body.sb-show-main #storybook-root > *, body.sb-show-errordisplay", { timeout: 30000 });
  if (await page.$("body.sb-show-errordisplay")) console.error(`render error: ${s.id}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(900); // let chart entry animations settle
  const file = `screens/${s.id}${dark ? "--dark" : ""}${accent === "coral" ? "" : `--${accent}`}.png`;
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
server.close();
