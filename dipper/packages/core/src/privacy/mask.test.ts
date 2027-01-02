import { describe, expect, it } from "bun:test";
import { maskContacts } from "./mask.ts";

describe("maskContacts", () => {
  it.each([
    "555-123-4567",
    "555.123.4567",
    "(555) 123-4567",
    "+1 (555) 123-4567",
    "+15551234567",
    "+44 20 7946 0958",
  ])("masks the phone number %s", (phone) => {
    expect(maskContacts(`Call ${phone}.`)).toBe("Call [phone].");
  });

  it.each([
    "2026-11-18",
    "5551234567",
    "gid://shopify/Order/5551234567",
    "12345678-1234-1234-1234-123456789012",
    "order-1001",
  ])("leaves %s alone", (value) => {
    expect(maskContacts(value)).toBe(value);
  });
});

it("finds adjacent and repeated addresses without reusing a previous match", () => {
  const keep = new Set(["a@b.co"]);
  expect(maskContacts("A@B.CO123@next.test", keep)).toBe("A@B.CO[email]");
  expect(maskContacts("a@b.co@c.de and @host.test@other.test")).toBe("[email]@c.de and @[email]");
  expect(maskContacts("a@b.co+12345678 c@example.org")).toBe("[email][phone] [email]");
  expect(maskContacts("a@@b.co, x@y.z, éa@b.co, <a@c.co.uk>")).toBe(
    "a@@b.co, x@y.z, [email], <[email]>",
  );
});

it.each(["rené@acme.com", "zoë.müller@müller.de", "иван@почта.рф", "rene\u0301@acme.com"])(
  "masks all of %s",
  (email) => {
    expect(maskContacts(`Ask ${email}, or 联系sam@acme.com谢谢`)).toBe(
      "Ask [email], or 联系[email]谢谢",
    );
  },
);

it("masks the names an object gives its values, and keeps every value", () => {
  const spent = { "ana@shop.test": 1, "bo@shop.test": 2, "+15551234567": 3, "sam@acme.com": 4 };
  expect(maskContacts({ spent }, new Set(["sam@acme.com"]))).toEqual({
    spent: { "[email]": 1, "[email] 2": 2, "[phone]": 3, "sam@acme.com": 4 },
  });
});

it("keeps every value when a name already reads like a masked one", () => {
  const spent = { "ana@shop.test": 1, "bo@shop.test": 2, "cy@shop.test 2": 3, "[email]": 4 };
  expect(maskContacts(spent)).toEqual({
    "[email] 2": 1,
    "[email] 3": 2,
    "[email] 2 2": 3,
    "[email]": 4,
  });
});

it("handles long identifiers with and without a trailing address and the shortest phone", () => {
  const id = "x".repeat(10_000);
  expect(maskContacts(id)).toBe(id);
  expect(maskContacts(`${id}@invalid`)).toBe(`${id}@invalid`);
  expect(maskContacts(`${id}@invalid ${id}@shop.example +12345678`)).toBe(
    `${id}@invalid [email] [phone]`,
  );
});

it("takes an independent snapshot of own string keys, including __proto__", () => {
  const source = {
    ["__proto__"]: { address: "sam@example.test" },
    constructor: "555-123-4567",
    data: [{ label: "unchanged" }],
    [Symbol("private")]: "contact@example.test",
  };
  const snapshot = maskContacts(source);
  source.data[0] = { label: "after@example.test" };
  expect(snapshot).toStrictEqual({
    ["__proto__"]: { address: "[email]" },
    constructor: "[phone]",
    data: [{ label: "unchanged" }],
  });
  expect(source).toMatchObject({ ["__proto__"]: { address: "sam@example.test" } });
});
