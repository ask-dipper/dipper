import { describe, expect, it } from "vitest";
import { personalMembers, refuseProbes, shown } from "./personal.ts";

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
    expect([...personalMembers(model, ["everyone", "finance"])]).toEqual(flagged);
  });

  it("lists none for a person with the pii scope, who sees them all", () => {
    expect([...personalMembers(model, ["everyone", "pii"])]).toEqual([]);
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

describe("shown", () => {
  const personal = new Set(flagged);

  it("masks a flagged member's value and leaves an empty one empty", () => {
    expect(shown("ada@example.invalid", "orders.customer_email", personal)).toBe("[hidden]");
    expect(shown(null, "orders.customer_email", personal)).toBeNull();
  });

  it("masks a flagged time dimension at any granularity", () => {
    expect(shown("2026-02-28T00:00:00.000", "orders.signed_up_at.day", personal)).toBe("[hidden]");
  });

  it("leaves other members' values alone", () => {
    expect(shown("web", "orders.channel", personal)).toBe("web");
    expect(shown(12, "orders.count", personal)).toBe(12);
  });
});
