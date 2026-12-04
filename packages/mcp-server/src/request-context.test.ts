// How often one /mcp request builds the person's context. contextFor reads access.yaml and the
// client's config, so prompts and every command a request runs share one build.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contextFor, fixtureRepo } from "@dipper/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, closeServers, listen } from "./mcp-harness.ts";

vi.mock(import("@dipper/core"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, contextFor: vi.fn(actual.contextFor) };
});

let port: number;

beforeAll(async () => {
  const repoDir = await fixtureRepo();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-mcp-data-"));
  port = await listen({ repoDir, dataDir, cube: { apiUrl: "http://127.0.0.1:1", secret: "test" } });
});

afterAll(closeServers);

beforeEach(() => {
  vi.mocked(contextFor).mockClear();
});

const listApps = async () =>
  call({ port }, "/mcp?as=sam@acme.com", "tools/call", { name: "list_apps", arguments: {} });

describe("the person's context on the MCP endpoint", () => {
  it("is built once for a list_apps call, which runs app.list and hub.list and lists prompts", async () => {
    const reply = await listApps();
    expect(reply.status).toBe(200);
    expect(vi.mocked(contextFor)).toHaveBeenCalledTimes(1);
  });

  it("is built again for the next request, so a change to access.yaml applies to it", async () => {
    await listApps();
    await listApps();
    expect(vi.mocked(contextFor)).toHaveBeenCalledTimes(2);
  });
});
