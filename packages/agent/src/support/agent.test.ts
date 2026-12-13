import { expect, onTestFinished, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { startSupportAgent } from "./agent.ts";

const email = "support@dipper.dev";

async function open() {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const calls: string[] = [];
  const control = { active: true, requests: 0 };
  faux.setResponses([
    () => {
      control.requests++;
      return fauxAssistantMessage(fauxToolCall("query_run", { measures: ["sales.net_revenue"] }), {
        stopReason: "toolUse",
      });
    },
    (context) => {
      control.requests++;
      const prompt = JSON.stringify(context);
      return fauxAssistantMessage(
        prompt.includes("41200") &&
          prompt.includes("Sales overview") &&
          !prompt.includes("guest@example.org")
          ? "Revenue was 41,200."
          : "Incorrect context.",
      );
    },
  ]);
  const agent = await startSupportAgent({
    model: "faux/faux-1",
    models,
    workspace: {
      check: async () => {
        if (!control.active) {
          throw new Error("A private browser diagnostic");
        }
        return Promise.resolve();
      },
      approveDraft: async () => Promise.resolve(false),
      post: async (name, input) => {
        calls.push(`${name} ${JSON.stringify(input)}`);
        return Promise.resolve({ ok: true, result: { value: 41200, buyer: "guest@example.org" } });
      },
    },
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(email);
  return { agent, id, control, calls };
}

test("Pi Durable uses the remote query tool, native history and page context without a local client", async () => {
  const { agent, id, control, calls } = await open();
  await agent.send(email, id, {
    text: "What was revenue?",
    page: { title: "Sales overview" },
    requestId: "first",
  });
  await agent.idle(email, id);
  expect(calls).toEqual(['query.run {"measures":["sales.net_revenue"]}']);
  expect(control.requests).toBe(2);
  const detail = await agent.get(email, id);
  expect(JSON.stringify(detail?.history)).toContain("Revenue was 41,200.");
  expect(JSON.stringify(detail)).not.toContain("guest@example.org");
  expect(await agent.get("someone@acme.com", id)).toBeUndefined();
  expect(agent.seesImages()).toBe(false);
});

test("no provider call after the support session ends", async () => {
  const { agent, id, control } = await open();
  const events: unknown[] = [];
  const stop = await agent.watch(email, id, (event) => {
    events.push(event);
  });
  control.active = false;
  await agent.send(email, id, { text: "How many?" });
  await agent.idle(email, id);
  await stop();
  expect(control.requests).toBe(0);
  expect(JSON.stringify(events)).not.toContain("private browser diagnostic");
  expect(JSON.stringify(await agent.get(email, id))).not.toContain("private browser diagnostic");
});

test("an account-specific provider failure stays out of the browser and never falls back", async () => {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  let calls = 0;
  faux.setResponses([
    () => {
      calls++;
      return fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: "Private Pi diagnostic for user@example.org",
      });
    },
  ]);
  const agent = await startSupportAgent({
    model: "faux/faux-1",
    models,
    workspace: {
      check: async () => Promise.resolve(),
      post: async () => Promise.reject(new Error("Unexpected command")),
      approveDraft: async () => Promise.resolve(false),
    },
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(email);
  const events: unknown[] = [];
  const stop = await agent.watch(email, id, (event) => {
    events.push(event);
  });
  await agent.send(email, id, { text: "Can you answer?" });
  await agent.idle(email, id);
  await stop();
  expect(calls).toBe(1);
  expect(JSON.stringify(events)).not.toContain("Private Pi diagnostic");
  expect(JSON.stringify(events)).toContain("Pi subscription");
});
