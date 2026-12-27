// `dipper` on a Dagster that allows only starts (docs/dagster-conventions.md#a-start-only-connection).
import { afterEach, beforeEach, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureRepo, REFRESH, startOnlyDagster } from "@dipper/core";
import { main } from "./cli.ts";

type Service = Awaited<ReturnType<typeof startOnlyDagster>>;

let service: Service;
let repoDir: string;
let dataDir: string;

beforeEach(async () => {
  service = await startOnlyDagster();
  repoDir = await fixtureRepo();
  dataDir = await mkdtemp(join(tmpdir(), "start-only-"));
});
afterEach(async () => {
  service.close();
  await rm(dataDir, { recursive: true, force: true });
  await rm(repoDir, { recursive: true, force: true });
});

/** What `dipper --as dev@acme.com <command> '<input>'` exits with and prints. */
async function dipper(command: string, input: unknown) {
  const printed: string[] = [];
  const say = (text: string) => {
    printed.push(text);
  };
  const env = {
    DIPPER_REPO: repoDir,
    DIPPER_DATA_DIR: dataDir,
    DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
    DIPPER_CUBE_SECRET: "test",
    DIPPER_DAGSTER_URL: service.url,
  };
  const code = await main(["--as", "dev@acme.com", command, JSON.stringify(input)], {
    env,
    out: say,
    err: say,
  });
  const reply: unknown = JSON.parse(printed.join("\n"));
  return { code, reply };
}

it("starts the job, and refuses a schedule change or cancel", async () => {
  expect(await dipper("load.start", { load: REFRESH.job })).toMatchObject({
    code: 0,
    reply: { ok: true },
  });
  const refused = { code: 1, reply: { ok: false, error: { code: "forbidden" } } };
  const change = { load: REFRESH.job, schedule: REFRESH.schedule, on: false };
  expect(await dipper("load.schedule", change)).toMatchObject(refused);
  const run = "00000000-0000-4000-8000-000000000001";
  expect(await dipper("run.cancel", { run })).toMatchObject(refused);
  expect(service.mutations).toEqual(["Start"]);
});
