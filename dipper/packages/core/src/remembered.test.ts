import { expect, test } from "bun:test";
import { rememberedResults, type Work } from "./remembered.ts";

interface Sum {
  readonly parts: number[];
}

/** Work whose end the test decides, and what happened to it. */
function held() {
  const end = Promise.withResolvers<Sum>();
  const seen = { started: 0, stopped: false, turnOver: false };
  const work: Work<Sum> = {
    turn: async (run) => {
      try {
        return await run();
      } finally {
        seen.turnOver = true;
      }
    },
    compute: async (signal) => {
      seen.started += 1;
      signal.addEventListener("abort", () => {
        seen.stopped = true;
        end.reject(new Error("Stopped"));
      });
      return end.promise;
    },
  };
  return { ...end, seen, work };
}

const done = (parts: number[]): Work<Sum> => ({
  turn: async (run) => run(),
  compute: async () => Promise.resolve({ parts }),
});

test("everyone who asks for the same at once shares one piece of work and its frozen result", async () => {
  const get = rememberedResults<Sum>({ results: 4, size: 100 });
  const { work, seen, resolve } = held();
  const all = [1, 2, 3].map(async () => get("a", undefined, work));
  resolve({ parts: [1] });
  const results = await Promise.all(all);
  const [first] = results;
  expect(seen.started).toBe(1);
  expect(new Set(results).size).toBe(1);
  expect(() => first?.parts.push(2)).toThrow(TypeError);
  results.push(await get("a", undefined, done([9])));
  expect(new Set(results).size).toBe(1);
});

test("the least recently used results go first, by count and by size", async () => {
  const get = rememberedResults<Sum>({ results: 2, size: 40 });
  const a = await get("a", undefined, done([1]));
  await get("b", undefined, done([2]));
  expect(await get("a", undefined, done([8]))).toBe(a);
  await get("c", undefined, done([3]));
  expect(await get("a", undefined, done([8]))).toBe(a);
  expect(await get("b", undefined, done([8]))).toEqual({ parts: [8] });
  // {"parts":[1000000000,1000000000]} takes 33 of the 40 characters, and the last one too many.
  const long = await get("d", undefined, done([1e9, 1e9]));
  expect(await get("d", undefined, done([8]))).toBe(long);
  expect(await get("a", undefined, done([8]))).toEqual({ parts: [8] });
  await get("e", undefined, done([1e9, 1e9, 1e9, 1e9]));
  expect(await get("e", undefined, done([8]))).toEqual({ parts: [8] });
});
