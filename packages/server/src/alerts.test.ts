import { resolve } from "node:path";
import type { AlertMessage } from "@dipper/core";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { channelsOf, emailChannel, startAlerts } from "./alerts.ts";
import { fakeClock, settle } from "../test/clock-harness.ts";
import type { Mail } from "./email.ts";
import { logLines, stopLogLines } from "../test/telemetry/log-harness.ts";

afterEach(stopLogLines);

/** A clock the test moves a minute at a time. */
function minuteClock() {
  const stopped = vi.fn();
  const { state, clock, tickAt } = fakeClock("2026-11-18T14:00:00.000Z", stopped);
  const minute = async () => {
    // Lets what a pass was waiting on finish.
    await settle();
    await tickAt(new Date(Date.parse(state.now) + 60_000).toISOString());
  };
  return { clock, minute, stopped };
}

describe("startAlerts", () => {
  it("makes a pass as it starts and each minute after, until stopped", async () => {
    const { clock, minute, stopped } = minuteClock();
    const pass = vi.fn(async () => Promise.resolve(0));
    const stop = startAlerts(pass, { clock });
    expect(pass).toHaveBeenCalledTimes(1);
    await minute();
    await minute();
    expect(pass).toHaveBeenCalledTimes(3);
    await stop();
    expect(stopped).toHaveBeenCalledTimes(1);
  });

  it("logs that the scheduler is running after a finished pass, at most every ten minutes", async () => {
    const lines = logLines();
    const { clock, minute } = minuteClock();
    const stop = startAlerts(async () => Promise.resolve(0), { clock, client: "acme" });
    for (let minutes = 0; minutes < 11; minutes += 1) {
      await minute();
    }
    await settle();
    await stop();
    const alive = lines.filter(({ event }) => event === "alert_scheduler_ran");
    expect(alive).toEqual([
      {
        level: "info",
        event: "alert_scheduler_ran",
        fields: { client: "acme", every_minutes: 10 },
      },
      {
        level: "info",
        event: "alert_scheduler_ran",
        fields: { client: "acme", every_minutes: 10 },
      },
    ]);
  });
});

const cube = { apiUrl: "http://localhost:1", secret: "test" };
const config = {
  repoDir: resolve("fixtures/client"),
  cube,
  publicUrl: "https://acme.dipper.example",
};

const message: AlertMessage = {
  kind: "triggered",
  alert: {
    id: "a",
    owner: "sam@acme.com",
    name: "Net revenue above 50k",
    note: null,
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
  },
  check: {
    triggered: true,
    columns: [{ name: "value", title: "value", type: "number" }],
    row: { value: 60_112, triggered: true },
  },
  asOf: "2026-11-18T05:00:00.000Z",
};

describe("the email channel", () => {
  it("sends the written message to the alert's owner, in the client's time zone", async () => {
    const mails: Mail[] = [];
    const channel = emailChannel(async (mail) => {
      mails.push(mail);
      return Promise.resolve();
    }, config);
    await channel(message);
    expect(mails).toEqual([
      {
        to: "sam@acme.com",
        subject: "Alert: Net revenue above 50k",
        text: [
          'Your alert "Net revenue above 50k" is now true.',
          "Value: 60,112\nData as of Nov 18, 2026, 12:00 AM EST.",
          "Open the alert: https://acme.dipper.example/alerts/a\nOpen its app: https://acme.dipper.example/apps/weekly-sales",
        ].join("\n\n"),
        what: "an alert's email",
      },
    ]);
  });

  it("rejects when the email can't be sent, so the run isn't recorded as sent", async () => {
    const channel = emailChannel(async () => Promise.reject(new Error("no")), config);
    expect((await rejectionOf(channel(message))).message).toMatch("no");
  });

  it("is there only where Postmark's token is set", () => {
    expect(channelsOf(config)).toEqual({});
    const auth = {
      secret: "s",
      databaseUrl: "postgres://localhost/dipper",
      email: { postmarkToken: "t", from: "Dipper <alerts@dipper.example>" },
    };
    expect(Object.keys(channelsOf({ ...config, auth }))).toEqual(["email"]);
  });
});
