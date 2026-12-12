// What the web server opens the chat's agent with: each person's command context as commands on
// the web get it, with the drafts and the stores, and AI usage alerts in the server's log.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryStores } from "@dipper/core";
import { afterEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { chatAgentOptions } from "./chat-agent.ts";
import { repoDir, testConfig } from "../test/server-harness.ts";
import { addLogSink, type LogLine } from "./telemetry/log.ts";

const { cube } = testConfig();

let stop = (): void => undefined;

afterEach(() => {
  stop();
});

describe("the chat's agent", () => {
  it("runs commands as the person on the chat surface, with the drafts and the stores", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dipper-chat-agent-"));
    const stores = memoryStores(() => undefined);
    const { contextOf, ledger, routines } = chatAgentOptions({ repoDir, cube, dataDir }, stores);
    const context = await contextOf("sam@acme.com");
    expect(context.surface).toEqual({ name: "chat" });
    expect(context.person.email).toBe("sam@acme.com");
    expect(context.drafts).toBeDefined();
    expect(context.usage).toBe(stores.usage);
    expect(context.pins).toBe(stores.pins);
    expect(context.ledger).toBe(stores.ledger);
    expect(context.routines).toBe(stores.routines);
    expect(ledger).toBe(stores.ledger);
    expect(routines).toBe(stores.routines);
    expect(context.web).toBeUndefined();
  });

  it("hands commands sign-in's tokens, so a person taken off in chat loses theirs", async () => {
    const tokens = {
      create: async () => Promise.reject(new Error("unused")),
      list: async () => Promise.resolve([]),
      revoke: async () => Promise.resolve(false),
      revokeAll: async () => Promise.resolve(0),
    };
    const { contextOf } = chatAgentOptions(
      { repoDir, cube },
      memoryStores(() => undefined),
      tokens,
    );
    expect((await contextOf("sam@acme.com")).tokens).toBe(tokens);
  });

  it("reads web pages only through the stack's outbound proxy", async () => {
    // Nothing listens on port 1, so the read fails at the proxy instead of reaching the page.
    const config = { repoDir, cube, outboundProxyUrl: "http://127.0.0.1:1" };
    const { contextOf } = chatAgentOptions(
      config,
      memoryStores(() => undefined),
    );
    const { web } = await contextOf("sam@acme.com");
    if (web === undefined) {
      throw new Error("Missing the configured web reader.");
    }
    expect((await rejectionOf(web.read("http://127.0.0.1/"))).message).toMatch(
      "Dipper's outbound proxy isn't running, so it can't read web pages.",
    );
  });

  it("logs a failure in the agent's background work by its class, and reports it", () => {
    const lines: LogLine[] = [];
    stop = addLogSink((line) => lines.push(line));
    const { onError } = chatAgentOptions(
      { repoDir, cube },
      memoryStores(() => undefined),
    );
    onError(new TypeError("sam@acme.com isn't listed in access.yaml."));
    expect(lines).toEqual([
      { level: "error", event: "agent_background_failed", fields: { error: "TypeError" } },
    ]);
  });
});
