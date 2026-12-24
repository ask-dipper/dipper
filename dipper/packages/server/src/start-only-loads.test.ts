// The web app's command route on a Dagster that allows only starts
// (docs/dagster-conventions.md#a-start-only-connection): a direct request gets no more than the app.
import { afterEach, beforeEach, expect, it } from "bun:test";
import { REFRESH, startOnlyDagster } from "@dipper/core";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";

type Service = Awaited<ReturnType<typeof startOnlyDagster>>;

let service: Service;
let port: number;

beforeEach(async () => {
  service = await startOnlyDagster();
  ({ port } = await startTestServer({}, testConfig({ dagsterUrl: service.url })));
});
afterEach(async () => {
  await closeServers();
  service.close();
});

async function send(command: string, body: unknown): Promise<unknown> {
  const reply = await call(port, `/api/commands/${command}?as=dev@acme.com`, { body });
  return JSON.parse(reply.body);
}

it("starts the job, and refuses a direct schedule change or cancel", async () => {
  expect(await send("load.start", { load: REFRESH.job })).toMatchObject({ ok: true });
  const runs = await send("run.list", {});
  expect(runs).toMatchObject({ ok: true, result: { runs: [{ cancelable: false }] } });

  const change = { load: REFRESH.job, schedule: REFRESH.schedule, on: false };
  expect(await send("load.schedule", change)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  const run = "00000000-0000-4000-8000-000000000001";
  expect(await send("run.cancel", { run })).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(service.mutations).toEqual(["Start"]);
});
