// The chat panel in the shell, over a fake chat API that the test plays the agent's events into.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { spyOnGetter, mocked } from "../../../../../scripts/test/stubs.ts";
import { loadMarkdown } from "./messages.tsx";
import * as tags from "./answer-tags.ts";
import { ApiError } from "../api.ts";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { DETAIL } from "../../../test/client/chat/fake-chat-api.ts";
import { apply, ask, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";
import type { ChatApi } from "./chat-api.ts";
import type { StreamEvent, ThinkingLevel } from "@dipper/agent/browser";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
});

afterEach(() => {
  apply.mockReset();
});

const ALLOW: StreamEvent = {
  type: "questions",
  id: "q1",
  kind: "write",
  questions: [
    {
      header: "Permission",
      question: "Rename the app weekly-sales?",
      options: [
        { label: "Allow", description: "Run app.set once." },
        { label: "Don't allow", description: "Don't run it." },
      ],
    },
  ],
};

// An answer draws once the Markdown renderer has loaded, which the app leaves to the first one.
beforeAll(loadMarkdown);

describe("the chat panel", () => {
  it("floats on a spreadsheet, sends its selection and refreshes after a successful agent edit", async () => {
    const chat = fakeChat(true);
    const selection = { name: "Plan", sheetId: "plan", range: "B2:D2", revision: 7 };
    const refresh = vi.fn();
    await ask(chat, "Set these to 5%", {
      app: { id: "plan", title: "Plan" },
      inputs: {},
      apply,
      workbook: { selection, refresh },
    });
    expect(screen.getByText("Plan!B2:D2")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Send a starter" })).toBeNull();
    chat.open();
    await waitFor(() => {
      expect(chat.sent[0]?.page?.workbook).toEqual(selection);
    });
    chat.play({
      type: "tool_end",
      callId: "stale",
      tool: "app.workbook.edit",
      ok: false,
      wrote: true,
    });
    expect(refresh).not.toHaveBeenCalled();
    chat.play({
      type: "tool_end",
      callId: "saved",
      tool: "app.workbook.edit",
      ok: true,
      wrote: true,
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("clicks the bolt through the speeds and starts only the selected new conversation at one", async () => {
    const chat = fakeChat(true, {
      speeds: async () => Promise.resolve(["standard", "fast", "ultrafast"]),
    });
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const bolt = await screen.findByRole("button", {
      name: "Speed for this conversation: Standard",
      pressed: false,
    });
    fireEvent.click(bolt);
    expect(bolt.getAttribute("aria-label")).toBe("Speed for this conversation: Fast");
    expect(bolt.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(bolt);
    fireEvent.click(bolt);
    expect(bolt.getAttribute("aria-label")).toBe("Speed for this conversation: Standard");
    fireEvent.click(bolt);
    fireEvent.click(bolt);
    expect(bolt.getAttribute("aria-label")).toBe("Speed for this conversation: Ultrafast");
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(box, "What were sales yesterday?");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(chat.api.create).toHaveBeenCalledWith({ speed: "ultrafast" });
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c1", expect.anything());
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(
      screen.getByRole("button", {
        name: "Speed for this conversation: Standard",
        pressed: false,
      }),
    ).toBeTruthy();
  });

  it("picks an approval mode from the header and starts the new conversation in it", async () => {
    const chat = fakeChat(true, {
      approvals: async () => Promise.resolve({ default: "auto", modes: ["manual", "auto", "all"] }),
    });
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const menu = await screen.findByRole("button", {
      name: "Approvals for this conversation: Auto",
    });
    fireEvent.pointerDown(menu, { button: 0 });
    expect(
      (await screen.findByRole("menuitemradio", { name: /^Auto/ })).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: /^Approve all/ }));
    expect(menu.getAttribute("aria-label")).toBe("Approvals for this conversation: Approve all");
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(box, "Rename the app");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(chat.api.create).toHaveBeenCalledWith({ approval: "all" });
  });

  it("labels only thinking defaults the Mac supports", async () => {
    show(
      fakeChat(true, {
        models: async () =>
          Promise.resolve([
            { id: "gpt-6.2-sol", thinking: { default: "low", levels: ["low"] } },
            { id: "gpt-6.3-astra" },
          ]),
      }),
    );
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    fireEvent.pointerDown(await screen.findByRole("button", { name: "Model: GPT 6.2 Sol" }), {
      button: 0,
    });
    expect(await screen.findByRole("menuitemradio", { name: "GPT 6.2 Sol Low" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "GPT 6.3 Astra" })).toBeTruthy();
  });

  it("shows friendly model names and remembers the exact Pi model for new chats", async () => {
    const chat = fakeChat(true, {
      models: async () =>
        Promise.resolve([
          { id: "gpt-5.6-luna" },
          { id: "gpt-6.2-astra" },
          { id: "gpt-6.2-sol", thinking: { default: "low", levels: ["low", "high"] } },
          { id: "gpt-6.3-astra", thinking: { default: "high", levels: ["low", "high"] } },
        ]),
    });
    window.localStorage.setItem("dipper.pi-model", "gpt-6.2-astra");
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const picker = await screen.findByRole("button", { name: "Model: GPT 6.2 Sol" });
    fireEvent.pointerDown(picker, { button: 0 });
    expect(
      await screen.findByRole("menuitemradio", { name: "GPT 6.2 Sol High", checked: true }),
    ).toBeTruthy();
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(2);
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "GPT 6.3 Astra Low", checked: false }),
    );
    expect(await screen.findByRole("button", { name: "Model: GPT 6.3 Astra" })).toBeTruthy();
    expect(window.localStorage.getItem("dipper.pi-model")).toBe("gpt-6.3-astra");
  });

  it("shows the thinking picker in the ask box when the model supports thinking levels", async () => {
    const chat = fakeChat(true, {
      thinking: async () =>
        Promise.resolve({ default: "high", levels: ["off", "low", "medium", "high"] }),
    });
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(document.activeElement).toBe(box);
    });
    expect(await screen.findByRole("button", { name: "Thinking: High" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Model:/ })).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it("blocks sending a follow-up until a pending thinking change finishes", async () => {
    const levels = ["off", "low", "medium", "high"] as const;
    let savedThinking: ThinkingLevel = "high";
    const pending = Promise.withResolvers<undefined>();
    const chat = fakeChat(true, {
      thinking: async () => Promise.resolve({ default: "high", levels: [...levels] }),
      get: async () =>
        Promise.resolve({ ...DETAIL, thinking: savedThinking, thinkingLevels: [...levels] }),
      setThinking: vi.fn<ChatApi["setThinking"]>(async (_id, level) => {
        await pending.promise;
        savedThinking = level;
      }),
    });
    await ask(chat, "Revenue?");
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    chat.play({ type: "run_end" });
    const picker = await screen.findByRole("button", { name: "Thinking: High" });
    fireEvent.pointerDown(picker, { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Low" }));
    const box = screen.getByRole("textbox");
    typeIn(box, "And yesterday?");
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(chat.api.send).toHaveBeenCalledTimes(1);
    expect(box.textContent).toBe("And yesterday?");
    await act(async () => {
      pending.resolve(undefined);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Thinking: Low" })).toBeTruthy();
    });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.sent).toHaveLength(2);
    });
  });

  it("puts the keyboard in the ask box when it opens, expands, or docks", async () => {
    show(fakeChat());
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(document.activeElement).toBe(box);
    });
    const press = async (name: string): Promise<void> => {
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => {
        expect(document.activeElement).toBe(box);
      });
    };
    await press("Expand chat");
    await press("Restore chat popup");
  });

  it("sends a message once its stream is open, with the open app and its inputs", async () => {
    const chat = fakeChat();
    await ask(chat, "What was net revenue last week?");
    expect(chat.api.send).not.toHaveBeenCalled();
    expect(screen.getByText("What was net revenue last week?")).toBeTruthy();
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    expect(chat.sent[0]).toMatchObject({
      text: "What was net revenue last week?",
      page: {
        app: { id: "weekly-sales", title: "Weekly sales" },
        inputs: { channel: "Online store" },
      },
    });
    expect(chat.sent[0]?.requestId).not.toBe("");
  });

  it("cancels a first message while its conversation is being created", async () => {
    const chat = fakeChat();
    const created = Promise.withResolvers<typeof DETAIL>();
    mocked(chat.api.create).mockReturnValueOnce(created.promise);
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    const box = await screen.findByRole("textbox", { name: "Ask a question…" });
    typeIn(box, "Don't send this");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(chat.api.create).toHaveBeenCalledTimes(1);
    const followUp = screen.getByRole("textbox");
    typeIn(followUp, "And last week?");
    fireEvent.keyDown(followUp, { key: "Enter" });
    expect(chat.api.create).toHaveBeenCalledTimes(1);
    expect(followUp.textContent).toBe("And last week?");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await act(async () => {
      created.resolve(DETAIL);
      await created.promise;
    });
    expect(chat.api.watch).not.toHaveBeenCalled();
    expect(chat.api.send).not.toHaveBeenCalled();
    expect(screen.queryByText("Don't send this")).toBeNull();
  });

  it("cancels a first message while its event stream is opening", async () => {
    const chat = fakeChat();
    await ask(chat, "Don't send this");
    const followUp = screen.getByRole("textbox");
    typeIn(followUp, "And last week?");
    fireEvent.keyDown(followUp, { key: "Enter" });
    expect(followUp.textContent).toBe("And last week?");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await act(async () => {
      chat.open();
      await Promise.resolve();
    });
    expect(chat.api.send).not.toHaveBeenCalled();
    expect(screen.queryByText("Don't send this")).toBeNull();
  });

  it("explains retention and waits for confirmation before removing a conversation", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    const removeFromHistory = async () => {
      fireEvent.pointerDown(screen.getByRole("button", { name: "Recent" }), { button: 0 });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Remove from history…" }));
      return screen.findByRole("dialog", { name: "Remove this conversation from history?" });
    };
    expect((await removeFromHistory()).textContent).toContain(
      "Dipper keeps its messages and images until your brand leaves Dipper.",
    );
    expect(chat.api.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(chat.api.remove).not.toHaveBeenCalled();
    await removeFromHistory();
    fireEvent.click(screen.getByRole("button", { name: "Remove from history" }));
    await waitFor(() => {
      expect(chat.api.remove).toHaveBeenCalledExactlyOnceWith("c1");
    });
  });

  it("opens with a component asked about in the ask box, and sends it as the one selected", async () => {
    const chat = fakeChat();
    show(chat);
    fireEvent.click(await screen.findByRole("button", { name: "Ask about the chart" }));
    const box = await screen.findByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(box.querySelector('[data-component="by_week"]')?.textContent).toBe("@Revenue by week");
    });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c1", expect.anything());
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    expect(chat.sent[0]).toMatchObject({
      text: "[Revenue by week](component:by_week)",
      page: { app: { id: "weekly-sales" }, selected: "by_week" },
    });
    // A component the open app doesn't have isn't sent as selected.
    typeIn(box, "And [this](component:gone)?");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.sent).toHaveLength(2);
    });
    expect(chat.sent[1]?.page).not.toHaveProperty("selected");
  });

  it("opens the panel from search's ask row with nothing typed, and sends nothing", async () => {
    const chat = fakeChat();
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.keyDown(await screen.findByRole("combobox"), { key: "Enter" });
    expect(await screen.findByRole("complementary", { name: "Ask Dipper" })).toBeDefined();
    expect(chat.api.create).not.toHaveBeenCalled();
  });

  it("asks from search in a new conversation, and opens the panel", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(screen.queryByRole("complementary", { name: "Ask Dipper" })).toBeNull();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const box = await screen.findByRole("combobox");
    expect(box.getAttribute("placeholder")).toBe("Ask dipper or search…");
    fireEvent.change(box, { target: { value: "Orders yesterday?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.api.create).toHaveBeenCalledTimes(2);
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent.map((message) => message.text)).toEqual(["Revenue?", "Orders yesterday?"]);
    });
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeDefined();
  });

  it("does not replay a reply when chat reopens mid-stream", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    chat.play({ type: "run_start" });
    chat.play({ type: "text", delta: "Revenue so far" });
    const arrival = () => screen.getByText("Revenue so far").closest("[class*='animate-row-in']");
    expect(arrival()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
    await waitFor(() => {
      expect(screen.queryByText("Revenue so far")).toBeNull();
    });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(arrival()).toBeNull();
  });

  it("keeps the follow-up draft and keyboard focus while the first visual answer loads", async () => {
    const chat = fakeChat();
    await ask(chat, "Orders?");
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    const editor = screen.getByRole("textbox");
    editor.focus();
    typeIn(editor, "And last month?");
    const call = { tool: "answer.show", callId: "show" };
    const line = "Orders yesterday";
    const field = "orders.count";
    chat.play({ type: "run_start" });
    chat.play({ type: "tool_start", ...call });
    chat.play({
      type: "tool_end",
      ...call,
      ok: true,
      answer: {
        line,
        app: {
          id: "answer",
          title: line,
          layout: { fill: { type: "kpi", id: "orders", dataset: "answer", field } },
        },
        result: {
          columns: [{ name: field, title: "Orders", type: "number" }],
          current: { dates: null, rows: [{ [field]: 42 }], truncated: false },
          comparison: null,
          note: null,
        },
        asOf: null,
      },
    });
    expect(screen.getByText("Loading…")).toBeTruthy();
    const card = await screen.findByRole("region", { name: line });
    expect(card.textContent).toContain("42");
    const followUp = screen.getByRole("textbox");
    expect(followUp.textContent).toBe("And last month?");
    expect(document.activeElement).toBe(followUp);
  });

  it("streams the answer, shows the command running, and folds it in when done", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    chat.play({ type: "run_start" });
    expect(screen.getByText("Thinking…", { exact: false })).toBeTruthy();
    chat.play({ type: "tool_start", callId: "a", tool: "query.run" });
    expect(screen.getByRole("status").textContent).toContain("Querying the data…");
    expect(screen.getByRole("status").querySelector("[data-bird-ripple]")).not.toBeNull();
    chat.play({ type: "tool_end", callId: "a", tool: "query.run", ok: true });
    chat.play({ type: "text", delta: "Net revenue was **$41,200**" });
    chat.play({ type: "text", delta: " last week." });
    // Markdown, drawn without its asterisks.
    const answer = screen.getByText("$41,200").closest("article");
    expect(answer?.textContent).toBe("Net revenue was $41,200 last week.");
    expect(screen.getByRole("button", { name: "View activity · 1 step" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(chat.api.abort).toHaveBeenCalledWith("c1");
    chat.play({ type: "run_end" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    });
  });

  it("streams new words without parsing completed answers again", async () => {
    const tagged = vi.spyOn(tags, "tagged");
    const chat = fakeChat(true, {
      get: async () =>
        Promise.resolve({
          ...DETAIL,
          history: [
            { type: "person", text: "Last week?" },
            { type: "agent", text: "Last week was quiet." },
          ],
        }),
    });
    await ask(chat, "This week?");
    chat.open();
    await screen.findByText("Last week was quiet.");
    chat.play({ type: "run_start" });
    chat.play({ type: "text", delta: "This week" });
    tagged.mockClear();
    chat.play({ type: "text", delta: " is busier." });
    expect(screen.getByText("This week is busier.")).toBeTruthy();
    expect(tagged).toHaveBeenCalledWith("This week is busier.");
    expect(tagged).not.toHaveBeenCalledWith("Last week was quiet.");
  });

  it("answers a single question with one click", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    // The history asked for when the stream opened arrives before the questions.
    await act(async () => Promise.resolve());
    chat.play({
      type: "questions",
      id: "q1",
      kind: "ask",
      questions: [
        {
          header: "Revenue",
          question: "Which revenue do you mean?",
          options: [
            { label: "Net revenue", description: "After discounts and refunds" },
            { label: "Gross sales", description: "Before discounts and refunds" },
          ],
        },
      ],
    });
    fireEvent.click(screen.getByRole("radio", { name: /Net revenue/ }));
    expect(chat.api.answer).toHaveBeenCalledWith("c1", "q1", [
      { question: 0, picked: ["Net revenue"] },
    ]);
    // The form gives way to a record of the question and the choice.
    const record = await screen.findByRole("group", { name: "Your answers" });
    expect(record.textContent).toBe("Which revenue do you mean?Net revenue");
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("sends one answer for a double click", async () => {
    const chat = fakeChat();
    await ask(chat, "Rename weekly sales.");
    chat.open();
    chat.play(ALLOW);
    fireEvent.click(screen.getByRole("radio", { name: /^Allow/ }));
    fireEvent.click(screen.getByRole("radio", { name: /^Allow/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Don't allow/ }));
    expect(chat.api.answer).toHaveBeenCalledTimes(1);
  });

  it("keeps the run going when the server says the questions were already answered", async () => {
    const chat = fakeChat();
    const already = new ApiError("Already answered by sam@acme.com.", { code: "conflict" });
    mocked(chat.api.answer).mockRejectedValue(already);
    await ask(chat, "Rename weekly sales.");
    chat.open();
    chat.play({ type: "run_start" });
    chat.play(ALLOW);
    fireEvent.click(screen.getByRole("radio", { name: /^Allow/ }));
    await waitFor(() => {
      expect(chat.api.answer).toHaveBeenCalledTimes(1);
    });
    await act(async () => Promise.resolve());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });

  it("shows why the server refused an answer it couldn't read, and takes another", async () => {
    const chat = fakeChat();
    const unread = new ApiError("Question 1 has no such option.", { code: "invalid_input" });
    mocked(chat.api.answer).mockRejectedValueOnce(unread);
    await ask(chat, "Rename weekly sales.");
    chat.open();
    await act(async () => Promise.resolve());
    chat.play(ALLOW);
    fireEvent.click(screen.getByRole("radio", { name: /^Allow/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("no such option");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(chat.api.send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("radio", { name: /^Allow/ }));
    expect(chat.api.answer).toHaveBeenCalledTimes(2);
  });

  it("stops waiting when a stream that opens again says the agent isn't working", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    // The agent isn't working yet when the stream first opens, before the message is sent.
    chat.play({ type: "idle" });
    chat.play({ type: "run_start" });
    expect(screen.getByRole("status").textContent).toContain("Thinking…");
    // The stream drops, the run ends unseen, and the stream opens again.
    chat.open();
    chat.play({ type: "idle" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("shows why a message was refused once the month's AI spend reached the ceiling", async () => {
    const ceiling = "This month's AI use has reached its ceiling.";
    const chat = fakeChat();
    mocked(chat.api.send).mockRejectedValue(new ApiError(ceiling, { code: "forbidden" }));
    await ask(chat, "What was net revenue last week?");
    chat.open();
    expect(await screen.findByText(ceiling, { exact: false })).toBeTruthy();
  });

  it("sets only the inputs on the app already open, and goes to any other page the agent opens", async () => {
    const chat = fakeChat();
    await ask(chat, "Show me wholesale");
    chat.open();
    chat.play({
      type: "open",
      title: "Weekly sales",
      path: "/apps/weekly-sales?channel=Wholesale",
      app: "weekly-sales",
      inputs: { channel: "Wholesale" },
    });
    expect(apply).toHaveBeenCalledWith({ channel: "Wholesale" });
    expect(window.location.pathname).toBe("/");
    chat.play({
      type: "open",
      title: "Returns",
      path: "/apps/returns?channel=Online",
      app: "returns",
    });
    expect(window.location.pathname + window.location.search).toBe("/apps/returns?channel=Online");
    expect(apply).toHaveBeenCalledTimes(1);
    // The chat stays open on the new page, and Back returns to the app.
    expect(screen.getByRole("complementary", { name: "Ask Dipper" })).toBeTruthy();
    window.history.back();
    await waitFor(() => {
      expect(window.location.pathname).toBe("/");
    });
  });

  it("shows the mode the agent switched to", async () => {
    const chat = fakeChat();
    await ask(chat, "Switch to dark mode");
    chat.open();
    chat.play({ type: "mode", mode: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    chat.play({ type: "mode", mode: "light" });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    window.localStorage.clear();
  });

  it("shows the accent the agent changed to", async () => {
    const chat = fakeChat();
    await ask(chat, "Make the accent color ocean");
    chat.open();
    chat.play({ type: "accent", accent: "ocean" });
    expect(document.documentElement.getAttribute("data-accent")).toBe("ocean");
    chat.play({ type: "accent", accent: "coral" });
    expect(document.documentElement.hasAttribute("data-accent")).toBe(false);
    window.localStorage.clear();
  });

  it("lists starters for the open app in an empty chat, and sends the one pressed", async () => {
    const chat = fakeChat();
    show(chat);
    fireEvent.click(await screen.findByRole("button", { name: "Ask" }));
    const starters = await screen.findByRole("group", { name: "Send a starter" });
    expect(screen.getByText(/Choose a starter to send it/)).toBeTruthy();
    // The bird sits at the edge of its pond, as on an empty app.
    expect(starters.parentElement?.querySelector("[data-pond] [data-bird-eye]")).not.toBeNull();
    // Sam is a viewer, so no starter edits the app.
    expect([...starters.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Tell me how Weekly sales is going",
      'Explain "Revenue by week"',
      "Anything unusual this week?",
      "Switch to dark mode",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Tell me how Weekly sales is going" }));
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c1", expect.anything());
    });
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    expect(chat.sent[0]).toMatchObject({ text: "Tell me how Weekly sales is going" });
    expect(screen.queryByRole("group", { name: "Send a starter" })).toBeNull();
  });

  it("goes to a hub's tab that shows the app already open on its own page", async () => {
    const chat = fakeChat();
    await ask(chat, "Show me the sales hub");
    chat.open();
    chat.play({
      type: "open",
      title: "Sales",
      path: "/hubs/sales/weekly-sales",
      app: "weekly-sales",
      hub: "sales",
      inputs: { range: "last 8 weeks" },
    });
    expect(apply).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/hubs/sales/weekly-sales");
  });

  it("adds no Back step when the agent opens the app already open with no inputs", async () => {
    const chat = fakeChat();
    await ask(chat, "Open weekly sales");
    chat.open();
    const steps = window.history.length;
    chat.play({
      type: "open",
      title: "Weekly sales",
      path: "/apps/weekly-sales",
      app: "weekly-sales",
    });
    expect(apply).not.toHaveBeenCalled();
    expect(window.history.length).toBe(steps);
    expect(window.location.pathname).toBe("/");
  });

  it("tells the agent which page the person is on once they have left the app", async () => {
    const chat = fakeChat();
    await ask(chat, "Find a sales app");
    chat.open();
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    chat.play({ type: "open", title: "Apps", path: "/apps?q=sales" });
    document.title = "Apps · Dipper";
    const box = screen.getByRole("textbox");
    typeIn(box, "Show last quarter");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.sent).toHaveLength(2);
    });
    expect(chat.sent[1]?.page).toEqual({ path: "/apps?q=sales", title: "Apps" });
  });

  it("shows the AI model's failure with Try again", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    chat.play({ type: "run_start" });
    chat.play({ type: "error", message: "The AI model didn't answer." });
    chat.play({ type: "run_end" });
    expect(screen.getByRole("alert").textContent).toContain("The AI model didn't answer.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(chat.sent.map(({ text }) => text)).toEqual(["Revenue?", "Revenue?"]);
    });
  });

  it("doesn't offer to resend a request when the reply to a permission choice fails", async () => {
    const chat = fakeChat();
    const choice = Promise.withResolvers<undefined>();
    mocked(chat.api.answer).mockReturnValueOnce(choice.promise);
    await ask(chat, "Rename weekly sales.");
    chat.open();
    await act(async () => Promise.resolve());
    chat.play(ALLOW);
    fireEvent.click(screen.getByRole("radio", { name: /^Allow/ }));
    chat.play({ type: "questions_closed", id: "q1", by: "sam@acme.com" });
    chat.play({ type: "error", message: "The AI model didn't answer." });
    chat.play({ type: "run_end" });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await act(async () => {
      choice.resolve(undefined);
      await choice.promise;
    });
    expect(chat.api.send).toHaveBeenCalledTimes(1);
  });

  it("offers no Try again after answers, which would send the earlier message again", async () => {
    const chat = fakeChat();
    await ask(chat, "Revenue?");
    chat.open();
    // The history asked for when the stream opened arrives before the run's.
    await waitFor(() => {
      expect(chat.sent).toHaveLength(1);
    });
    const question = { header: "Revenue", question: "Which revenue?", options: [] };
    mocked(chat.api.get).mockResolvedValue({
      ...DETAIL,
      history: [
        { type: "person", text: "Revenue?", requestId: chat.sent[0]?.requestId ?? "" },
        {
          type: "answers",
          sets: [{ kind: "ask", questions: [question], answers: [{ question: 0 }] }],
        },
      ],
    });
    chat.play({ type: "run_start" });
    chat.play({ type: "error", message: "The AI model didn't answer." });
    chat.play({ type: "run_end" });
    await screen.findByRole("group", { name: "Your answers" });
    expect(screen.getByRole("alert").textContent).toContain("The AI model didn't answer.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("isn't offered when chat isn't set up", async () => {
    const chat = fakeChat(false);
    show(chat);
    await waitFor(() => {
      expect(chat.api.available).toHaveBeenCalled();
    });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Ask Dipper" })).toBeNull();
  });
});
