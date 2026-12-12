import { describe, expect, it } from "bun:test";
import { maskContacts } from "./mask.ts";

describe("maskContacts", () => {
  it("masks email addresses inside any string", () => {
    expect(maskContacts("Ask sam.lee+orders@acme.co.uk today")).toBe("Ask [email] today");
    expect(maskContacts("maya@acme.com,sam@acme.com")).toBe("[email],[email]");
  });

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

  it("leaves the emails it is told to keep, whatever their case, and masks the rest", () => {
    const keep = new Set(["sam@acme.com"]);
    expect(maskContacts("Sam@Acme.com shared it with jo@shopper.example", keep)).toBe(
      "Sam@Acme.com shared it with [email]",
    );
    expect(maskContacts({ people: ["sam@acme.com", "jo@shopper.example"] }, keep)).toEqual({
      people: ["sam@acme.com", "[email]"],
    });
  });

  it("masks strings anywhere in a result, and leaves keys, numbers, and nulls alone", () => {
    const result = {
      columns: [{ name: "customers.email", title: "Email" }],
      rows: [{ "customers.email": "sam@acme.com", "orders.count": 5551234567, note: null }],
    };
    expect(maskContacts(result)).toEqual({
      columns: [{ name: "customers.email", title: "Email" }],
      rows: [{ "customers.email": "[email]", "orders.count": 5551234567, note: null }],
    });
  });
});
