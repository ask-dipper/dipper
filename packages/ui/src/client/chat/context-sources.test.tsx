// @vitest-environment happy-dom
import { reportWrote } from "../data/change-signal.ts";
import { afterEach, expect, it, vi } from "vitest";
import { act, waitFor, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { citedAnswer, type Source } from "@dipper/core/browser";
import { SourceProvider, AnswerSources, sourceApi } from "./context-sources.tsx";
import { PageChatProvider } from "../page-chat.ts";
import { copiedText } from "./copy-answer.tsx";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});
const key = "a".repeat(28);
const stale = "b".repeat(28);
const a: Source = {
  id: "note:1",
  key,
  title: "Friday policy",
  kind: "Note",
  home: "Weekly sales",
  status: "Verified",
  audience: "Workspace",
  type: "Decision",
  canEdit: true,
  body: "Use processing date.",
  evidence: "Checked payments",
};
it("removes complete or streaming markers and does not copy them with the answer", () => {
  const tag = `[[cite:${key}]]`;
  expect(citedAnswer(`Sales ${tag}${tag}[[cite:a`)).toEqual({ text: "Sales", keys: [key] });
  expect(copiedText(`Sales ${tag}`)).toBe("Sales");
});
it("counts only readable sources, separates stale claims and offers an answer-only retry", async () => {
  const chat = { ask: vi.fn(), open: vi.fn(), conversations: [] };
  const keys = [key, stale, "c".repeat(28)];
  vi.spyOn(sourceApi, "read").mockResolvedValue([
    a,
    { ...a, id: "note:2", key: stale, title: "Returns", status: "Stale" },
  ]);
  render(
    <PageChatProvider value={chat}>
      <SourceProvider keys={keys}>
        <AnswerSources keys={keys} question="Friday refunds?" />
      </SourceProvider>
    </PageChatProvider>,
  );
  const open = await screen.findByRole("button", { name: "Context · 1 source" });
  expect(open.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("Friday policy")).toBeNull();
  expect(screen.getByText(/Returns.*needs checking/i)).toBeDefined();
  fireEvent.click(open);
  fireEvent.click(screen.getByRole("button", { name: /Friday policy/ }));
  expect(screen.getByText(/Checked payments/)).toBeDefined();
  expect(screen.getByRole("link", { name: "Correct note" }).getAttribute("href")).toContain(
    "edit=true",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry without this note" }));
  expect(chat.ask).toHaveBeenCalledWith({ text: "Friday refunds?", withoutNote: "note:1" });
});

it("withdraws the prior check on edit and removes even the warning on access loss in a live panel", async () => {
  const read = vi.spyOn(sourceApi, "read").mockResolvedValue([a]);
  render(
    <SourceProvider keys={[key]}>
      <AnswerSources keys={[key]} />
    </SourceProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Context · 1 source" }));
  expect(screen.getByText("Friday policy")).toBeDefined();
  read.mockResolvedValue([{ ...a, status: "Changed" }]);
  act(() => {
    reportWrote();
  });
  expect(await screen.findByText("Friday policy needs checking")).toBeDefined();
  expect(screen.queryByText("Context · 1 source")).toBeNull();
  read.mockResolvedValue([]);
  act(() => {
    reportWrote();
  });
  await waitFor(() => {
    expect(screen.queryByText(/Friday policy/)).toBeNull();
  });
});
