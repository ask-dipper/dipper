// @vitest-environment happy-dom
import type { ShownAnswer } from "@dipper/agent/browser";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { NextSteps, nextStepsOf } from "./next-steps.tsx";
import type { Row } from "./rows.ts";

afterEach(cleanup);

const asked: Row = { kind: "progress", text: "" };
const person = (rows: readonly Row[]): Row | undefined =>
  rows.find(({ kind }) => kind === "person");

const SHOWN: Row = {
  kind: "shown",
  callId: "a1",
  answer: {
    line: "Net revenue by week.",
    app: { id: "answer", title: "Net revenue by week.", datasets: {}, layout: [] },
    result: {
      columns: [],
      current: { dates: null, rows: [], truncated: false },
      comparison: null,
      note: null,
    },
    asOf: null,
  } satisfies ShownAnswer,
};
const reply = (streaming = false): Row => ({ kind: "answer", text: "Up 12%.", streaming });

const labels = (rows: readonly Row[], running = false, writesSkills = false): string[] =>
  nextStepsOf(rows, { running, writesSkills }).map(({ label }) => label);

test("offers an alert and a repeat under a reply that showed an answer", () => {
  expect(labels([SHOWN, reply()])).toEqual(["Alert me", "Repeat this…"]);
});

test("offers saving a skill to someone who may write one", () => {
  expect(labels([SHOWN, reply()], false, true)).toEqual([
    "Alert me",
    "Repeat this…",
    "Save as a skill",
  ]);
});

test("offers nothing while the agent works, or under words alone", () => {
  expect(labels([SHOWN, reply()], true)).toEqual([]);
  expect(labels([SHOWN, reply(true)])).toEqual([]);
  expect(labels([reply()])).toEqual([]);
  expect(labels([SHOWN, asked])).toEqual([]);
  expect(person([SHOWN])).toBeUndefined();
});

test("a button sends its fixed words", () => {
  const onSend = vi.fn();
  render(
    <NextSteps
      steps={nextStepsOf([SHOWN, reply()], { running: false, writesSkills: false })}
      onSend={onSend}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repeat this…" }));
  expect(onSend).toHaveBeenCalledWith("Run this again on a schedule. Ask me how often.");
});
