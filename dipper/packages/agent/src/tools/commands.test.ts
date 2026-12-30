// What the AI model is told when a command breaks instead of refusing.
import { contextFor, crashSite, fixtureRepo, startFakeCube } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, expect, it } from "bun:test";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";

const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

it("exposes the rebuilt top-level tool surface without removed tools", async () => {
  const email = "maya@acme.com";
  const seen = Promise.withResolvers<string[]>();
  const { agent } = await testAgent({
    repoDir: await fixtureRepo(),
    apiUrl: cube.cube.apiUrl,
    responses: [
      ({ messages }) => {
        const tools = messages.flatMap((m) => (m.role === "system" ? (m.toolsAdded ?? []) : []));
        seen.resolve(tools.map((tool) => tool.name));
        return fauxAssistantMessage("Ready.");
      },
    ],
  });
  try {
    const { id } = await agent.create(email);
    await agent.send(email, id, { text: "Hello" });
    expect(await seen.promise).toEqual([
      "discover",
      "context_search",
      "context_get",
      "query_run",
      "code_run",
      "run_command",
      "ask",
      "plan",
    ]);
  } finally {
    await agent.close();
  }
});

it("sends 2020-12 tuples for query order and date ranges before any tool runs", async () => {
  const email = "maya@acme.com";
  const seen = Promise.withResolvers<unknown>();
  const { agent } = await testAgent({
    repoDir: await fixtureRepo(),
    apiUrl: cube.cube.apiUrl,
    responses: [
      ({ messages }) => {
        const tools = messages.flatMap((m) => (m.role === "system" ? (m.toolsAdded ?? []) : []));
        seen.resolve(tools.find((tool) => tool.name === "query_run")?.parameters);
        return fauxAssistantMessage("Ready.");
      },
    ],
  });
  try {
    const { id } = await agent.create(email);
    await agent.send(email, id, { text: "Hello" });
    const schema = await seen.promise;
    const pair = { prefixItems: [expect.anything(), expect.anything()], items: false, minItems: 2 };
    const range = { anyOf: [{ type: "string" }, pair] };
    expect(schema).toMatchObject({
      properties: {
        order: { items: pair },
        timeDimensions: {
          items: { properties: { dateRange: range, compareDateRange: { items: range } } },
        },
      },
    });
  } finally {
    await agent.close();
  }
});

it("names the command that broke, says the fault is Dipper's, and reports the error", async () => {
  const email = "maya@acme.com";
  const repoDir = await fixtureRepo();
  const broke = new ReferenceError("Unresolved alias: a1");
  const reported: unknown[] = [];
  const told = Promise.withResolvers<string>();
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    onError: (error) => reported.push(error),
    captureContext: async (who) => ({
      ...(await contextFor({ repoDir, cube: cube.cube }, who, { name: "chat" })),
      webUrl: "http://127.0.0.1:5173",
      capture: async () => Promise.reject(broke),
    }),
    responses: [
      fauxAssistantMessage(
        fauxToolCall("run_command", { command: "view.screenshot", input: { app: "margins" } }),
        {
          stopReason: "toolUse",
        },
      ),
      ({ messages }) => {
        const result = messages.findLast((message) => message.role === "toolResult");
        told.resolve(result === undefined ? "" : messageText(result.content));
        return fauxAssistantMessage("Dipper couldn't take the picture.");
      },
    ],
  });
  try {
    const { id } = await agent.create(email);
    await agent.send(email, id, { text: "Show me the app." });
    const text = await told.promise;
    expect(text).toContain("Dipper itself broke while running view.screenshot.");
    expect(text).toContain("Unresolved alias: a1");
    expect(reported).toEqual([broke]);
    expect(text).toContain(crashSite(broke).reference ?? "no reference");
  } finally {
    await agent.close();
  }
});
