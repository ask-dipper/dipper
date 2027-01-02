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
    ["GET /orders?password=hunter2&page=3", "GET /orders?password=(masked)&page=3"],
    ["key sk-live_0123456789abcdefXYZ used", "key (masked) used"],
    ["row for jane.doe+x@example.com failed", "row for (masked) failed"],
    ["row for josé.nuñez@example.com failed", "row for (masked) failed"],
    ["row for jose\u0301@müller.de failed", "row for (masked) failed"],
    ["row for иван@пример.рф failed", "row for (masked) failed"],
    ["联系jane@example.com谢谢", "联系(masked)谢谢"],
    ["hash 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "hash (masked)"],
    ['password="two words, or; three" kept', 'password="(masked)" kept'],
    ['{"client_secret": "a,b\\"c d", "page": 2}', '{"client_secret": "(masked)", "page": 2}'],
    [
      String.raw`{\"password\": \"two words\", \"page\": 2}`,
      String.raw`{\"password\": \"(masked)\", \"page\": 2}`,
    ],
    ["secret: 'cut off at the", "secret: '(masked)'"],
    ["redis://:hunter2@cache:6379/0", "redis://(masked)@cache:6379/0"],
    ["postgres://loader:hun@ter2@db:5432/lake", "postgres://(masked)@db:5432/lake"],
    ["-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY----- after", "(masked) after"],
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

  it("leaves an empty value as it is", () => {
    expect(redacted('password="" user=sam')).toBe('password="" user=sam');
  });

  it("reads a long run of text in time that grows with its length", () => {
    const started = performance.now();
    for (const part of ["x", "a-", "a.", "é", "a@", "a@a.", "token-", "http://a:"]) {
      redacted(part.repeat(50_000 / part.length));
    }
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
