// @vitest-environment happy-dom
// The chat makes itself a full page for work that takes one (full-page.ts): a skill that builds
// something, and a wide answer beside a page that shows none of the data.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillSummary } from "@dipper/core/browser";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { ask, fakeChat, show, type FakeChat } from "../../../test/client/chat/panel-fixtures.tsx";
import { navigate } from "../navigation/location.tsx";
import { typeIn } from "../../../test/client/chat/ask-box-fixtures.ts";
import { isWide, runsFullPage } from "./full-page.ts";
import { askPanel } from "./panel-size.ts";
import type { ShownAnswer, StreamEvent } from "@dipper/agent/browser";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

const SKILLS: SkillSummary[] = [
  { name: "build-app", kind: "built-in", description: "Build an app.", fullPage: true },
  { name: "weekly-review", kind: "client", description: "Review last week." },
];

const skills = { skills: vi.fn(async () => Promise.resolve(SKILLS)) };

beforeEach(() => {
  vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Macintosh");
  reduceMotion();
});

const fillsPage = (): boolean =>
  document.querySelector('aside[aria-label="Ask Dipper"]')?.className.includes("fixed") === true;

const press = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};

/** An answer drawn as a table of this many columns, or as a bar chart of two. */
function answerOf(columns: number, type: "table" | "bar" = "table"): ShownAnswer {
  const names = Array.from({ length: columns }, (_, index) => `sales.column_${String(index)}`);
  const [x = "", ...y] = names;
  const fill =
    type === "table"
      ? { type, id: "answer", dataset: "answer" }
      : { type, id: "answer", dataset: "answer", x, y };
  return {
    line: "Sales by channel.",
    app: {
      id: "answer",
      title: "Sales by channel.",
      datasets: { answer: { limit: 500, measures: y, dimensions: [x] } },
      layout: { fill },
    },
    result: {
      columns: names.map((name) => ({ name, title: name, type: "number" as const })),
      current: { dates: null, rows: [], truncated: false },
      comparison: null,
      note: null,
    },
    asOf: null,
  };
}

/** The end of a query that showed the answer. */
const shown = (callId: string, answer: ShownAnswer): StreamEvent => ({
  type: "tool_end",
  callId,
  tool: "query.show",
  ok: true,
  answer,
});

/** A chat with a question asked, then the person on a page with no app open. */
async function asked(path = "/apps"): Promise<FakeChat> {
  const chat = fakeChat();
  await ask(chat, "Sales by channel");
  chat.open();
  act(() => {
    navigate(path);
  });
  chat.play({ type: "run_start" });
  return chat;
}

describe("a skill that builds something", () => {
  it("is one of the skills marked to open the chat as a full page", () => {
    expect(runsFullPage("/build-app about returns", SKILLS)).toBe(true);
    expect(runsFullPage("/weekly-review", SKILLS)).toBe(false);
    expect(runsFullPage("build-app", SKILLS)).toBe(false);
  });

  it("makes the chat a full page when the person runs it from the ask box", async () => {
    await ask(fakeChat(true, skills), "/build-app about returns");
    expect(fillsPage()).toBe(true);
  });

  it("leaves the chat docked for a skill that only answers", async () => {
    await ask(fakeChat(true, skills), "/weekly-review");
    expect(fillsPage()).toBe(false);
  });

  it("opens the chat as a full page when it is run from the page with the chat closed", async () => {
    const chat = fakeChat(true, skills);
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    await vi.waitFor(() => {
      expect(skills.skills).toHaveBeenCalled();
    });
    await act(async () => Promise.resolve());
    press("Build an app from the page");
    expect(fillsPage()).toBe(true);
  });

  it("makes the chat a full page when the agent loads it for a plain request", async () => {
    const chat = fakeChat();
    await ask(chat, "Make an app about returns");
    chat.open();
    expect(fillsPage()).toBe(false);
    chat.play({ type: "full_page" });
    expect(fillsPage()).toBe(true);
  });

  it("leaves the chat docked once the person docked this conversation by hand", async () => {
    const chat = fakeChat();
    await ask(chat, "Make an app about returns");
    chat.open();
    chat.play({ type: "full_page" });
    press("Dock chat");
    expect(fillsPage()).toBe(false);
    chat.play({ type: "full_page" });
    expect(fillsPage()).toBe(false);
    // The person's own Expand still works.
    press("Expand chat");
    expect(fillsPage()).toBe(true);
  });

  it("leaves a new chat docked that the person docked by hand before its first message", async () => {
    const chat = fakeChat(true, skills);
    show(chat);
    await screen.findByRole("button", { name: "Ask" });
    act(() => {
      askPanel("full");
    });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    press("Dock chat");
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(box, "/build-app about returns");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      expect(chat.api.watch).toHaveBeenCalledWith("c1", expect.anything());
    });
    expect(fillsPage()).toBe(false);
    // The chat has its ID now, and is the same conversation.
    chat.open();
    chat.play({ type: "full_page" });
    expect(fillsPage()).toBe(false);
  });

  it("fills the page again after the agent docked it to show a page", async () => {
    const chat = fakeChat();
    await ask(chat, "Make an app about returns");
    chat.open();
    chat.play({ type: "full_page" });
    chat.play({ type: "open", title: "Returns", path: "/apps/returns", app: "returns" });
    expect(fillsPage()).toBe(false);
    chat.play({ type: "full_page" });
    expect(fillsPage()).toBe(true);
  });

  it("leaves a closed chat closed, and docked when it opens", async () => {
    const chat = fakeChat();
    await ask(chat, "Make an app about returns");
    chat.open();
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    await waitFor(() => {
      expect(document.querySelector('aside[aria-label="Ask Dipper"]')).toBeNull();
    });
    chat.play({ type: "full_page" });
    fireEvent.keyDown(window, { key: "j", metaKey: true });
    expect(document.querySelector('aside[aria-label="Ask Dipper"]')).not.toBeNull();
    expect(fillsPage()).toBe(false);
  });
});

describe("a wide answer", () => {
  it("is a table of more than five columns", () => {
    expect(isWide(answerOf(6))).toBe(true);
    expect(isWide(answerOf(5))).toBe(false);
    expect(isWide(answerOf(6, "bar"))).toBe(false);
  });

  it("makes the chat a full page beside a page that shows none of the data", async () => {
    const chat = await asked();
    chat.play(shown("a1", answerOf(5)));
    expect(fillsPage()).toBe(false);
    chat.play(shown("a2", answerOf(6)));
    expect(fillsPage()).toBe(true);
  });

  it("is also a second chart or table in one reply", async () => {
    const chat = await asked();
    chat.play(shown("a1", answerOf(2, "bar")));
    expect(fillsPage()).toBe(false);
    chat.play(shown("a2", answerOf(2, "bar")));
    expect(fillsPage()).toBe(true);
  });

  it("counts each reply's answers on their own", async () => {
    const chat = await asked();
    chat.play(shown("a1", answerOf(2, "bar")));
    chat.play({ type: "run_end" });
    chat.play({ type: "run_start" });
    chat.play(shown("a2", answerOf(2, "bar")));
    expect(fillsPage()).toBe(false);
  });

  it("leaves the chat docked beside an open app, which it may be about", async () => {
    const chat = fakeChat();
    await ask(chat, "Sales by channel");
    chat.open();
    chat.play({ type: "run_start" });
    chat.play(shown("a1", answerOf(6)));
    chat.play(shown("a2", answerOf(6)));
    expect(fillsPage()).toBe(false);
  });

  it("leaves the chat docked beside the Data page", async () => {
    const chat = await asked("/data");
    chat.play(shown("a1", answerOf(6)));
    expect(fillsPage()).toBe(false);
  });

  it("leaves the chat docked once the person docked this conversation by hand", async () => {
    const chat = await asked();
    chat.play(shown("a1", answerOf(6)));
    press("Dock chat");
    chat.play(shown("a2", answerOf(6)));
    expect(fillsPage()).toBe(false);
  });
});
