import { expect, it } from "bun:test";
import { possibleStarts } from "./calendar-times.ts";

it("skips missing times in load windows and uses only the later repeated time", () => {
  const starts = (start: string, now: string) =>
    possibleStarts(
      { zone: "America/New_York", cron: "0 9 * * *", value: { rules: [{ start }] } },
      new Date(now),
      1,
    );
  expect(starts("02:30", "2026-03-08T06:00:00Z")).toEqual(["2026-03-09T06:30:00.000Z"]);
  expect(starts("01:30", "2026-11-01T05:00:00Z")).toEqual(["2026-11-01T06:30:00.000Z"]);
});
