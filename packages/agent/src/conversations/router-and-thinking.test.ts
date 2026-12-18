import { contextFor, type Decider, type ThinkingLevel } from "@dipper/core";
import { createModels } from "@earendil-works/pi-ai/models";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { describe, expect, it, vi } from "bun:test";
import { startAgent } from "../agent.ts";
import { openModels } from "../setup.ts";
import type { StepAttributes, StepTracer } from "../types.ts";

const SAM = "sam@acme.com";

function recordingTracer() {
  const steps: { name: string; op: string; attributes: StepAttributes }[] = [];
  const tracer: StepTracer = {
    step: async (start, _parent, run) => {
      const entry = { name: start.name, op: start.op, attributes: { ...start.attributes } };
      steps.push(entry);
      return run({
        carrier: {},
        set: (attrs) => Object.assign(entry.attributes, attrs),
        rename: (name) => {
          entry.name = name;
        },
        fail: () => undefined,
      });
    },
  };
  return { tracer, steps };
}

async function openHarnessForTest(options: {
  readonly responses: ReturnType<typeof fauxAssistantMessage>[];
  readonly thinking?: ThinkingLevel;
  readonly fastThinking?: ThinkingLevel;
  readonly decide?: Decider;
  readonly sampleRate?: number;
  readonly random?: () => number;
}) {
  const models = createModels();
  const faux = fauxProvider();
  faux.setResponses(options.responses);
  models.setProvider(faux.provider);
  models.setProvider(openaiCodexProvider());
  const codexModels = models.getModels("openai-codex");
  const primaryModel = codexModels[0];
  const fastModel = codexModels[1] ?? codexModels[0];
  const fake = models.getModels("faux")[0];
  if (primaryModel === undefined || fastModel === undefined || fake === undefined) {
    throw new Error("Expected test models in catalog.");
  }
  const stream = models.streamSimple.bind(models);
  const calls = vi
    .spyOn(models, "streamSimple")
    .mockImplementation((_model, context, streamOptions) => stream(fake, context, streamOptions));
  const { tracer, steps } = recordingTracer();
  const config = {
    repoDir: "fixtures/client",
    cube: { apiUrl: "http://localhost", secret: "test" },
  };
  const agent = await startAgent({
    storage: new MemoryStorage(),
    models,
    model: `openai-codex/${primaryModel.id}`,
    ...(options.thinking === undefined ? {} : { thinking: options.thinking }),
    ...(options.fastThinking === undefined ? {} : { fastThinking: options.fastThinking }),
    ...(options.decide === undefined
      ? {}
      : {
          router: {
            fast: `openai-codex/${fastModel.id}`,
            sampleRate: options.sampleRate,
            decide: options.decide,
            random: options.random,
          },
        }),
    tracer,
    contextOf: async (email) => contextFor(config, email, { name: "chat" }),
    clientOf: async () => contextFor(config, SAM, { name: "chat" }),
  });
  return { agent, calls, steps, primaryId: primaryModel.id, fastId: fastModel.id };
}

describe("OpenRouter and default OpenAI catalog resolution", () => {
  it("resolves OpenRouter models from pi-ai's built-in hosted catalog", () => {
    const models = builtinModels();
    const openrouterModels = models.getModels("openrouter");
    expect(openrouterModels.length).toBeGreaterThan(0);
    expect(models.getModel("openrouter", "auto")).toBeDefined();
  });

  it("resolves OpenAI Astra, Sol and Luna in hosted openModels()", async () => {
    const models = await openModels(undefined);
    expect(models.getModel("openai", "gpt-6-luna")).toMatchObject({
      id: "gpt-6-luna",
      reasoning: true,
    });
    const astra = models.getModel("openai", "gpt-6.3-astra");
    const sol = models.getModel("openai", "gpt-6.2-sol");
    expect(astra).toMatchObject({ provider: "openai", id: "gpt-6.3-astra", reasoning: true });
    expect(sol).toMatchObject({ provider: "openai", id: "gpt-6.2-sol", reasoning: true });
  });
});

describe("Turn-1 Jev binary model router integration", () => {
  it("routes Turn 1 to fast, stays sticky on Turn 2 without re-calling Jev, and records trace attributes", async () => {
    const decide: Decider = vi.fn<Decider>().mockResolvedValue({
      ok: true,
      probabilities: { needs_frontier: 0.1 },
    });
    const { agent, calls, steps, primaryId, fastId } = await openHarnessForTest({
      responses: [fauxAssistantMessage("Revenue was $10k."), fauxAssistantMessage("Orders: 120.")],
      thinking: "low",
      fastThinking: "medium",
      decide,
    });
    try {
      const { id } = await agent.create(SAM);
      await agent.send(SAM, id, { text: "What was revenue yesterday?" });
      await agent.idle(SAM, id);
      await agent.send(SAM, id, { text: "And how many orders?" });
      await agent.idle(SAM, id);

      expect(decide).toHaveBeenCalledTimes(1);
      expect(calls.mock.calls[0]?.[0].id).toBe(fastId);
      expect(calls.mock.calls[1]?.[0].id).toBe(fastId);
      expect(calls.mock.calls[0]?.[2]).toMatchObject({ reasoning: "medium" });
      expect(calls.mock.calls[1]?.[2]).toMatchObject({ reasoning: "medium" });

      const agentSteps = steps.filter((step) => step.op === "gen_ai.invoke_agent");
      expect(agentSteps.length).toBeGreaterThanOrEqual(1);
      expect(agentSteps[0]?.attributes).toMatchObject({
        "dipper.router.cohort": "routed",
        "dipper.router.tier": "fast",
        "dipper.router.model": `openai-codex/${fastId}`,
        "dipper.router.baseline_model": `openai-codex/${primaryId}`,
        "dipper.router.probability": 0.1,
      });
    } finally {
      await agent.close();
    }
  });

  it("keeps control-cohort conversations on the primary model without calling Jev", async () => {
    const decide: Decider = vi.fn<Decider>().mockResolvedValue({
      ok: true,
      probabilities: { needs_frontier: 0.05 },
    });
    const { agent, calls, steps, primaryId } = await openHarnessForTest({
      responses: [fauxAssistantMessage("Revenue was $10k.")],
      thinking: "low",
      decide,
      fastThinking: "medium",
      sampleRate: 0.5,
      random: () => 0.9,
    });
    try {
      const { id } = await agent.create(SAM);
      await agent.send(SAM, id, { text: "What was revenue yesterday?" });
      await agent.idle(SAM, id);

      expect(decide).not.toHaveBeenCalled();
      expect(calls.mock.calls[0]?.[0].id).toBe(primaryId);
      expect(calls.mock.calls[0]?.[2]).toMatchObject({ reasoning: "low" });
      const agentStep = steps.find((step) => step.op === "gen_ai.invoke_agent");
      expect(agentStep?.attributes).toMatchObject({
        "dipper.router.cohort": "control",
        "dipper.router.tier": "primary",
        "dipper.router.baseline_model": `openai-codex/${primaryId}`,
      });
    } finally {
      await agent.close();
    }
  });
});

describe("set_thinking tool and per-turn auto-reset", () => {
  it("applies set_thinking on the next step of the same run and resets to default on Turn 2", async () => {
    const { agent, calls } = await openHarnessForTest({
      responses: [
        fauxAssistantMessage(
          fauxToolCall("set_thinking", { level: "high", reason: "Complex SQL" }),
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("Here is the deep analysis."),
        fauxAssistantMessage("Quick follow-up."),
      ],
      thinking: "low",
    });
    try {
      const { id } = await agent.create(SAM);
      await agent.send(SAM, id, { text: "Investigate why churn spiked in Q3." });
      await agent.idle(SAM, id);

      // Step 1 ran at default "low"; Step 2 (same run!) ran at "high" after set_thinking.
      expect(calls.mock.calls[0]?.[2]).toMatchObject({ reasoning: "low" });
      expect(calls.mock.calls[1]?.[2]).toMatchObject({ reasoning: "high" });

      // Turn 2 auto-resets back to default "low" because the person didn't pin thinking in the UI.
      await agent.send(SAM, id, { text: "Thanks! What was yesterday's AOV?" });
      await agent.idle(SAM, id);
      expect(calls.mock.calls[2]?.[2]).toMatchObject({ reasoning: "low" });
    } finally {
      await agent.close();
    }
  });

  it("refuses to override thinking and skips auto-reset when the person pinned a level in the UI", async () => {
    const { agent, calls } = await openHarnessForTest({
      responses: [
        fauxAssistantMessage(fauxToolCall("set_thinking", { level: "high" }), {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage("Kept your level."),
        fauxAssistantMessage("Still pinned."),
      ],
      thinking: "low",
    });
    try {
      const { id } = await agent.create(SAM);
      await agent.setThinking(SAM, id, "medium");
      await agent.send(SAM, id, { text: "Run this at medium." });
      await agent.idle(SAM, id);

      expect(calls.mock.calls[0]?.[2]).toMatchObject({ reasoning: "medium" });
      expect(calls.mock.calls[1]?.[2]).toMatchObject({ reasoning: "medium" });

      await agent.send(SAM, id, { text: "Next turn." });
      await agent.idle(SAM, id);
      expect(calls.mock.calls[2]?.[2]).toMatchObject({ reasoning: "medium" });
    } finally {
      await agent.close();
    }
  });
});
