import { expect, test } from "bun:test";
import { discoveryActivity } from "./opening-activity.ts";

test("Jev activity names only commands that fit the prompt and keeps skipped requests silent", () => {
  const pick = { name: "load.list", score: 0.9, preloaded: false };
  expect(discoveryActivity({ status: "skipped", ms: 0, picks: [] })).toBeUndefined();
  expect(discoveryActivity({ status: "ok", ms: 5, picks: [pick] })).toEqual({ status: "ranked" });
  expect(
    discoveryActivity({
      status: "ok",
      ms: 5,
      inputTokens: 123,
      picks: [pick, { ...pick, name: "run.list", preloaded: true }],
    }),
  ).toEqual({ status: "preloaded", commands: ["run.list"] });
});
