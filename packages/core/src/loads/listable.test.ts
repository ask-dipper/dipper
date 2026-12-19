import { describe, expect, it } from "bun:test";
import { listableLoads, placeOfLoad } from "./listable.ts";
import { NON_LOAD_JOBS } from "./pipelines-jobs.ts";

const SCHEDULE = { name: "s", title: "S", when: "Every hour", cron: "0 * * * *", on: false };

describe("placeOfLoad", () => {
  it("puts the dbt build in the Build models strip, scheduled or not", () => {
    expect(placeOfLoad({ name: "dbt_build", schedules: [] })).toBe("build");
    expect(placeOfLoad({ name: "dbt_build", schedules: [SCHEDULE] })).toBe("build");
  });

  it("uses job roles before schedule, dataset, partition and origin hints", () => {
    const job = { name: "custom", schedules: [] };
    expect(placeOfLoad({ ...job, jobRole: "build" })).toBe("build");
    expect(placeOfLoad({ ...job, jobRole: "load" })).toBe("source");
    const scheduled = { ...job, schedules: [SCHEDULE], dataset: "raw", byDay: true };
    expect(placeOfLoad({ ...scheduled, origin: "library", jobRole: "other" })).toBeUndefined();
  });

  it("puts a source's load in the sources table", () => {
    expect(placeOfLoad({ name: "shop_orders_load", origin: "library", schedules: [] })).toBe(
      "source",
    );
    expect(placeOfLoad({ name: "pipe_notes_load", origin: "pipe", schedules: [] })).toBe("source");
    expect(placeOfLoad({ name: "client_own_load", schedules: [SCHEDULE] })).toBe("source");
    expect(placeOfLoad({ name: "tagged_load", dataset: "raw_toy", schedules: [] })).toBe("source");
    expect(placeOfLoad({ name: "daily_load", byDay: true, schedules: [] })).toBe("source");
  });

  it.each(Object.keys(NON_LOAD_JOBS))("never lists %s, even with a schedule", (name) => {
    expect(placeOfLoad({ name, schedules: [] })).toBeUndefined();
    expect(placeOfLoad({ name, dataset: "raw", schedules: [SCHEDULE] })).toBeUndefined();
  });

  it.each([
    "bigquery_estimate_job",
    "lake_move_job",
    "lake_rollback",
    "warehouse_vacuum",
    "some_job_pipelines_adds_next_year",
  ])("never lists %s, a job Dipper hasn't named that loads no source", (name) => {
    expect(placeOfLoad({ name, schedules: [] })).toBeUndefined();
  });
});

describe("listableLoads", () => {
  it("keeps only the dbt build and source loads, in their order", () => {
    const loads = [
      { name: "bigquery_estimate", schedules: [] },
      { name: "dbt_build", schedules: [] },
      { name: "lake_move", schedules: [] },
      { name: "shop_orders_load", origin: "library" as const, schedules: [] },
      { name: "ops_cleanup", schedules: [] },
    ];
    expect(listableLoads(loads).map(({ name }) => name)).toEqual(["dbt_build", "shop_orders_load"]);
  });
});
