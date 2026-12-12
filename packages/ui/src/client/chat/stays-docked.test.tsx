// Nothing Dipper does makes the chat a full page (concept/chat.md): a skill that builds something
// and a wide answer both leave it docked, for the person to expand.
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeAll, beforeEach, expect, it, vi } from "bun:test";
import { eventually } from "../../../../../scripts/test/eventually.ts";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import type { ShownAnswer } from "@dipper/agent/browser";
import type { SkillSummary } from "@dipper/core/browser";
import { ask, fakeChat, show } from "../../../test/client/chat/panel-fixtures.tsx";
import { reduceMotion } from "../../../test/client/components/reduced-motion.ts";
import { navigate } from "../navigation/location.tsx";
import { loadAskBox } from "./ask-box-lazy.tsx";

// The ask box draws at once when its editor has loaded, as it has after the first one shows.
beforeAll(loadAskBox);

const SKILLS: SkillSummary[] = [
  { name: "build-app", kind: "built-in", description: "Build an app.", builds: true },
];

const skills = { skills: vi.fn(async () => Promise.resolve(SKILLS)) };

beforeEach(() => {
  spyOnGetter(window.navigator, "userAgent").mockReturnValue("Macintosh");
  reduceMotion();
});

const fillsPage = (): boolean =>
  document.querySelector('aside[aria-label="Ask Dipper"]')?.className.includes("fixed") === true;

/** An answer drawn as a table of eight columns, too wide for the docked panel. */
function wideAnswer(): ShownAnswer {
  const names = Array.from({ length: 8 }, (_, index) => `sales.column_${String(index)}`);
  const [x = "", ...y] = names;
  return {
    line: "Sales by channel.",
    app: {
      id: "answer",
      title: "Sales by channel.",
      datasets: { answer: { limit: 500, measures: y, dimensions: [x] } },
      layout: { fill: { type: "table", id: "answer", dataset: "answer" } },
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

it("stays docked when the person runs a skill that builds something", async () => {
  await ask(fakeChat(true, skills), "/build-app about returns");
  expect(fillsPage()).toBe(false);
});

it("opens docked when such a skill is run from the page with the chat closed", async () => {
  show(fakeChat(true, skills));
  await screen.findByRole("button", { name: "Ask" });
  await eventually(() => {
    expect(skills.skills).toHaveBeenCalled();
  });
  await act(async () => Promise.resolve());
  fireEvent.click(screen.getByRole("button", { name: "Build an app from the page" }));
  expect(document.querySelector('aside[aria-label="Ask Dipper"]')).not.toBeNull();
  expect(fillsPage()).toBe(false);
});

it("stays docked when the agent shows a wide table and a second answer in one reply", async () => {
  const chat = fakeChat();
  await ask(chat, "Sales by channel");
  chat.open();
  act(() => {
    navigate("/apps");
  });
  chat.play({ type: "run_start" });
  for (const callId of ["a1", "a2"]) {
    chat.play({ type: "tool_end", callId, tool: "query.show", ok: true, answer: wideAnswer() });
  }
  expect(fillsPage()).toBe(false);
});
