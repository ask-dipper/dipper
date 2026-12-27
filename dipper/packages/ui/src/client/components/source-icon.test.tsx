// The logos SourceIcon draws, and the files they are in.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { expect, it } from "bun:test";
import { LOGOS, SourceIcon } from "./source-icon.tsx";

const logoFor = (kind: "library" | "pipe", name: string): string | null | undefined =>
  render(<SourceIcon kind={kind} name={name} />)
    .container.querySelector("img")
    ?.getAttribute("src");

it("has a file for each logo, and no other", () => {
  const files = readdirSync(join(import.meta.dirname, "../../../public/logos"));
  expect(files.toSorted()).toEqual(LOGOS.map((name) => `${name}.png`));
});

it("finds a tool's logo from a source's or a key's name", () => {
  expect(logoFor("library", "bill")).toBe("/logos/bill.png");
  expect(logoFor("library", "shopify_orders")).toBe("/logos/shopify.png");
  expect(logoFor("library", "google-sheets")).toBe("/logos/google_sheets.png");
  expect(logoFor("library", "google_analytics")).toBe("/logos/ga4.png");
  expect(logoFor("pipe", "warehouse_counts")).toBeUndefined();
});
