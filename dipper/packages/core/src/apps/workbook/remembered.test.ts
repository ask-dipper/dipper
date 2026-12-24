import { expect, test } from "bun:test";
import { rejectionOf } from "../../../../../scripts/test/rejection.ts";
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

test("one caller leaving keeps the work and its turn while another waits, and the last one ends both", async () => {
  const get = rememberedResults<Sum>({ results: 4, size: 100 });
  const { work, seen, resolve } = held();
  const stop = new AbortController();
  const first = rejectionOf(get("a", stop.signal, work));
  const second = get("a", undefined, work);
  stop.abort();
  await Bun.sleep(5);
  expect(seen).toEqual({ started: 1, stopped: false, turnOver: false });
  resolve({ parts: [1] });
  expect(await second).toEqual({ parts: [1] });
  expect(await first).toMatchObject({ code: "upstream" });

  const alone = held();
  const leave = new AbortController();
  const left = rejectionOf(get("b", leave.signal, alone.work));
  leave.abort();
  await left;
  expect(alone.seen).toEqual({ started: 1, stopped: true, turnOver: true });
  // Work that was stopped isn't there to join.
  expect(await get("b", undefined, done([2]))).toEqual({ parts: [2] });
});

test("someone who waited for a turn gets the result that came meanwhile", async () => {
  const get = rememberedResults<Sum>({ results: 4, size: 100 });
  const turn = Promise.withResolvers<undefined>();
  const waiting = get("a", undefined, {
    ...done([9]),
    turn: async (run) => turn.promise.then(run),
  });
  const first = await get("a", undefined, done([1]));
  turn.resolve(undefined);
  expect(await waiting).toBe(first);
});

test("a failure is not kept", async () => {
  const get = rememberedResults<Sum>({ results: 4, size: 100 });
  const { work, reject } = held();
  const failed = rejectionOf(get("a", undefined, work));
  reject(new Error("Circular"));
  expect(await failed).toMatchObject({ message: "Circular" });
  expect(await get("a", undefined, done([1]))).toEqual({ parts: [1] });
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
