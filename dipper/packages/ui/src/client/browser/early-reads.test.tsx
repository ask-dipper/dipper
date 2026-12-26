import { afterEach, expect, it, jest, mock, spyOn } from "bun:test";
import { api, callRoute } from "../api.ts";
import { endEarlyReads } from "./early-reads.ts";
import { PHONE, startPage } from "./page-start.ts";

afterEach(() => {
  mock.restore();
  jest.useRealTimers();
  globalThis.dipperReads = undefined;
});

/** One request already in flight by the time the Apps page asks for its list. */
function openingApps() {
  const reply = Promise.withResolvers<Response>();
  const signals: (AbortSignal | null | undefined)[] = [];
  const server = Object.assign(
    async (_path: unknown, init?: RequestInit) => {
      const signal = init?.signal;
      signals.push(signal);
      signal?.addEventListener("abort", () => {
        reply.reject(signal.reason);
      });
      return reply.promise;
    },
    { preconnect: () => undefined },
  );
  spyOn(globalThis, "fetch").mockImplementation(server);
  window.history.replaceState(null, "", "/apps");
  startPage([{ paths: ["/apps"], code: [], reads: [["app.list", {}]] }], [], PHONE, server);
  function answer(): void {
    reply.resolve(Response.json({ ok: true, result: [] }));
  }
  return { signals, answer };
}

it("stops an early read at the page's deadline without asking a second time", async () => {
  const { signals, answer } = openingApps();
  const deadline = new AbortController();
  spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  const list = api.listApps();
  deadline.abort();
  answer();
  expect(await list.catch((error: unknown) => error)).toMatchObject({
    message: "Dipper didn't answer within 150 seconds.",
  });
  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(true);
});

it("cancels the original read when the caller stops waiting", async () => {
  const { signals, answer } = openingApps();
  const caller = new AbortController();
  const list = callRoute("/api/commands/app.list", "POST", {}, caller.signal);
  caller.abort();
  answer();
  expect(await list.catch((error: unknown) => error)).toMatchObject({
    message: "The request was canceled.",
  });
  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(true);
});

it("releases an unclaimed read when it expires", () => {
  jest.useFakeTimers();
  const { signals, answer } = openingApps();
  endEarlyReads();
  jest.advanceTimersByTime(5000);
  answer();
  expect(signals[0]?.aborted).toBe(true);
  expect(globalThis.dipperReads).toBeUndefined();
});

it("leaves a claimed read alone when the window for taking it ends", async () => {
  jest.useFakeTimers();
  const { signals, answer } = openingApps();
  endEarlyReads();
  const list = api.listApps();
  jest.advanceTimersByTime(5000);
  answer();
  expect(await list).toEqual([]);
  expect(signals[0]?.aborted).toBe(false);
  expect(signals).toHaveLength(1);
});

it.each(["rejects", "resolves"])(
  "reports a timeout when the body %s after the deadline",
  async (outcome) => {
    const deadline = new AbortController();
    spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    const reading = Promise.withResolvers<undefined>();
    const body = Promise.withResolvers<unknown>();
    const response = Response.json({});
    spyOn(response, "json").mockImplementation(async () => {
      reading.resolve(undefined);
      return body.promise;
    });
    spyOn(globalThis, "fetch").mockResolvedValue(response);
    const list = api.listApps();
    await reading.promise;
    deadline.abort();
    if (outcome === "rejects") {
      body.reject(deadline.signal.reason);
    } else {
      body.resolve({ ok: true, result: [] });
    }
    expect(await list.catch((error: unknown) => error)).toMatchObject({
      message: "Dipper didn't answer within 150 seconds.",
    });
  },
);

it("does not use up an early reply for a caller that already left", async () => {
  const { signals, answer } = openingApps();
  const caller = new AbortController();
  caller.abort();
  answer();
  const stopped = callRoute("/api/commands/app.list", "POST", {}, caller.signal);
  expect(await stopped.catch((error: unknown) => error)).toMatchObject({
    message: "The request was canceled.",
  });
  expect(await api.listApps()).toEqual([]);
  expect(signals).toHaveLength(1);
});

it("stops forwarding cancellations once the caller has read the reply", async () => {
  const { signals, answer } = openingApps();
  const caller = new AbortController();
  answer();
  expect(await callRoute("/api/commands/app.list", "POST", {}, caller.signal)).toEqual([]);
  caller.abort();
  expect(signals[0]?.aborted).toBe(false);
});
