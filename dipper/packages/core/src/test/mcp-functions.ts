// A client repo with a made-up helpdesk's MCP server and a saved function that uses it, for tests of
// functions that call MCP tools. A stand-in plays the sandbox, so nothing real is ever asked.
import { expect } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import type { Envelope } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { returnedFixture } from "../functions/fixtures.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { memoryMcpChoices } from "../mcp/choices.ts";
import { mcpAddresses } from "../mcp/oauth.ts";
import { mcpRecords } from "../mcp/records.ts";
import { liveMcpServers } from "../mcp/service.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { HELPDESK, Helpdesk, type HelpdeskOptions } from "./mcp.ts";
import { CHAT, outsideApis, said } from "./outside-apis.ts";

interface World {
  /** What the function asks for, and what it was told of each. */
  calls: object[];
  told: string[];
  /** The command it asks with: mcp.read, or mcp.change. */
  asks: string;
}

type Run = (
  who: string,
  name: string,
  input: object,
  extra?: Partial<Context>,
) => Promise<Envelope>;

interface McpFunctions extends Omit<Awaited<ReturnType<typeof outsideApis>>, "run" | "world"> {
  readonly desk: Helpdesk;
  readonly world: World;
  readonly more: Partial<Context>;
  readonly run: Run;
  readonly signIn: (who: string) => Promise<void>;
  readonly tickets: (who: string, surface?: Surface, draft?: boolean) => Promise<Envelope>;
}

export const TICKETS = `"""Tickets about late orders."""
import dipper

def run():
    return dipper.mcp("helpdesk").call("search_tickets", {"query": "late"}).json()
`;
export const NAME = "workspace.tickets";
export const SEARCH = { server: "helpdesk", tool: "search_tickets", arguments: { query: "late" } };

export async function mcpFunctions(options: HelpdeskOptions = {}): Promise<McpFunctions> {
  const apis = await outsideApis();
  const desk = new Helpdesk(options);
  const mcp = liveMcpServers({
    records: mcpRecords(memoryKeychain(), sealWith("a secret only this test uses, 32 chars")),
    fetch: desk.fetch,
    addresses: mcpAddresses("https://dipper.acme.com"),
  });
  const world: World = { calls: [SEARCH], told: [], asks: "mcp.read" };
  const sandbox = fakeSandbox(async (side) => {
    if (!((await side.read()) ?? "").includes('"check":true')) {
      for (const each of world.calls) {
        side.write(callLine(world.asks, each));
        world.told.push((await side.read()) ?? "");
      }
    }
    side.write(doneLine({ answer: JSON.stringify(returnedFixture()) }));
  });
  const more = { mcp, mcpChoices: memoryMcpChoices(), sandbox };
  const run = async (who: string, name: string, input: object, extra: Partial<Context> = {}) =>
    apis.run(who, name, input, { ...more, ...extra });
  const signIn = async (who: string) => {
    const started = await run(who, "mcp.signin.start", { server: "helpdesk", page: "mcp" });
    const url = /"url":"([^"]+)"/u.exec(JSON.stringify(started))?.[1] ?? "";
    expect(said(await run(who, "mcp.signin.finish", desk.agree(url)))).toBe("It ran.");
  };
  const add = { server: "helpdesk", title: "Helpdesk", url: HELPDESK };
  expect(said(await run("omar", "mcp.server.add", add))).toBe("It ran.");
  await apis.publish("tickets", TICKETS);
  const tickets = async (who: string, surface: Surface = CHAT, draft = false) =>
    run(who, "function.run", { name: NAME, draft }, { surface });
  return { ...apis, desk, world, more, run, signIn, tickets };
}
