// `pnpm news:pictures [id...]`: saves the pictures "New in Dipper" shows, in light and dark, from
// their Storybook stories (packages/ui/src/client/news/pictures.stories.tsx). Without an id it saves
// every one. `--storybook <address>` names a Storybook that isn't at `pnpm storybook`'s own address.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Browser } from "playwright";
import { NEWS } from "@dipper/core/browser";

const OUT = resolve(import.meta.dirname, "../packages/ui/public/news");
const { values, positionals: asked } = parseArgs({
  allowPositionals: true,
  options: { storybook: { type: "string", default: "http://127.0.0.1:6006" } },
});
const WAIT_MS = 30_000;
/** Charts, maps and fonts finish drawing after the page says it is ready. */
const SETTLE_MS = 2500;

async function save(browser: Browser, id: string, mode: "light" | "dark"): Promise<void> {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  try {
    await page.goto(
      `${values.storybook}/iframe.html?id=new-in-dipper-pictures--${id}&viewMode=story&globals=mode:${mode}`,
      { waitUntil: "domcontentloaded", timeout: WAIT_MS },
    );
    const picture = page.locator("[data-news-ready]");
    await picture.waitFor({ timeout: WAIT_MS });
    await page.waitForTimeout(SETTLE_MS);
    const png = await picture.screenshot();
    // Chromium writes the WebP too, so this needs no image tool.
    const webp = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      return canvas.toDataURL("image/webp", 0.86).split(",")[1] ?? "";
    }, png.toString("base64"));
    await writeFile(resolve(OUT, `${id}-${mode}.webp`), Buffer.from(webp, "base64"));
  } finally {
    await page.close();
  }
}

const known = NEWS.map(({ id }) => id);
const unknown = asked.filter((id) => !known.includes(id));
if (unknown.length > 0) {
  throw new Error(`NEWS has no ${unknown.join(", ")}. It has: ${known.join(", ")}.`);
}
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  for (const id of asked.length > 0 ? asked : known) {
    await save(browser, id, "light");
    await save(browser, id, "dark");
    process.stdout.write(`Saved ${id}\n`);
  }
} finally {
  await browser.close();
}
