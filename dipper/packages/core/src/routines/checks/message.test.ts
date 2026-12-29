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

it("labels customer_id the same in an alert's message as in a table", () => {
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
        columns: [column, short],
        row: { customer_id: "c_42", "orders.net_revenue": 1250 },
      },
    },
    { timezone: "America/New_York" },
  );
  expect(columnLabel(column)).toBe("Customer ID");
  expect(text).toContain(`${columnLabel(column)}: c_42`);
  expect(text).toContain(`${columnLabel(short)}: $1,250`);
});
