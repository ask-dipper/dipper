import { readFileSync } from "node:fs";
import { expect, it } from "bun:test";
import { showTabIcon } from "./tab-icon.ts";

it("ships a real icon at the root before JavaScript runs and keeps it as a fallback", () => {
  const head = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
  const html = new DOMParser().parseFromString(head, "text/html");
  const fallback = html.querySelector("link[rel=icon]");
  expect(fallback?.getAttribute("href")).toBe("/favicon.ico");
  const file = readFileSync(new URL("../../../public/favicon.ico", import.meta.url));
  expect(file.readUInt32LE(0)).toBe(0x0001_0000);
  expect(file.readUInt16LE(4)).toBeGreaterThan(0);

  if (fallback === null) {
    throw new Error("Missing fallback icon");
  }
  document.head.append(fallback);
  const theme = document.documentElement.style;
  theme.setProperty("--theme-accent", "coral");
  showTabIcon();
  theme.setProperty("--theme-accent", "teal");
  showTabIcon();
  const icons = document.querySelectorAll("link[rel=icon]");
  expect(icons).toHaveLength(2);
  expect(icons[0]?.getAttribute("href")).toBe("/favicon.ico");
  expect(icons[1]?.getAttribute("href")).toContain("teal");
});
