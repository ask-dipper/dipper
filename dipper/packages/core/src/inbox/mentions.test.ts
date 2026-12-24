import { expect, it } from "bun:test";
import { messageParts } from "./links.ts";
import { mentions, outsideThread } from "./mentions.ts";

it("keeps punctuation around links and skips handles inside them", () => {
  const text =
    "(@Dev) check https://example.test/@dipper/report_(2)?q=42, then (/apps/sales?note=@sam).";
  const parts = messageParts(text);
  expect(parts.map((part) => part.text).join("")).toBe(text);
  expect(parts.flatMap(({ href }) => href ?? [])).toEqual([
    "https://example.test/@dipper/report_(2)?q=42",
    "/apps/sales?note=@sam",
  ]);
  expect(mentions(text)).toEqual(["@dev"]);
  expect(
    outsideThread(text, { people: [{ email: "sam@acme.com", handle: "@sam" }], groups: [] }, []),
  ).toEqual([]);
});

it("leaves invalid and non-web destinations as ordinary text without inviting anyone", () => {
  const text =
    "javascript:alert(1) //outside.test /\\outside.test https://user:pass@outside.test/@sam x / y";
  expect(messageParts(text).some((part) => part.href !== undefined)).toBe(false);
  expect(mentions(text)).toEqual([]);
});

it("never turns a dotted name or an email fragment into the shorter person's handle", () => {
  const directory = { groups: [], people: [{ handle: "@dev", email: "dev@acme.com" }] };
  expect(outsideThread("@dev.reed can you check?", directory, [])).toEqual([]);
  expect(mentions("@dev.reed and @dev+work")).toEqual(["@dev.reed", "@dev+work"]);
  expect(mentions("Thanks @dev. Please ask @sam!")).toEqual(["@dev", "@sam"]);
  expect(mentions("Write to dev.reed@acme.com.")).toEqual([]);
});
