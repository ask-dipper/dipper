import { rejects } from "node:assert/strict";
import { resolve } from "node:path";
import { expect, onTestFinished, test, vi } from "bun:test";
import { commandsFor, contextFor } from "@dipper/core";
import type { SystemMessage } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { TYPED_COMMANDS, toolName } from "../command-runtime/command-names.ts";
import { suggest } from "../sections/discovery.ts";
import { rulesFirst } from "../test/rules-first.ts";
import { workspaceBackend } from "./context.ts";
import { supportOperation } from "./operations.ts";
import { startSupportAgent } from "./agent.ts";
import type { Workspace } from "./commands.ts";

const email = "support@dipper.dev";

function fixtureSite(post: Workspace["post"]): Workspace["post"] {
  return async (name, input, options) => {
    if (name === "__profile") {
      return Promise.resolve({
        email,
        role: "developer",
        admin: false,
        support: true,
        groups: ["everyone"],
        timezone: "America/New_York",
        web: true,
      });
    }
    if (name === "__prompt") {
      return Promise.resolve({ brand: "Acme context", skills: "Approved skills" });
    }
    return post(name, input, options);
  };
}

async function open(replies?: Workspace["post"]) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const calls: string[] = [];
  const control: { active: boolean; requests: number; prompt?: SystemMessage | undefined } = {
    active: true,
    requests: 0,
  };
  faux.setResponses([
    (context) => {
      control.prompt = context.messages.find((item) => item.role === "system");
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
  const post = vi.fn(
    fixtureSite(
      replies ??
        (async (name, input) => {
          calls.push(`${name} ${JSON.stringify(input)}`);
          if (name === "draft.check") {
            return Promise.resolve({ ok: true, result: { run: { id: "build-42" } } });
          }
          return Promise.resolve({
            ok: true,
            result: { value: 41200, buyer: "guest@example.org" },
          });
        }),
    ),
  );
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
      approveDraft: async (name) => Promise.resolve(name === "draft.check"),
      post,
    },
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(email);
  return { agent, id, control, calls, faux, post };
}

test("rechecks a Discover selection before running only the approved prompt on this Mac", async () => {
  const preview = { id: "question:orders", version: 1 };
  const text = "How many orders this week?";
  const { agent, id, faux } = await open(async (name, input) => {
    expect(name).toBe("question.ask");
    expect(input).toEqual(preview);
    return Promise.resolve({ ok: true, result: { ...preview, text } });
  });
  const requests: string[] = [];
  faux.setResponses([
    (context) => {
      requests.push(JSON.stringify(context.messages));
      return fauxAssistantMessage("Checking the order count.");
    },
  ]);
  await rejects(agent.send(email, id, { text: "A different request", preview }), /reopen/iu);
  expect(requests).toHaveLength(0);
  await agent.send(email, id, { text, preview });
  await agent.idle(email, id);
  expect(requests[0]).toContain(text);
  expect(requests[0]).toContain("read-only");
  expect(requests).toHaveLength(1);
});

test("forwards a one-answer omission with remote lookups only for that turn", async () => {
  const withoutNote = "note:00000000-1234-1234-1234-123456789abc";
  const seen: unknown[] = [];
  const { agent, id, faux } = await open(async (name, _input, options) => {
    if (name === "query.run") {
      seen.push(options);
    }
    return Promise.resolve({ ok: true, result: { value: 20 } });
  });
  const query = () =>
    fauxAssistantMessage(fauxToolCall("query_run", { measures: ["sales.net_revenue"] }), {
      stopReason: "toolUse",
    });
  faux.setResponses([
    query(),
    fauxAssistantMessage("Once."),
    query(),
    fauxAssistantMessage("Twice."),
  ]);
  await agent.send(email, id, { text: "Retry", withoutNote });
  await agent.idle(email, id);
  await agent.send(email, id, { text: "New turn" });
  await agent.idle(email, id);
  expect(seen).toHaveLength(2);
  expect(seen[0]).toMatchObject({ withoutNote });
  expect(seen[1]).not.toHaveProperty("withoutNote");
});

test("reopens only the selected working lead and forgets it in the next turn", async () => {
  const working = { id: "working:00000000-1234-1234-1234-123456789abc", version: 1 };
  const modelInput: string[] = [];
  const { agent, id, faux } = await open(async (name, input) => {
    if (name !== "working.resume" || JSON.stringify(input) !== JSON.stringify(working)) {
      throw new Error("Unexpected workspace access");
    }
    return Promise.resolve({
      ok: true,
      result: {
        ...working,
        topic: "Refunds",
        next: "Compare processing dates",
        createdAt: "2026-12-10T12:00:00Z",
        expiresAt: "2026-12-17T12:00:00Z",
        conversation: "private-chat-id",
        evidence: [
          {
            id: "app:weekly-sales",
            title: "Weekly sales",
            kind: "App",
            audience: "Workspace",
            canEdit: false,
          },
        ],
      },
    });
  });
  const reply = (context: { messages: readonly unknown[] }) => {
    modelInput.push(JSON.stringify(context.messages));
    return fauxAssistantMessage("Continuing.");
  };
  faux.setResponses([reply, reply]);
  await agent.send(email, id, { text: "Resume", working });
  await agent.idle(email, id);
  await agent.send(email, id, { text: "Another question" });
  await agent.idle(email, id);
  expect(modelInput[0]).toContain("Compare processing dates");
  expect(modelInput[0]).not.toContain("private-chat-id");
  expect(modelInput[1]).not.toContain("Compare processing dates");
  expect(JSON.stringify(await agent.get(email, id))).not.toContain("Compare processing dates");
});

test("Pi Durable uses the remote query tool, native history and page context without a local client", async () => {
  const { agent, id, control, calls, post } = await open();
  await agent.send(email, id, {
    text: "What was revenue?",
    page: { title: "Sales overview" },
    requestId: "first",
  });
  await agent.idle(email, id);
  expect(calls).toEqual(['query.run {"measures":["sales.net_revenue"]}']);
  expect(control.requests).toBe(2);
  // Brand context and skills share a reply for each render, never across renders.
  expect(post.mock.calls.filter(([name]) => name === "__prompt")).toHaveLength(control.requests);
  const sections = control.prompt?.sections ?? {};
  const keys = Object.keys(sections);
  expect(sections["workspace"]).toContain("won't report back");
  expect(sections["workspace"]).toContain("run.get");
  expect(sections["workspace"]).toContain("draft.check.get");
  expect(keys.indexOf("workspace")).toBeLessThan(keys.indexOf("page"));
  expect(keys.indexOf("workspace")).toBeLessThan(keys.indexOf("now"));
  expect(sections["rules"]).not.toContain("Dipper says when a run you start ends");
  expect(sections["commands-routines"]).not.toContain('conversation "current" for this chat');
  expect(sections["brand-context"]).toContain("Acme context");
  expect(sections["skills"]).toContain("Approved skills");
  const allowed = commandsFor({
    surface: { name: "chat" },
    person: { email, role: "developer", admin: false, support: true, groups: ["everyone"] },
  });
  const names = Object.entries(sections)
    .filter(([key]) => key === "commands" || key.startsWith("commands-"))
    .flatMap(([, text]) => [...(text ?? "").matchAll(/^Commands: (.+)$/gm)])
    .flatMap(([, line = ""]) => line.split(", "));
  expect(names.toSorted()).toEqual(
    allowed
      .map(({ name }) => name)
      .filter((name) => !TYPED_COMMANDS.includes(name))
      .toSorted(),
  );
  expect(new Set(control.prompt?.toolsAdded?.map(({ name }) => name))).toEqual(
    new Set([
      ...TYPED_COMMANDS.map(toolName),
      "run_command",
      "ask",
      "ask_together",
      "plan",
      "report_gap",
    ]),
  );
  const detail = await agent.get(email, id);
  expect(JSON.stringify(detail?.history)).toContain("Revenue was 41,200.");
  expect(JSON.stringify(detail)).not.toContain("guest@example.org");
  expect(await agent.get("someone@acme.com", id)).toBeUndefined();
  expect(agent.seesImages()).toBe(true);
});

async function runInWorkspace(command: string, input: Record<string, string | number>) {
  const { agent, id, faux, calls } = await open();
  let received = "";
  faux.setResponses(
    rulesFirst([
      fauxAssistantMessage(fauxToolCall("run_command", { command, input }), {
        stopReason: "toolUse",
      }),
      (context) => {
        received = JSON.stringify(context.messages);
        return fauxAssistantMessage("Done.");
      },
    ]),
  );
  await agent.send(email, id, { text: "Please do this." });
  await agent.idle(email, id);
  return { calls, received, detail: await agent.get(email, id) };
}

test("developer chat starts a draft check without waiting for it or promising to resume", async () => {
  const { received, detail } = await runInWorkspace("draft.check", {
    kind: "dbt",
    name: "fct_orders",
    version: 2,
  });
  expect(received).toContain("build-42");
  expect(detail).toBeDefined();
  expect(detail?.waiting).toBeUndefined();
  expect(detail?.following).toBeUndefined();
  expect(received).not.toContain("Dipper follows that run");
});

test("developer chat refuses a reminder in this chat before asking for approval", async () => {
  const { calls, received } = await runInWorkspace("routine.create", {
    name: "Follow up",
    prompt: "Compare orders.",
    runAt: "2030-01-01T14:00:00Z",
    conversation: "current",
  });
  expect(calls).toEqual(['command.describe {"name":"routine.create"}']);
  expect(received).toContain("Routines can't run in this developer chat");
});

test("Pi also offers the deferred publish tool once the chat reads a model draft", async () => {
  const { agent, id, faux, calls } = await open();
  const tools = new Set<string>();
  const input = { kind: "metric", name: "orders.big_orders" };
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall("run_command", { command: "draft.get", input }), {
      stopReason: "toolUse",
    }),
    (context) => {
      for (const message of context.messages) {
        if (message.role === "system") {
          for (const { name } of message.toolsAdded ?? []) {
            tools.add(name);
          }
        }
      }
      return fauxAssistantMessage("Done.");
    },
  ]);
  await agent.send(email, id, { text: "Look at the big orders draft" });
  await agent.idle(email, id);
  expect(calls).toEqual([`draft.get ${JSON.stringify(input)}`]);
  expect(tools.has("publish_cube_drafts")).toBe(true);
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
      post: fixtureSite(async () => Promise.reject(new Error("Unexpected command"))),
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

test.each([true, false])(
  "local discovery follows the workspace's lake and estimate capabilities (estimates %s)",
  async (estimates) => {
    const hosted = await contextFor(
      {
        repoDir: resolve("fixtures/client"),
        cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
        dagsterUrl: "http://127.0.0.1:1",
        warehouse: { kind: "ducklake" },
        sources: { contract: "unused", settingsDir: "unused", estimates, lakeMoves: !estimates },
      },
      email,
      { name: "chat" },
    );
    const backend = workspaceBackend({
      check: async () => Promise.resolve(),
      approveDraft: async () => Promise.resolve(false),
      post: async (name, input) => supportOperation(hosted, name, input),
    });
    const owner = await backend.contextOf(email);
    expect(commandsFor(owner).some(({ name }) => name === "lake.move.start")).toBe(!estimates);
    const command = "source.table.estimate";
    expect(commandsFor(owner).some(({ name }) => name === command)).toBe(estimates);
    const { report } = await suggest(
      "ranked",
      "How many bytes would orders scan?",
      owner,
      async ({ questions }) => {
        const probabilities = Object.fromEntries(
          Object.entries(questions).map(([key, question]) => [
            key,
            question.instructions.includes(`${command}:`) ? 1 : 0,
          ]),
        );
        return Promise.resolve({ ok: true, probabilities });
      },
    );
    expect(report.picks.map(({ name }) => name)).toEqual(estimates ? [command] : []);
  },
);

test("local discovery sees only the opening words and preloads only allowed remote descriptions", async () => {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const prompts: string[] = [];
  const decisions: unknown[] = [];
  const calls: string[] = [];
  const reply = (input: unknown) => {
    prompts.push(JSON.stringify(input));
    return fauxAssistantMessage("Done");
  };
  faux.setResponses([reply, reply]);
  const agent = await startSupportAgent({
    model: "faux/faux-1",
    models,
    workspace: {
      check: async () => Promise.resolve(),
      approveDraft: async () => Promise.resolve(false),
      discovery: async (request) => {
        decisions.push(request);
        const probabilities = Object.fromEntries(
          Object.entries(request.questions).map(([key, question]) => [
            key,
            / (app\.list|hub\.list):/.test(question.instructions) ? 0.95 : 0,
          ]),
        );
        return Promise.resolve({ ok: true, probabilities });
      },
      post: fixtureSite(async (name, input) => {
        calls.push(name);
        return Promise.resolve(
          JSON.stringify(input).includes("app.list")
            ? { ok: true, result: { description: "Preloaded sample", buyer: "guest@example.org" } }
            : { ok: false, error: { code: "forbidden", message: "Private restriction" } },
        );
      }),
    },
  });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(email);
  for (const typed of ["Which apps?", "Follow up"]) {
    await agent.send(email, id, { text: "Expanded text", typed, page: { title: "Private page" } });
    await agent.idle(email, id);
  }
  expect(decisions).toHaveLength(1);
  expect(decisions[0]).toMatchObject({ state: "Which apps?" });
  expect(JSON.stringify(decisions)).not.toMatch(
    /Expanded text|Private page|Follow up|token\.create:|query\.run:|Preloaded sample/,
  );
  expect(calls).toEqual(["command.describe", "command.describe"]);
  expect((await agent.get(email, id))?.discovery).toEqual({
    status: "preloaded",
    commands: ["app.list"],
  });
  expect(prompts[0]).toContain("Preloaded sample");
  expect(prompts[0]).not.toMatch(/guest@example.org|Private restriction|hub\.list: 95%/);
});
