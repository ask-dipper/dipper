// dagster.job.list, dagster.sensor.list, and dagster.asset.list: what Dagster lists, for developers.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import { dagsterReads } from "../dagster/client.ts";
import { startFakeDagster, type FakeDagster } from "../dagster/fake.ts";
import assets from "../dagster/fixtures/overview-assets.json" with { type: "json" };
import jobs from "../dagster/fixtures/overview-jobs.json" with { type: "json" };
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const OMAR = "omar@acme.com"; // a developer
const LI = "li@acme.com"; // an editor

let repoDir: string;
let dagster: FakeDagster;

beforeEach(async () => {
  repoDir = await clientRepo(false);
  dagster = await startFakeDagster();
});

afterEach(() => {
  dagster.close();
});

const as = (email: string): Context => ({
  ...contextIn(repoDir, email, CUBE),
  dagster: dagsterReads(dagster.url),
});

describe("dagster.job.list", () => {
  it("lists jobs load.list leaves out, with what starts them", async () => {
    dagster.replies.push({ body: jobs });
    const listed = await runCommand("dagster.job.list", {}, as(OMAR));
    expect(listed).toMatchObject({
      ok: true,
      result: [
        { name: "dbt_build", startable: false, sensors: ["dbt_build_after_loads"] },
        { name: "pipe_helpdesk_load", startable: true, schedules: [{ on: false }] },
      ],
    });
  });

  it("is for developers, and says so where there is no Dagster", async () => {
    const refused = await runCommand("dagster.job.list", {}, as(LI));
    expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
    const unset = await runCommand("dagster.job.list", {}, contextIn(repoDir, OMAR, CUBE));
    expect(unset).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(dagster.received).toEqual([]);
  });
});

describe("dagster.sensor.list", () => {
  it("lists the sensors with how their last look went", async () => {
    dagster.replies.push({ body: jobs });
    const listed = await runCommand("dagster.sensor.list", {}, as(OMAR));
    expect(listed).toMatchObject({
      ok: true,
      result: [
        { name: "dbt_build_after_loads", on: true, starts: ["dbt_build"] },
        { name: "slack_on_failure", lastTick: { status: "skipped" } },
      ],
    });
  });
});

describe("dagster.asset.list", () => {
  it("narrows to the assets a job builds", async () => {
    dagster.replies.push({ body: assets });
    const listed = await runCommand("dagster.asset.list", { job: "pipe_helpdesk_load" }, as(OMAR));
    expect(listed).toMatchObject({
      ok: true,
      result: [{ key: "raw/helpdesk/pipe_helpdesk_raw", last: { details: { rows: "250" } } }],
    });
    expect(listed.ok && listed.result).toHaveLength(1);
  });
});
