import { expect, it } from "bun:test";
import { NEW_CUSTOMERS } from "../../../stories/sample-answer.ts";
import { nextStepsOf } from "./next-steps.tsx";
import { replyPlaces, type Row } from "./rows.ts";

const said: Row = { kind: "answer", text: "Up a fifth.", streaming: false };
const shown: Row = { kind: "shown", callId: "1", answer: NEW_CUSTOMERS };
const labels = (rows: readonly Row[], makesAnalyses: boolean) =>
  nextStepsOf(rows, { running: false, writesSkills: true, makesAnalyses }).map(
    ({ label }) => label,
  );

it("offers an analysis to a person who can make one, once a reply showed an answer", () => {
  expect(labels([shown, said], true)).toEqual([
    "Alert me",
    "Repeat this…",
    "Keep as an analysis",
    "Save as a skill",
  ]);
  expect(labels([shown, said], false)).not.toContain("Keep as an analysis");
  expect(labels([said], true)).toEqual([]);
});

const boundaries: [string, Row][] = [
  ["a message", { kind: "person", text: "What about last month?" }],
  ["submitted answers", { kind: "answers", sets: [] }],
  ["a run ending", { kind: "dipper", text: "The load finished." }],
  ["a routine starting", { kind: "divider", text: "Today", at: "2026-03-10T12:00:00Z" }],
];

it.each(boundaries)("only offers next steps for a result shown after %s", (_, boundary) => {
  const earlier = [shown, said, boundary];
  expect(labels([...earlier, said], false)).toEqual([]);
  expect(labels([...earlier, { ...shown, callId: "2" }, said], false)).toContain("Alert me");
});

it("keeps the current reply until the agent reads a queued message", () => {
  const message: Row = { kind: "person", text: "Use net sales." };
  const queued: Row[] = [shown, said, { ...message, waiting: "q" }];
  expect(replyPlaces(queued).get(1)).toBe(0);
  expect(labels(queued, false)).toEqual([]);
  expect(replyPlaces([shown, said, message]).size).toBe(0);
});
