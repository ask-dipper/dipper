import { expect, test } from "bun:test";
import { NON_LOAD_JOB_NAMES, NON_LOAD_JOBS } from "./pipelines-jobs.ts";
import { connectorTitle, loadAbout, loadTitle, scheduleTitle, sensorTitle } from "./titles.ts";

test.each([
  ["shopify_orders_dlt_load", "Shopify Orders"],
  ["shop_orders_history", "Shop Orders History"],
  ["pipe_swagger_petstore_test_load", "Swagger Petstore Test"],
  ["ga4_events_dlt_load", "GA4 Events"],
  ["dbt_build", "Build models"],
  ["load", "Load"],
])("a job named %s reads %s", (job, title) => {
  expect(loadTitle(job)).toBe(title);
});

test.each([
  ["shopify_orders_dlt_lookback_schedule", "shopify_orders_dlt_load", "Nightly catch-up"],
  ["shopify_orders_daily_audit_schedule", "shopify_orders_dlt_load", "Daily audit"],
  ["klaviyo_weekly_audit_schedule", "klaviyo_load", "Weekly audit"],
  ["pipe_petstore_refresh_schedule", "pipe_petstore_load", "Keep up to date"],
  ["weekly_full_reload_schedule", "klaviyo_load", "Weekly full reload"],
  ["klaviyo_schedule", "klaviyo_load", "Schedule"],
])("a schedule named %s on %s reads %s", (schedule, job, title) => {
  expect(scheduleTitle(schedule, job)).toBe(title);
});

test("a sensor reads as what is left of its name without its job's", () => {
  expect(sensorTitle("dbt_build_after_loads", "dbt_build")).toBe("After loads");
  expect(sensorTitle("dbt_build_after_loads_sensor", "dbt_build")).toBe("After loads");
  expect(sensorTitle("nightly_sensor", "klaviyo_load")).toBe("Nightly");
});

test.each([
  [
    "dbt_build",
    "Build the client's dbt project: staging.",
    "Turns loaded data into the tables your numbers read.",
  ],
  ["pipe_petstore_load", "The client's own pipe petstore.", "A source added in this Dipper."],
  [
    "shop_orders_load",
    "Keep raw orders current: refresh from the cursor.",
    "Keep raw orders current.",
  ],
  ["shop_orders_load", undefined, undefined],
  ["google_sheets_load", "Load google_sheets", undefined],
  [
    "google_sheets_company_inputs_targets_load",
    "Load google_sheets.company_inputs.targets.",
    undefined,
  ],
])("the load %s with the description %s is about %s", (job, description, about) => {
  expect(loadAbout(job, description)).toBe(about);
});

test.each([["tiktok_ads", "TikTok Ads"]])("the connector %s reads %s", (connector, title) => {
  expect(connectorTitle(connector)).toBe(title);
});

test("every non-load Pipelines job has a people-facing title and is excluded from loads", () => {
  for (const [job, title] of Object.entries(NON_LOAD_JOBS)) {
    expect(NON_LOAD_JOB_NAMES.has(job)).toBe(true);
    expect(loadTitle(job)).toBe(title);
  }
});
