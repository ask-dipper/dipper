import { describe, expect, it } from "bun:test";
import { writeMessage } from "./message.ts";
import type { CheckResult } from "./schema.ts";
import type { AlertMessage } from "./scheduler.ts";

const alert: AlertMessage["alert"] = {
  id: "a",
  owner: "sam@acme.com",
  name: "Net revenue above 50k",
  note: "Check the Meta campaigns",
  channel: "email",
  app: "weekly-sales",
  state: "active",
};

const check: CheckResult = {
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
    const { text } = writeMessage(
      { kind: "still_true", alert, check, asOf: null },
      { timezone: "UTC" },
    );
    expect(text).not.toContain("Open");
  });

  it("keeps the note and coverage when personal values are withheld", () => {
    const message: AlertMessage = {
      kind: "triggered",
      alert,
      check: "withheld",
      asOf: "2026-11-18T05:00:00.000Z",
    };
    const { text } = writeMessage(message, setting);
    expect(text).toContain("Check the Meta campaigns");
    expect(text).toContain("Data as of Nov 18, 2026, 12:00 AM EST.");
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
