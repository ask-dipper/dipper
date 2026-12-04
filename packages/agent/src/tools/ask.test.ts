// Asking the person (concept/chat.md#asking-questions) and changing their view (#three-kinds-of-
// agent-action), on the faux AI model.
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it, vi } from "vitest";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { calls, testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";

const QUESTIONS = {
  questions: [
    {
      header: "Revenue",
      question: "Which revenue do you mean?",
      options: [
        {
          label: "Net revenue (Recommended)",
          description: "After discounts",
          metric: "sales.net_revenue",
        },
        { label: "Gross sales", description: "Before discounts" },
      ],
    },
    {
      header: "Channels",
      question: "Which channels?",
      multiSelect: true,
      options: [
        { label: "Online store", description: "Web orders" },
        { label: "Wholesale", description: "B2B orders" },
      ],
    },
  ],
};

/** The last user message the AI model was sent, in `seen`. */
const lastUser = (seen: string[]) => (context: { messages: Message[] }) => {
  const user = context.messages.findLast((message) => message.role === "user");
  seen.push(typeof user?.content === "string" ? user.content : "");
  return fauxAssistantMessage("Thanks.");
};

async function started(responses: Parameters<typeof testAgent>[0]["responses"]) {
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses,
  });
  const { id } = await agent.create(SAM);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(SAM, id, (event) => events.push(event));
  return { agent, id, events, stop };
}

describe("ask beside other calls", () => {
  it("ends the run, keeps a host question asked in the same round, and waits for both", async () => {
    const seen: string[] = [];
    const read = async (url: string) => Promise.resolve({ url, text: "News" });
    const web = { command: "web.read", input: { url: "https://news.example/a" } };
    const round = fauxAssistantMessage(
      [
        fauxToolCall("ask", QUESTIONS, { id: "call-1" }),
        fauxToolCall("run_command", web, { id: "call-2" }),
        fauxToolCall("run_command", { command: "app.list" }, { id: "call-3" }),
      ],
      { stopReason: "toolUse" },
    );
    const { agent, faux } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      web: { read },
      responses: [round, lastUser(seen)],
    });
    const { id } = await agent.create(SAM);
    await agent.send(SAM, id, { text: "Revenue and the news?" });
    await agent.idle(SAM, id);
    expect(faux.state.callCount).toBe(1);
    const detail = await agent.get(SAM, id);
    expect(detail?.questions.map((set) => set.id)).toEqual(["call-1", "host-call-2"]);

    const revenue = [
      { question: 0, picked: ["Gross sales"] },
      { question: 1, picked: ["Wholesale"] },
    ];
    await expect(agent.answer(SAM, id, "call-1", revenue)).resolves.toEqual({ ok: true });
    await agent.idle(SAM, id);
    expect(faux.state.callCount).toBe(1);
    const allow = [{ question: 0, picked: ["Allow"] }];
    await expect(agent.answer(SAM, id, "host-call-2", allow)).resolves.toEqual({ ok: true });
    await agent.idle(SAM, id);
    expect(faux.state.callCount).toBe(2);
    expect(seen).toEqual(["Revenue: Gross sales. Channels: Wholesale. Web page: Allow."]);
    // The chat is given the questions with the choices made, in place of that message's words.
    const history = (await agent.get(SAM, id))?.history ?? [];
    const answered = history.filter((item) => item.type === "answers");
    expect(answered).toMatchObject([
      {
        sets: [
          { kind: "ask", questions: QUESTIONS.questions, answers: revenue },
          { kind: "host", answers: allow },
        ],
      },
    ]);
    expect(history.filter((item) => item.type === "person")).toEqual([
      { type: "person", text: "Revenue and the news?" },
    ]);
    await agent.close();
  });
});

describe("ask", () => {
  it("shows the questions, ends the run, and sends the first valid answer as the person's message", async () => {
    const seen: string[] = [];
    const { agent, id, events, stop } = await started([
      calls("ask", QUESTIONS, "call-1"),
      lastUser(seen),
    ]);
    await agent.send(SAM, id, { text: "How did revenue do?" });
    await agent.idle(SAM, id);
    await vi.waitFor(() => {
      expect(events.find((event) => event.type === "questions")).toMatchObject({
        id: "call-1",
        questions: QUESTIONS.questions,
      });
    });
    await expect(agent.get(SAM, id)).resolves.toMatchObject({ questions: [{ id: "call-1" }] });

    await expect(
      agent.answer(SAM, id, "call-1", [{ question: 0, picked: ["Nope"] }]),
    ).resolves.toEqual({
      ok: false,
      message: "Revenue has no option called Nope.",
    });
    const answers = [
      { question: 0, picked: ["Net revenue (Recommended)"] },
      { question: 1, picked: ["Online store"], other: "Amazon" },
    ];
    await expect(agent.answer(SAM, id, "call-1", answers)).resolves.toEqual({ ok: true });
    await expect(agent.answer(SAM, id, "call-1", answers)).resolves.toEqual({
      ok: false,
      message: "Already answered by sam@acme.com.",
      closed: true,
    });
    await agent.idle(SAM, id);
    expect(seen).toEqual(["Revenue: Net revenue (Recommended). Channels: Online store, Amazon."]);
    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "questions_closed", id: "call-1", by: SAM });
    });
    await expect(agent.get(SAM, id)).resolves.toMatchObject({ questions: [] });
    await stop();
    await agent.close();
  });

  it("names the questions left blank", async () => {
    const seen: string[] = [];
    const { agent, id, stop } = await started([calls("ask", QUESTIONS, "call-1"), lastUser(seen)]);
    await agent.send(SAM, id, { text: "How did revenue do?" });
    await agent.idle(SAM, id);
    await agent.answer(SAM, id, "call-1", [
      { question: 1, picked: ["Wholesale"], note: "only B2B" },
    ]);
    await agent.idle(SAM, id);
    expect(seen).toEqual(["Revenue: left blank. Channels: Wholesale (only B2B)."]);
    await stop();
    await agent.close();
  });

  it("closes the questions when the person writes a message instead", async () => {
    const seen: string[] = [];
    const { agent, id, events, stop } = await started([
      calls("ask", QUESTIONS, "call-1"),
      lastUser(seen),
    ]);
    await agent.send(SAM, id, { text: "How did revenue do?" });
    await agent.idle(SAM, id);
    await agent.send(SAM, id, { text: "Net, all channels." });
    await agent.idle(SAM, id);
    expect(seen).toEqual(["Net, all channels."]);
    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: "questions_closed", id: "call-1", by: SAM });
    });
    await expect(
      agent.answer(SAM, id, "call-1", [{ question: 0, picked: ["Gross sales"] }]),
    ).resolves.toEqual({
      ok: false,
      message: "Already answered by sam@acme.com.",
      closed: true,
    });
    await stop();
    await agent.close();
  });

  it("refuses an option that collides with Dipper's own Other choice", async () => {
    const question = {
      header: "Period",
      question: "Which?",
      options: [
        { label: "Other", description: "x" },
        { label: "Last week", description: "y" },
      ],
    };
    const { agent, id, events, stop } = await started([
      calls("ask", { questions: [question] }, "call-1"),
      fauxAssistantMessage("Ok."),
    ]);
    await agent.send(SAM, id, { text: "Revenue?" });
    await agent.idle(SAM, id);
    await vi.waitFor(() => {
      expect(events).toContainEqual(
        expect.objectContaining({ type: "tool_end", tool: "ask", ok: false }),
      );
    });
    expect(events.some((event) => event.type === "questions")).toBe(false);
    await stop();
    await agent.close();
  });
});

describe("view.open", () => {
  it("opens an app with input values, or the Apps page with a search, through the runner", async () => {
    const range = { operator: "in_current", unit: "quarter" };
    const input = { page: "app", app: "weekly-sales", inputs: { range } };
    const { agent, id, events, stop } = await started([
      calls("run_command", { command: "view.open", input }, "call-1"),
      calls(
        "run_command",
        { command: "view.open", input: { page: "apps", search: "sales" } },
        "call-2",
      ),
      fauxAssistantMessage("Here it is."),
    ]);
    await agent.send(SAM, id, { text: "Is there an app with weekly sales?" });
    await agent.idle(SAM, id);
    await vi.waitFor(() => {
      expect(events.filter((event) => event.type === "open")).toEqual([
        {
          type: "open",
          title: "Weekly sales",
          path: `/apps/weekly-sales?${new URLSearchParams({ range: JSON.stringify(range) }).toString()}`,
          app: "weekly-sales",
          inputs: { range },
        },
        { type: "open", title: 'Apps matching "sales"', path: "/apps?q=sales" },
      ]);
    });
    await stop();
    await agent.close();
  });
});

describe("view.set", () => {
  it("tells the chat client which accent to show", async () => {
    const { agent, id, events, stop } = await started([
      calls("run_command", { command: "view.set", input: { accent: "ocean" } }, "call-1"),
      fauxAssistantMessage("The accent is ocean."),
    ]);
    await agent.send(SAM, id, { text: "Make the accent color ocean" });
    await agent.idle(SAM, id);
    await vi.waitFor(() => {
      expect(events.filter((event) => event.type === "accent")).toEqual([
        { type: "accent", accent: "ocean" },
      ]);
    });
    expect(events.filter((event) => event.type === "mode")).toEqual([]);
    await stop();
    await agent.close();
  });

  it("tells the chat client which mode to show", async () => {
    const { agent, id, events, stop } = await started([
      calls("run_command", { command: "view.set", input: { mode: "dark" } }, "call-1"),
      fauxAssistantMessage("Dark mode is on."),
    ]);
    await agent.send(SAM, id, { text: "Switch to dark mode" });
    await agent.idle(SAM, id);
    await vi.waitFor(() => {
      expect(events.filter((event) => event.type === "mode")).toEqual([
        { type: "mode", mode: "dark" },
      ]);
    });
    expect(events.filter((event) => event.type === "accent")).toEqual([]);
    await stop();
    await agent.close();
  });

  it("tells the chat client the mode and the accent set in one call", async () => {
    const { agent, id, events, stop } = await started([
      calls(
        "run_command",
        { command: "view.set", input: { mode: "dark", accent: "grape" } },
        "call-1",
      ),
      fauxAssistantMessage("Dark mode and grape are on."),
    ]);
    await agent.send(SAM, id, { text: "Dark mode with a grape accent" });
    await agent.idle(SAM, id);
    await vi.waitFor(() => {
      expect(events.filter((event) => event.type === "mode" || event.type === "accent")).toEqual([
        { type: "mode", mode: "dark" },
        { type: "accent", accent: "grape" },
      ]);
    });
    await stop();
    await agent.close();
  });
});
