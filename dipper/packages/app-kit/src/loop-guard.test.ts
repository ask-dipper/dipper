import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { loopGuard } from "./loop-guard.ts";

afterEach(() => {
  mock.restore();
});

it("looks at the clock less often while turns are quick, and ends the loop after 5 seconds", () => {
  let now = 0;
  spyOn(performance, "now").mockImplementation(() => now);
  const look = loopGuard("index.tsx:12");
  const turns = Array.from({ length: 12 }, look);
  expect(turns.slice(0, 3)).toEqual([32, 64, 128]);
  expect(turns.at(-1)).toBe(8192);
  now = 4900;
  expect(look()).toBe(4096);
  now = 5001;
  expect(look).toThrow("This code loops without ending (index.tsx:12).");

  // Drawn again, the same loop is stopped sooner, and any other still has its 5 seconds.
  const [again, other] = [loopGuard("index.tsx:12"), loopGuard("index.tsx:30")];
  now += 101;
  expect(again).toThrow("index.tsx:12");
  expect(other).not.toThrow();
});

it("starts again once the browser has had a turn, but not for an await alone", async () => {
  let now = 0;
  spyOn(performance, "now").mockImplementation(() => now);
  const look = loopGuard("index.tsx:40");
  now = 6000;
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  expect(look).not.toThrow();
  now += 6000;
  await Promise.resolve();
  expect(look).toThrow("index.tsx:40");
});
