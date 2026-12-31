// Opens Dipper's real pages in a browser, once for each kind of person, and keeps the reads each
// page makes. The load then repeats those reads over HTTP, as many browsers would.
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { commandDefinition } from "@dipper/core";
import { ORIGIN, OUT, log } from "./lib.mjs";

export const APPS = ["executive-overview", "weekly-sales", "products", "paid-acquisition", "customer-retention",
  "margins", "market-reach", "returns-exchanges", "storefront-funnel", "inventory-health", "component-lab"];
const EVERYONE = ["/", "/apps", ...APPS.map((id) => `/apps/${id}`), "/metrics", "/knowledge", "/inbox", "/routines", "/data"];

export async function recordPages() {
  const file = join(OUT, "pages.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const browser = await chromium.launch();
  const found = {};
  for (const [role, email] of Object.entries({ viewer: "user00@acme.com", editor: "user06@acme.com", developer: "user09@acme.com" })) {
    const pages = {};
    for (const path of EVERYONE) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addCookies([{ name: "dipper_as", value: encodeURIComponent(email), url: ORIGIN }]);
      const page = await context.newPage();
      const calls = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.origin !== ORIGIN || !url.pathname.startsWith("/api/") || url.pathname.endsWith("/events")) return;
        const name = /^\/api\/commands\/(.+)$/.exec(url.pathname)?.[1];
        const reads = name === undefined ? request.method() === "GET" : commandDefinition(name)?.effects === "read";
        if (reads) calls.push({ method: request.method(), path: url.pathname + url.search, body: request.postData() ?? undefined, label: name ?? url.pathname.split("/").slice(0, 3).join("/") });
      });
      await page.goto(`${ORIGIN}${path}`);
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      for (let i = 0; i < 6; i += 1) {
        await page.mouse.wheel(0, 900);
        await page.waitForTimeout(250);
      }
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      pages[path] = calls;
      await context.close();
    }
    found[role] = pages;
    log("recorded", role, Object.entries(pages).map(([path, calls]) => `${path}=${calls.length}`).join(" "));
  }
  await browser.close();
  writeFileSync(file, JSON.stringify(found));
  return found;
}
