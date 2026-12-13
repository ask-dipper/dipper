import { describe, expect, it } from "bun:test";
import { cadenceInWords } from "./cadence.ts";
import {
  scheduleSettings,
  withCadence,
  withoutAuditSlot,
  withoutScheduleBlock,
  withoutTime,
  withTime,
} from "./client-yaml.ts";

const SETTING = "sources.shopify_orders.schedule.refresh";

const FILE = `# Acme's settings, read by the toolkit's images.
version: 1
client: acme
sources:
  shopify_orders:
    schedule:
      start: "2026-01-01T00:00:00Z"
      refresh: hourly # orders move all day
  meta_ads:
    schedule: {start: "2025-01-01T00:00:00-05:00", refresh: "daily"}
`;

describe("scheduleSettings", () => {
  it("reads nothing where the file doesn't set it, or there is no file", () => {
    expect(scheduleSettings(FILE).cadence("sources.klaviyo.schedule.refresh")).toBeUndefined();
    expect(scheduleSettings(undefined).cadence(SETTING)).toBeUndefined();
  });

  it("refuses a file that doesn't parse", () => {
    expect(() => scheduleSettings("sources: [")).toThrow(
      "client.yaml in the client repo doesn't parse.",
    );
  });
});

describe("withCadence", () => {
  it("changes only the value, leaving comments and every other line as they were", () => {
    expect(withCadence(FILE, SETTING, "daily")).toBe(
      FILE.replace("refresh: hourly # orders", "refresh: daily # orders"),
    );
  });

  it("refuses a setting the file doesn't have, since Dipper adds no schedule", () => {
    expect(() => withCadence(FILE, "sources.klaviyo.schedule.refresh", "daily")).toThrow(
      "client.yaml in the client repo doesn't set sources.klaviyo.schedule.refresh.",
    );
  });
});

it("says a cadence in words, whichever cadences Pipelines lists", () => {
  expect(
    ["every_5_minutes", "every_30_minutes", "hourly", "weekly", "monthly"].map(cadenceInWords),
  ).toEqual(["Every 5 minutes", "Every 30 minutes", "Hourly", "Weekly", "Monthly"]);
});

describe("withTime and withoutTime", () => {
  const settings = {
    cadence: "sources.shopify_orders.schedule.refresh",
    time: "sources.shopify_orders.schedule.at",
  };
  const ads = {
    cadence: "sources.meta_ads.schedule.refresh",
    time: "sources.meta_ads.schedule.at",
  };
  const timed = FILE.replace(
    "      refresh: hourly # orders move all day\n",
    '      refresh: hourly # orders move all day\n      at: "00:00"\n',
  );

  it("adds the time on the line after the cadence, quoted, in a block mapping", () => {
    expect(withTime(FILE, settings, "00:00")).toBe(timed);
    expect(scheduleSettings(timed).time(settings.time)).toBe("00:00");
  });

  it("replaces a time the file sets, and adds one to a flow mapping", () => {
    expect(withTime(timed, settings, "18:30")).toBe(timed.replace('"00:00"', '"18:30"'));
    expect(withTime(FILE, ads, "06:00")).toBe(
      FILE.replace('refresh: "daily"}', 'refresh: "daily", at: "06:00"}'),
    );
  });

  it("takes the time back out, leaving the file as it was before", () => {
    expect(withoutTime(timed, settings.time)).toBe(FILE);
    expect(withoutTime(withTime(FILE, ads, "06:00"), ads.time)).toBe(FILE);
    expect(withoutTime(FILE, settings.time)).toBe(FILE);
    const first = FILE.replace("{start:", '{at: "01:00", start:');
    expect(withoutTime(first, ads.time)).toBe(FILE);
  });

  it("refuses a schedule the file doesn't set a cadence for", () => {
    expect(() =>
      withTime(
        FILE,
        { cadence: "sources.klaviyo.schedule.refresh", time: "sources.klaviyo.schedule.at" },
        "00:00",
      ),
    ).toThrow("client.yaml in the client repo doesn't set sources.klaviyo.schedule.refresh.");
  });
});

describe("per-tab schedule overrides", () => {
  const SHEETS = `version: 1
client: acme
sources:
  google_sheets:
    company_inputs:
      schedule:
        refresh: daily
        at: "06:00"
      tables:
        targets:
          spreadsheet_id: sheet-1
          tab_id: 0
        budgets:
          spreadsheet_id: sheet-1
          tab_id: 1
          schedule:
            refresh: hourly
`;

  const TARGETS_REFRESH = "sources.google_sheets.company_inputs.tables.targets.schedule.refresh";
  const TARGETS_AT = "sources.google_sheets.company_inputs.tables.targets.schedule.at";
  const BUDGETS_REFRESH = "sources.google_sheets.company_inputs.tables.budgets.schedule.refresh";
  const BUDGETS_AT = "sources.google_sheets.company_inputs.tables.budgets.schedule.at";

  it("inherits the connection cadence and time when a tab omits its own schedule", () => {
    const settings = scheduleSettings(SHEETS);
    expect(settings.scalar(TARGETS_REFRESH)).toBeUndefined();
    expect(settings.cadence(TARGETS_REFRESH)).toBe("daily");
    expect(settings.time(TARGETS_AT)).toBe("06:00");
    expect(settings.cadence(BUDGETS_REFRESH)).toBe("hourly");
    expect(settings.time(BUDGETS_AT)).toBeUndefined();
  });

  it("writes a tab's own schedule block on override and can remove it on rollback", () => {
    const updated = withCadence(SHEETS, TARGETS_REFRESH, "hourly");
    const changed = scheduleSettings(updated);
    expect(changed.scalar(TARGETS_REFRESH)).toBeDefined();
    expect(changed.cadence(TARGETS_REFRESH)).toBe("hourly");
    expect(changed.cadence("sources.google_sheets.company_inputs.schedule.refresh")).toBe("daily");
    const rolledBack = withoutScheduleBlock(updated, TARGETS_REFRESH);
    const restored = scheduleSettings(rolledBack);
    expect(restored.scalar(TARGETS_REFRESH)).toBeUndefined();
    expect(restored.cadence(TARGETS_REFRESH)).toBe("daily");
  });

  it("writes a tab's schedule with inherited cadence when setting a time on an inherited tab", () => {
    const updated = withTime(SHEETS, { cadence: TARGETS_REFRESH, time: TARGETS_AT }, "08:30");
    const changed = scheduleSettings(updated);
    expect(changed.cadence(TARGETS_REFRESH)).toBe("daily");
    expect(changed.time(TARGETS_AT)).toBe("08:30");
  });
});

describe("audit time overrides and withoutAuditSlot", () => {
  const dailyAudit = {
    cadence: "sources.shopify_orders.schedule.refresh",
    time: "sources.shopify_orders.schedule.audits.daily.at",
  };
  const weeklyAudit = {
    cadence: "sources.shopify_orders.schedule.refresh",
    time: "sources.shopify_orders.schedule.audits.weekly.at",
  };
  const adsDailyAudit = {
    cadence: "sources.meta_ads.schedule.refresh",
    time: "sources.meta_ads.schedule.audits.daily.at",
  };

  it("adds, reads, updates, and prunes nested audit times in a block mapping", () => {
    const added = withTime(FILE, dailyAudit, "04:00");
    expect(added).toBe(
      FILE.replace(
        "      refresh: hourly # orders move all day\n",
        '      refresh: hourly # orders move all day\n      audits:\n        daily:\n          at: "04:00"\n',
      ),
    );
    expect(scheduleSettings(added).time(dailyAudit.time)).toBe("04:00");
    const updated = withTime(added, dailyAudit, "05:30");
    expect(scheduleSettings(updated).time(dailyAudit.time)).toBe("05:30");

    const withBoth = withTime(added, weeklyAudit, "02:15");
    expect(scheduleSettings(withBoth).time(weeklyAudit.time)).toBe("02:15");
    expect(withoutTime(withBoth, dailyAudit.time)).toBe(
      FILE.replace(
        "      refresh: hourly # orders move all day\n",
        '      refresh: hourly # orders move all day\n      audits:\n        weekly:\n          at: "02:15"\n',
      ),
    );
    expect(withoutTime(added, dailyAudit.time)).toBe(FILE);
  });

  it("handles flow mappings and empty audit containers without disturbing other keys", () => {
    const flowAdded = withTime(FILE, adsDailyAudit, "04:15");
    expect(flowAdded).toBe(
      FILE.replace('refresh: "daily"}', 'refresh: "daily", audits: {daily: {at: "04:15"}}}'),
    );
    expect(withoutAuditSlot(flowAdded, "sources.meta_ads.schedule", "daily")).toBe(FILE);

    const emptySlot = `version: 1
client: acme
sources:
  klaviyo:
    schedule:
      refresh: hourly
      audits: {weekly: {}}
`;
    const filled = withTime(
      emptySlot,
      {
        cadence: "sources.klaviyo.schedule.refresh",
        time: "sources.klaviyo.schedule.audits.weekly.at",
      },
      "02:00",
    );
    expect(scheduleSettings(filled).time("sources.klaviyo.schedule.audits.weekly.at")).toBe(
      "02:00",
    );
  });
});
