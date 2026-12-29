import { columnLabel, type Column } from "@dipper/contracts";
import { expect, it } from "bun:test";
import { writeMessage } from "./message.ts";

const ALERT = {
  id: "a1",
  owner: "sam@acme.com",
  name: "High refund customer",
  state: "active" as const,
  note: null,
  channel: "inbox" as const,
  app: null,
};

it("labels raw alert fields and keeps a chosen title", () => {
  const column: Column = { name: "customer_id", title: "customer_id", type: "string" };
  const short: Column = {
    name: "orders.net_revenue",
    title: "Orders Net revenue",
    shortTitle: "Net revenue",
    type: "number",
    format: "currency",
  };
  const { text } = writeMessage(
    {
      kind: "triggered",
      alert: ALERT,
      asOf: null,
      check: {
        triggered: true,
        columns: [column, short, { name: "threshold", title: "threshold", type: "number" }],
        row: { customer_id: "c_42", "orders.net_revenue": 1250, threshold: 125 },
      },
    },
    { timezone: "America/New_York" },
  );
  expect(columnLabel(column)).toBe("Customer ID");
  expect(text).toContain(`${columnLabel(column)}: c_42`);
  expect(text).toContain(`${columnLabel(short)}: $1,250`);
  expect(text).toContain("\nThreshold: 125");
});
