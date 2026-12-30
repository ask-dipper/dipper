// Why a request failed, over HTTP, in words that fit each person's level
// (concept/chat.md#how-technical-it-talks).
import { afterEach, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";

afterEach(closeServers);

it("says a missing Dagster plainly to a viewer and exactly to a developer", async () => {
  const { port } = await startTestServer({}, testConfig());
  const asked = async (person: string): Promise<unknown> => {
    const reply = await call(port, `/api/commands/load.list?as=${person}`, { body: {} });
    return JSON.parse(reply.body);
  };
  const failed = (message: string) => ({ ok: false, error: { code: "not_set_up", message } });
  expect(await asked("sam@acme.com")).toEqual(
    failed("Dipper isn't set up to bring data in here. Whoever hosts Dipper can set this up."),
  );
  expect(await asked("dev@acme.com")).toEqual(
    failed("Loads aren't set up here. Set DIPPER_DAGSTER_URL."),
  );
});
