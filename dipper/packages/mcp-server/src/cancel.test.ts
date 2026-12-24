// A host that cancels a call ends its request: a read stops, and a change that has begun finishes.
import { setTimeout as delay } from "node:timers/promises";
import { callLine, doneLine, fakeSandbox, fixtureRepo } from "@dipper/core";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { call, closeServers, dataDir, listen } from "./mcp-harness.ts";

/** One script's run: when it has begun, when it may go on, and the reply it then hears. */
const newRun = () => ({
  began: Promise.withResolvers<true>(),
  goOn: Promise.withResolvers<true>(),
  heard: Promise.withResolvers<string | undefined>(),
});
let current = newRun();

const sandbox = fakeSandbox(async (run) => {
  const { began, goOn, heard } = current;
  await run.read();
  began.resolve(true);
  await goOn.promise;
  run.write(callLine("app.list"));
  heard.resolve(await run.read());
  run.write(doneLine({ answer: "Done." }));
});

let port = 0;

beforeAll(async () => {
  const cube = { apiUrl: "http://127.0.0.1:1", secret: "test" };
  const config = { repoDir: await fixtureRepo(), dataDir: await dataDir(), cube };
  port = await listen(config, undefined, sandbox);
});

afterAll(closeServers);

/** Starts a script with the tool, and drops the request once it runs. */
async function dropped(name: string): Promise<ReturnType<typeof newRun>> {
  current = newRun();
  const host = new AbortController();
  const params = { name, arguments: { code: "pass" } };
  const reply = call(port, "/mcp?as=maya@acme.com", "tools/call", params, { signal: host.signal });
  await current.began.promise;
  host.abort();
  expect((await rejectionOf(reply)).name).toBe("AbortError");
  return current;
}

it("stops a read's script when the host drops the request", async () => {
  const { goOn, heard } = await dropped("run_read_command");
  for (let waited = 0; sandbox.stops === 0 && waited < 2000; waited += 20) {
    await delay(20);
  }
  expect(sandbox.stops).toBe(1);
  goOn.resolve(true);
  expect(await heard.promise).toBeUndefined();
});

it("lets a script that may change things finish", async () => {
  const { goOn, heard } = await dropped("run_write_command");
  await delay(100);
  goOn.resolve(true);
  expect(await heard.promise).toContain('"ok":true');
});
