import { describe, expect, it } from "bun:test";
import { redacted } from "./redact.ts";

// Shaped like a Shopify token and made up. Joined here so the file holds nothing key-shaped.
const SHOP_TOKEN = ["shpat", "made0up0value0x1"].join("_");

describe("redacted", () => {
  it.each([
    ["api_key=abc123 sent", "api_key=(masked) sent"],
    ['{"access_token": "abc.def", "page": 2}', '{"access_token": "(masked)", "page": 2}'],
    [`X-Shopify-Access-Token: ${SHOP_TOKEN}`, "X-Shopify-Access-Token: (masked)"],
    [`sent ${SHOP_TOKEN} along`, "sent (masked) along"],
    ["Authorization: Bearer eyJhbGciOi.payload.sig", "Authorization: (masked) (masked)"],
    ["sent Bearer eyJhbGciOi.payload.sig to it", "sent Bearer (masked) to it"],
    ["postgres://loader:hunter2@db:5432/lake", "postgres://(masked)@db:5432/lake"],
    ["redis://:hunter2@redis:6379/0", "redis://(masked)@redis:6379/0"],
    ["https://madeuptoken9@host.example/x", "https://(masked)@host.example/x"],
    ["https://loader:hun@ter2@host/x", "https://(masked)@host/x"],
    [`id ${["ASIA", "MADE0UP0KEY0ID00"].join("")} used`, "id (masked) used"],
    ["GET /orders?password=hunter2&page=3", "GET /orders?password=(masked)&page=3"],
    ["key sk-live_0123456789abcdefXYZ used", "key (masked) used"],
    ["row for jane.doe+x@example.com failed", "row for (masked) failed"],
    ["hash 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "hash (masked)"],
    ["-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY----- after", "(masked) after"],
    ["error: password=hunter2", "error: password=(masked)"],
    ["--db-password hidden --db-password=hunter2", "--db-password hidden --db-password=(masked)"],
    ["to a@b.example+c@d.example now", "to (masked)(masked) now"],
  ])("masks %s", (text, masked) => {
    expect(redacted(text)).toBe(masked);
  });

  it.each([
    "Started execution of step raw__shopify__orders_raw.",
    "Run 1568d964-6341-4dd2-910c-03fc1671c467 loaded 127114 rows in 1080.4 seconds",
    "analytics_ingestion.shopify.load_cycle.LoadCycleError: window 2026-11-02 not complete",
    "Table raw__shopify__orders_raw__line_items__discount_allocations merged",
  ])("leaves %s as it is", (text) => {
    expect(redacted(text)).toBe(text);
  });

  // Each took from seconds to hours when a search started again inside the word.
  it.each([
    ["hex", "0123456789abcdef".repeat(12_500), "(masked)"],
    ["a secret's name", "token-".repeat(33_000), "token-".repeat(33_000)],
    ["hyphenated words", "abcde-".repeat(33_000), "abcde-".repeat(33_000)],
  ])("reads one long word of %s without slowing down", (_, text, masked) => {
    const from = performance.now();
    expect(redacted(text)).toBe(masked);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});
