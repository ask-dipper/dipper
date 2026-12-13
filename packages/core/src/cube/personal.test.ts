import { describe, expect, it } from "bun:test";
import { displayFor, maskedMembers, personalMembers, refuseProbes } from "./personal.ts";

const model = {
  cubes: [
    {
      measures: [{ name: "orders.count" }, { name: "orders.last_email", meta: { pii: true } }],
      dimensions: [
        { name: "orders.customer_email", meta: { pii: true, aliases: ["email"] } },
        { name: "orders.channel", meta: { pii: false } },
        { name: "orders.note", meta: { pii: "yes" } },
        { name: "orders.signed_up_at", meta: { pii: true } },
      ],
    },
  ],
};
const flagged = ["orders.last_email", "orders.customer_email", "orders.signed_up_at"];

describe("personalMembers", () => {
  it("lists the measures and dimensions flagged exactly true", () => {
    expect([...personalMembers(model)]).toEqual(flagged);
  });

  it("masks all flagged members without pii and keeps their flags even when a person holds pii", () => {
    expect([...maskedMembers(model, undefined)]).toEqual(flagged);
    expect([...maskedMembers(model, ["everyone", "finance"])]).toEqual(flagged);
    expect([...maskedMembers(model, ["everyone", "pii"])]).toEqual([]);
    expect([...personalMembers(model)]).toEqual(flagged);
  });
});

describe("refuseProbes", () => {
  const personal = new Set(flagged);

  it("lets a query filter or sort by members that aren't personal data", () => {
    expect(() => {
      refuseProbes(["orders.channel", "orders.count"], personal);
    }).not.toThrow();
  });

  it("refuses one flagged member, naming it once", () => {
    expect(() => {
      refuseProbes(["orders.customer_email", "orders.customer_email"], personal);
    }).toThrow(
      "You can't filter or sort by orders.customer_email. It is personal data, which only people with the pii scope see.",
    );
  });

  it("refuses several flagged members together", () => {
    expect(() => {
      refuseProbes(["orders.customer_email", "orders.last_email"], personal);
    }).toThrow(
      "You can't filter or sort by orders.customer_email, orders.last_email. They are personal data, which only people with the pii scope see.",
    );
  });
});

describe("displayFor", () => {
  const personal = new Set(flagged);

  it("masks a flagged member's value and leaves an empty one empty", () => {
    const email = displayFor("orders.customer_email", personal);
    expect(email("ada@example.invalid")).toBe("[hidden]");
    expect(email(null)).toBeNull();
  });

  it("masks a flagged time dimension at any granularity", () => {
    const day = displayFor("orders.signed_up_at.day", personal);
    expect(day("2026-02-28T00:00:00.000")).toBe("[hidden]");
  });

  it("leaves other members' values alone", () => {
    expect(displayFor("orders.channel", personal)("web")).toBe("web");
    expect(displayFor("orders.count", personal)(12)).toBe(12);
  });
});
