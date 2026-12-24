// What the server's log tells whoever hosts Dipper about their AI keys
// (concept/models-and-usage.md#caps).
import { openMcpServers } from "@dipper/core";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { portsOf } from "./agent-ports.ts";
import { chatAgentOptions, warnNoHostLimit } from "./chat-agent.ts";
import { servicesFor } from "./services.ts";
import { memoryOnly } from "./usage.ts";

const lines: string[] = [];
let written: { readonly mockRestore: () => void };
beforeEach(() => {
  lines.length = 0;
  written = spyOn(process.stderr, "write").mockImplementation((text) => {
    lines.push(String(text));
    return true;
  });
});
afterEach(() => {
  written.mockRestore();
});

describe("a server with AI keys of its own", () => {
  const keys = { aiServerKeys: ["openai", "anthropic"] };

  it("warns once at its start while nobody said what may be spent on them", () => {
    warnNoHostLimit(keys);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      level: "warn",
      event: "ai_host_limit_not_set",
      setting: "DIPPER_AI_HOST_LIMIT",
      providers: "openai, anthropic",
    });
  });

  it.each([
    ["with a limit", { ...keys, aiHostLimit: 0 }],
    ["with none on purpose", { ...keys, aiHostLimit: "none" as const }],
    ["in local development", { ...keys, aiLocal: true as const }],
    ["on a developer's own login", { ...keys, piAuthFile: "/made/up/auth.json" }],
    ["without keys", {}],
  ])("says nothing %s", (_when, config) => {
    warnNoHostLimit(config);
    expect(lines).toEqual([]);
  });
});

it("logs the host's limit with what went on their keys", () => {
  const config = {
    repoDir: "/made/up",
    cube: { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" },
  };
  const stores = memoryOnly();
  const mcp = openMcpServers(config, stores.mcpVault);
  const services = servicesFor({}, { stores, mcp, agent: portsOf(undefined) });
  chatAgentOptions(config, stores, services).onAlert({
    alert: "host_80",
    month: "2026-11",
    spentUsd: 8,
    hostLimitUsd: 10,
  });
  expect(JSON.parse(lines[0] ?? "")).toMatchObject({
    event: "ai_usage_alert",
    alert: "host_80",
    spent_usd: 8,
    host_limit_usd: 10,
  });
});
