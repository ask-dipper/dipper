// The work a server does by itself has what its owner's own calls have, so a routine works on its
// schedule as it did when they tried it.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, spyOn } from "bun:test";
import Type from "typebox";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { mcpAddresses } from "../mcp/oauth.ts";
import { mcpRecords } from "../mcp/records.ts";
import { liveMcpServers } from "../mcp/service.ts";
import { HELPDESK, Helpdesk } from "../test/mcp.ts";
import { memoryStores } from "../stores.ts";
import { drain } from "../kernel/steps.ts";
import { startDue } from "../routines/due.ts";
import { answer } from "../test/result.ts";
import { ADS, outsideApis } from "../test/outside-apis.ts";
import { RoutineView } from "../routines/schema.ts";
import { kernelOf } from "./kernel.ts";

it.each(["connection.list", "mcp.list"])(
  "has what %s needs from a routine nobody started",
  async (command) => {
    const apis = await outsideApis();
    await apis.run("omar", "connection.save", ADS);
    const mcp = liveMcpServers({
      records: mcpRecords(memoryKeychain(), sealWith("a secret only this test uses, 32 chars")),
      fetch: new Helpdesk({}).fetch,
      addresses: mcpAddresses("https://dipper.acme.com"),
    });
    const server = { server: "helpdesk", title: "Helpdesk", url: HELPDESK };
    answer(Type.Object({}), await apis.run("omar", "mcp.server.add", server, { mcp }));
    const stores = memoryStores((error) => {
      throw error;
    });
    const routine = {
      ...{ name: "Which APIs", schedule: "0 * * * *" },
      task: { name: `command:${command}`, input: {} },
    };
    const { id } = answer(RoutineView, await apis.run("omar", "routine.create", routine, stores));
    const { repoDir, cube, timezone } = apis.as("omar");
    const settings = `timezone: ${timezone}\nweek_start: monday\n`;
    await writeFile(join(repoDir, "dipper.config.yaml"), settings);
    const report = (_pass: unknown, error: unknown): never => {
      throw error;
    };
    const status = spyOn(mcp, "status");
    let at = new Date("2026-11-18T15:00:30.000Z").getTime();
    const kernel = kernelOf(
      {
        config: { repoDir, cube },
        stores,
        services: { report, connections: apis.connections(), mcp },
      },
      () => new Date(at),
    );
    const due = { kernel, store: stores.routines, timezone, chat: false };
    await startDue({ ...due, report: (error) => report("routines", error) });
    await drain(kernel);
    // It looks again half a minute later for how its command went.
    at += 30_000;
    await drain(kernel);
    expect(await stores.routines.get(id)).toMatchObject({ lastRun: { outcome: "ran" } });
    // Without the servers, mcp.list still answers, and says none can be reached.
    expect(status).toHaveBeenCalledTimes(command === "mcp.list" ? 1 : 0);
  },
);
