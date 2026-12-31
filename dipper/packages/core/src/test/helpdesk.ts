// The made-up helpdesk as one of a client repo's MCP servers, with people who sign in to it.
import { expect } from "bun:test";
import type { Envelope } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { memoryMcpChoices } from "../mcp/choices.ts";
import { mcpAddresses } from "../mcp/oauth.ts";
import { mcpRecords } from "../mcp/records.ts";
import { liveMcpServers } from "../mcp/service.ts";
import { HELPDESK, Helpdesk, type HelpdeskOptions } from "./mcp.ts";
import { said, type Apis } from "./outside-apis.ts";

interface WithHelpdesk {
  readonly desk: Helpdesk;
  /** What a context needs to reach it. */
  readonly more: Partial<Context>;
  readonly run: Apis["run"];
  readonly signIn: (who: string) => Promise<void>;
}

/** Adds the helpdesk, which `run` then reaches for each person as themselves. */
export async function withHelpdesk(
  apis: Apis,
  given: Partial<Context> = {},
  options: HelpdeskOptions = {},
): Promise<WithHelpdesk> {
  const desk = new Helpdesk(options);
  const mcp = liveMcpServers({
    records: mcpRecords(memoryKeychain(), sealWith("a secret only this test uses, 32 chars")),
    fetch: desk.fetch,
    addresses: mcpAddresses("https://dipper.acme.com"),
  });
  const more = { mcp, mcpChoices: memoryMcpChoices(), ...given };
  const run = async (
    who: string,
    name: string,
    input: object,
    extra: Partial<Context> = {},
  ): Promise<Envelope> => apis.run(who, name, input, { ...more, ...extra });
  const signIn = async (who: string): Promise<void> => {
    const started = await run(who, "mcp.signin.start", { server: "helpdesk", page: "mcp" });
    const url = /"url":"([^"]+)"/u.exec(JSON.stringify(started))?.[1] ?? "";
    expect(said(await run(who, "mcp.signin.finish", desk.agree(url)))).toBe("It ran.");
  };
  const add = { server: "helpdesk", title: "Helpdesk", url: HELPDESK };
  expect(said(await run("omar", "mcp.server.add", add))).toBe("It ran.");
  return { desk, more, run, signIn };
}
