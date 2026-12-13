import { expect, onTestFinished, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { startSupportAgent } from "./agent.ts";

test("developer chat does not mark a conversation as waiting for a run it cannot follow", async () => {
  const email = "support@dipper.dev";
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const command = "source.table.options";
  const input = { source: "google_sheets", connection: "catalog" };
  faux.setResponses([
    fauxAssistantMessage(
      fauxToolCall("run_command", { command: "command.describe", input: { name: command } }),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(fauxToolCall("run_command", { command, input }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Started."),
  ]);
  const calls: string[] = [];
  const agent = await startSupportAgent({
    model: "faux/faux-1",
    models,
    workspace: {
      check: async () => Promise.resolve(),
      approveDraft: async () => Promise.resolve(false),
      post: async (name) => {
        if (name === "__profile") {
          return Promise.resolve({
            email,
            role: "developer",
            admin: false,
            support: true,
            groups: ["everyone"],
            timezone: "UTC",
            web: false,
          });
        }
        if (name === "__prompt") {
          return Promise.resolve({});
        }
        calls.push(name);
        return Promise.resolve({ ok: true, result: { run: { id: "lookup" } } });
      },
    },
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(email);
  await agent.send(email, id, { text: "List the tabs." });
  await agent.idle(email, id);
  expect(calls).toEqual(["command.describe", command]);
  const detail = await agent.get(email, id);
  expect(detail).toBeDefined();
  expect(detail?.following).toBeUndefined();
  expect(detail?.waiting).toBeUndefined();
});
