import { expect, it } from "bun:test";
import { NEW_CUSTOMERS } from "../../../stories/sample-answer.ts";
import { nextStepsOf } from "./next-steps.tsx";
import type { Row } from "./rows.ts";

it("offers an analysis to a person who can make one, once a reply showed an answer", () => {
  const said: Row = { kind: "answer", text: "Up a fifth.", streaming: false };
  const shown: Row = { kind: "shown", callId: "1", answer: NEW_CUSTOMERS };
  const labels = (rows: readonly Row[], makesAnalyses: boolean) =>
    nextStepsOf(rows, { running: false, writesSkills: true, makesAnalyses }).map(
      ({ label }) => label,
    );
  expect(labels([shown, said], true)).toEqual([
    "Alert me",
    "Repeat this…",
    "Keep as an analysis",
    "Save as a skill",
  ]);
  expect(labels([shown, said], false)).not.toContain("Keep as an analysis");
  expect(labels([said], true)).toEqual([]);
});
