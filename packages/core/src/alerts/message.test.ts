import { describe, expect, it } from "bun:test";
import type { Column } from "../cube/schema.ts";
import { writeMessage } from "./message.ts";
import type { AlertMessage } from "./scheduler.ts";

const alert: AlertMessage["alert"] = {
  id: "a",
  owner: "sam@acme.com",
  name: "Net revenue above 50k",
  note: "Check the Meta campaigns",
  query: { measures: ["orders.net_revenue"] },
  sql: "SELECT true AS triggered",
  schedule: "0 9 * * *",
  channel: "email",
  options: {},
  app: "weekly-sales",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-18T01:00:00.000Z",
  updatedAt: "2026-11-18T01:00:00.000Z",
};

const check: NonNullable<AlertMessage["check"]> = {
  triggered: true,
  columns: [
    { name: "orders.net_revenue", title: "Net revenue", type: "number", format: "currency" },
    { name: "threshold", title: "threshold", type: "number" },
    { name: "triggered", title: "triggered", type: "boolean" },
  ],
  row: { "orders.net_revenue": 60_112, threshold: 50_000, triggered: true },
};

const setting = { timezone: "America/New_York", pagesUrl: "https://acme.dipper.example" };

describe("writeMessage", () => {
  it("writes the name, the note, the check's values, as of, and a link to the app", () => {
    const message = { kind: "triggered", alert, check, asOf: "2026-11-18T05:00:00.000Z" } as const;
    expect(writeMessage(message, setting)).toEqual({
      subject: "Alert: Net revenue above 50k",
      text: [
        'Your alert "Net revenue above 50k" is now true.',
        "Check the Meta campaigns",
        "Net revenue: $60,112\nThreshold: 50,000\nData as of Nov 18, 2026, 12:00 AM EST.",
        "Open the alert: https://acme.dipper.example/alerts/a\nOpen its app: https://acme.dipper.example/apps/weekly-sales",
      ].join("\n\n"),
    });
  });

  it("leaves out what it doesn't have: a note, as of, an app, an address", () => {
    const bare = { ...alert, note: null, app: null };
    const written = writeMessage({ kind: "cleared", alert: bare, check, asOf: null }, setting);
    expect(written).toEqual({
      subject: "Back to normal: Net revenue above 50k",
      text: [
        'Your alert "Net revenue above 50k" is back to normal: its check is no longer true.',
        "Net revenue: $60,112\nThreshold: 50,000",
        "Open the alert: https://acme.dipper.example/alerts/a",
      ].join("\n\n"),
    });
    const { text } = writeMessage({ kind: "still_true", alert, check }, { timezone: "UTC" });
    expect(text).not.toContain("Open");
  });

  it("sends no values of a check that reads personal data", () => {
    const row = { who: "Ada Lovelace", triggered: true };
    const columns: Column[] = [{ name: "who", title: "who", type: "string" }];
    const personal = { ...check, row, columns };
    const message: AlertMessage = { kind: "triggered", alert, check: personal, personal: true };
    const { text } = writeMessage(message, setting);
    expect(text).not.toContain("Ada");
    expect(text).toContain("The check reads personal data, so its values aren't sent.");
  });

  it("says why an alert is failing or was paused, without the owner's note", () => {
    const failing = writeMessage({ kind: "failing", alert, reason: "Cube failed (500)" }, setting);
    expect(failing.subject).toBe("Alert not running: Net revenue above 50k");
    expect(failing.text).toContain("Why: Cube failed (500)");
    expect(failing.text).not.toContain("Check the Meta campaigns");
    const paused = writeMessage(
      { kind: "paused", alert, reason: "Its owner can no longer see what it reads." },
      setting,
    );
    expect(paused.subject).toBe("Alert paused: Net revenue above 50k");
    expect(paused.text).toContain("Why: Its owner can no longer see what it reads.");
  });
});
