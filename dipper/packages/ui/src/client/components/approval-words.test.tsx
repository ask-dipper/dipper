// What a person reads before they allow a change: the AI summary, or Dipper's own words when there
// is none. The rest, down to the exact call, waits under Details.
import type { OpenQuestions } from "@dipper/agent/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, jest, vi } from "bun:test";
import { QuestionsForm } from "../chat/questions.tsx";

afterEach(() => {
  jest.useRealTimers();
});

const asking = (summary?: string | null): OpenQuestions => ({
  id: "write-1",
  kind: "write",
  questions: [
    {
      header: "Permission",
      question: "Publish Weekly sales?",
      effect: "Everyone sees the new version.",
      details: "app.publish\n  app: weekly-sales",
      ...(summary === undefined ? {} : { summary }),
      options: [
        { label: "Allow", description: "" },
        { label: "Don't allow", description: "" },
      ],
    },
  ],
});

it("can be answered while the summary is written", () => {
  const onAnswer = vi.fn(async () => Promise.resolve());
  render(<QuestionsForm open={asking(null)} onAnswer={onAnswer} />);
  expect(screen.getByRole("status", { name: "Writing a summary" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  expect(onAnswer).toHaveBeenCalledWith([{ question: 0, picked: ["Allow"] }]);
});

it("shows the summary, marked as the AI model's, with Dipper's own words under Details", () => {
  render(
    <QuestionsForm
      open={asking("The team gets a new report.")}
      onAnswer={async () => Promise.resolve()}
    />,
  );
  expect(screen.getByText("Summary by AI")).toBeDefined();
  expect(screen.getByText("The team gets a new report.")).toBeDefined();
  expect(screen.queryByText("Everyone sees the new version.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(screen.getByText("Everyone sees the new version.")).toBeDefined();
  expect(screen.getByText(/app\.publish/u)).toBeDefined();
});

it("shows Dipper's own words when a summary never comes", () => {
  jest.useFakeTimers();
  render(<QuestionsForm open={asking(null)} onAnswer={async () => Promise.resolve()} />);
  act(() => {
    jest.advanceTimersByTime(10_000);
  });
  expect(screen.queryByRole("status", { name: "Writing a summary" })).toBeNull();
  expect(screen.getByText("Everyone sees the new version.")).toBeDefined();
  expect(screen.getByRole("button", { name: "Allow" })).toBeDefined();
});

it("keeps the exact call closed until someone asks", () => {
  render(<QuestionsForm open={asking()} onAnswer={async () => Promise.resolve()} />);
  expect(screen.queryByText(/app\.publish/u)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(screen.getByText(/app\.publish/u)).toBeDefined();
});
