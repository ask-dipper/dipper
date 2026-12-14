import type { LoadList } from "@dipper/core/browser";
import { describe, expect, it } from "bun:test";
import { entriesOf, startsOpen, summaryOf, titleInGroup, type Connector } from "./load-groups.ts";

type OneLoad = LoadList["loads"][number];

const SHOPIFY: Connector = { name: "shopify", title: "Shopify" };

function load(name: string, title: string, more: Partial<OneLoad> = {}): OneLoad {
  return { name, title, location: "ingestion", settings: [], schedules: [], ...more };
}

const schedule = (on: boolean, more: Partial<OneLoad["schedules"][number]> = {}) => ({
  name: "refresh_schedule",
  title: "Keep up to date",
  when: "Hourly",
  cron: "0 * * * *",
  on,
  ...more,
});

const shopify = (subject: string, more: Partial<OneLoad> = {}) =>
  load(`shopify_${subject}_load`, `Shopify ${subject}`, {
    origin: "library",
    connector: SHOPIFY,
    ...more,
  });

const ORDERS = shopify("orders", { schedules: [schedule(true)] });
const SESSIONS = shopify("sessions", { schedules: [schedule(false)] });
const PRODUCTS = shopify("products", { schedules: [schedule(true)] });
const BUILD = load("dbt_build", "Build models");
const SHEETS = load("google_sheets_load", "Google sheets", {
  origin: "library",
  connector: { name: "google_sheets", title: "Google sheets" },
});
const HELPDESK = load("pipe_helpdesk_load", "Helpdesk", { origin: "pipe" });
const KLAVIYO = load("klaviyo_load", "Klaviyo", { origin: "library" });

describe("entriesOf", () => {
  it("puts jobs that load no source first, then sources by name, a connector's loads grouped", () => {
    expect(entriesOf([SESSIONS, SHEETS, ORDERS, BUILD, KLAVIYO, HELPDESK, PRODUCTS])).toEqual([
      { kind: "load", load: BUILD },
      { kind: "load", load: SHEETS },
      { kind: "load", load: HELPDESK },
      { kind: "load", load: KLAVIYO },
      {
        kind: "group",
        group: {
          id: "shopify",
          connector: SHOPIFY,
          title: "Shopify",
          loads: [ORDERS, PRODUCTS, SESSIONS],
        },
      },
    ]);
  });

  it("groups connection-wide Sheets loads by connector when there is no per-tab connection field", () => {
    const connector = { name: "google_sheets", title: "Google Sheets" };
    const company = load("google_sheets_company_inputs_load", "Google Sheets Company Inputs", {
      origin: "library",
      connector,
    });
    const finance = load("google_sheets_finance_load", "Google Sheets Finance", {
      origin: "library",
      connector,
    });
    expect(entriesOf([finance, company])).toEqual([
      {
        kind: "group",
        group: {
          id: "google_sheets",
          title: "Google Sheets",
          connector,
          loads: [finance, company],
        },
      },
    ]);
  });

  it("groups per-table loads separately for each named connection", () => {
    const connector: Connector = { name: "google_sheets", title: "Google Sheets" };
    const company: Connector = { name: "company_inputs", title: "Company Inputs" };
    const finance: Connector = { name: "finance", title: "Finance" };
    const targets = load(
      "google_sheets_company_inputs_targets_load",
      "Google Sheets Company Inputs Targets",
      { origin: "library", connector, connection: company, schedules: [schedule(true)] },
    );
    const budgets = load(
      "google_sheets_company_inputs_budgets_load",
      "Google Sheets Company Inputs Budgets",
      { origin: "library", connector, connection: company, schedules: [schedule(false)] },
    );
    const actuals = load("google_sheets_finance_actuals_load", "Google Sheets Finance Actuals", {
      origin: "library",
      connector,
      connection: finance,
      schedules: [schedule(true)],
    });
    expect(entriesOf([budgets, actuals, targets])).toEqual([
      {
        kind: "group",
        group: {
          id: "google_sheets.company_inputs",
          connector,
          connection: company,
          title: "Google Sheets — Company Inputs",
          loads: [targets, budgets],
        },
      },
      { kind: "load", load: actuals },
    ]);
  });

  it("shows a connector with one load as that load alone", () => {
    expect(entriesOf([ORDERS])).toEqual([{ kind: "load", load: ORDERS }]);
  });
});

it("names a load in its group without the connector's (and connection's) name", () => {
  expect(titleInGroup(ORDERS, { connector: SHOPIFY })).toBe("Orders");
  expect(titleInGroup(BUILD, { connector: SHOPIFY })).toBe("Build models");
  const tab = load(
    "google_sheets_company_inputs_monthly_budget_load",
    "Google Sheets Company Inputs Monthly Budget",
  );
  expect(
    titleInGroup(tab, {
      connector: { name: "google_sheets", title: "Google Sheets" },
      connection: { name: "company_inputs", title: "Company Inputs" },
    }),
  ).toBe("Monthly Budget");
});

describe("summaryOf", () => {
  const ran = (status: "succeeded" | "failed" | "running", endedAt?: string) => ({
    id: `r-${status}-${endedAt ?? ""}`,
    status,
    startedAt: "2026-11-18T13:00:00.000Z",
    ...(endedAt === undefined ? {} : { endedAt }),
  });

  it("does not count a waiting audit as an active load", () => {
    const loads = [
      shopify("orders", {
        schedules: [schedule(false, { role: "refresh" }), schedule(true, { role: "daily_audit" })],
      }),
    ];
    expect(summaryOf({ loads, id: "shopify", connector: SHOPIFY, title: "Shopify" }).on).toBe(0);
  });

  it("counts the loads on, names the failed and running ones, and finds the soonest next run", () => {
    const group = {
      id: "shopify",
      connector: SHOPIFY,
      title: "Shopify",
      loads: [
        shopify("orders", {
          schedules: [
            schedule(true, {
              lastRun: ran("failed", "2026-11-18T13:01:00.000Z"),
              nextRunAt: "2026-11-18T15:00:00.000Z",
            }),
          ],
        }),
        shopify("products", {
          schedules: [schedule(true, { nextRunAt: "2026-11-18T14:30:00.000Z" })],
        }),
        shopify("sessions", { lastRun: ran("running") }),
        shopify("costs", {
          schedules: [schedule(false, { nextRunAt: "2026-11-18T14:00:00.000Z" })],
        }),
      ],
    };
    const summary = summaryOf(group);

    expect(summary.on).toBe(2);
    expect(summary.failed.map(({ title }) => title)).toEqual(["Shopify orders"]);
    expect(summary.running.map(({ title }) => title)).toEqual(["Shopify sessions"]);
    expect(summary.queued).toEqual([]);
    expect(summary.nextRunAt).toBe("2026-11-18T14:30:00.000Z");
    expect(startsOpen(group)).toBe(true);
  });

  it("does not treat an unrun, disabled or queued audit as a successful refresh", () => {
    const refresh = ran("succeeded", "2026-11-18T13:00:00Z");
    const group = {
      id: "shopify",
      connector: SHOPIFY,
      title: "Shopify",
      loads: [
        shopify("orders", {
          lastRun: refresh,
          schedules: [
            schedule(true, { role: "refresh", lastRun: refresh }),
            schedule(false, { role: "daily_audit" }),
            schedule(true, { role: "weekly_audit" }),
          ],
        }),
      ],
    };
    expect(summaryOf(group).latest).toBeUndefined();
    const queued = shopify("orders", {
      schedules: [schedule(true, { role: "weekly_audit", lastRun: { id: "q", status: "queued" } })],
    });
    expect(summaryOf({ ...group, loads: [queued] }).queued).toEqual([queued]);
  });

  it("gives the run that ended last, and starts closed, where nothing failed", () => {
    const latest = ran("succeeded", "2026-11-18T13:05:00.000Z");
    const group = {
      id: "shopify",
      connector: SHOPIFY,
      title: "Shopify",
      loads: [
        shopify("orders", { lastRun: ran("succeeded", "2026-11-18T13:01:00.000Z") }),
        shopify("products", { lastRun: latest }),
      ],
    };

    expect(summaryOf(group).latest).toEqual(latest);
    expect(startsOpen(group)).toBe(false);
  });
});
