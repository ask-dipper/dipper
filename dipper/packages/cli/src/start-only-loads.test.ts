// A developer on a Dagster that allows only starts (docs/dagster-conventions.md#a-start-only-connection).
import { afterEach, beforeEach, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  fixtureRepo,
  memoryStores,
  REFRESH,
  runCommand,
  startOnlyDagster,
} from "@dipper/core";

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

/** What a developer's command on this machine answers. */
async function run(command: string, input: unknown) {
  const config = {
    ...{ repoDir, dataDir, dagsterUrl: service.url },
    cube: { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" },
  };
  const stores = memoryStores(() => undefined, { testAudit: true });
  const context = await contextFor(
    config,
    "dev@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  return runCommand(command, input, context);
}

it("starts the job, and refuses a schedule change or cancel", async () => {
  expect(await run("load.start", { load: REFRESH.job })).toMatchObject({ ok: true });
  const refused = { ok: false, error: { code: "forbidden" } };
  const change = { load: REFRESH.job, schedule: REFRESH.schedule, on: false };
  expect(await run("load.schedule", change)).toMatchObject(refused);
  const id = "00000000-0000-4000-8000-000000000001";
  expect(await run("run.cancel", { run: id })).toMatchObject(refused);
  expect(service.mutations).toEqual(["Start"]);
});
