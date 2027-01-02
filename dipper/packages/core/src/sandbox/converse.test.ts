import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import type { Envelope } from "../calls/command.ts";
import { converse } from "./converse.ts";
import { callLine, doneLine, fakeSandbox } from "./fake.ts";
import { LIMITS } from "./limits.ts";

const ok = async (): Promise<Envelope> => Promise.resolve({ ok: true, result: { rows: [] } });

describe("converse", () => {
  it("sends the script, answers each call, and returns how the run ended", async () => {
    const seen: string[] = [];
    const sandbox = fakeSandbox(async (run) => {
      seen.push((await run.read()) ?? "");
      run.write(callLine("query.run", { query: { measures: ["orders.count"] } }));
      seen.push((await run.read()) ?? "");
      run.write(doneLine({ printed: "hi\n", answer: "Done." }));
    });
    const calls: unknown[] = [];
    const finished = await converse(sandbox, {
      code: "print('hi')",
      call: async (name, input) => {
        calls.push([name, input]);
        return ok();
      },
    });
    expect(seen).toEqual([
      JSON.stringify({ code: "print('hi')" }),
      JSON.stringify({ envelope: { ok: true, result: { rows: [] } } }),
    ]);
    expect(calls).toEqual([["query.run", { query: { measures: ["orders.count"] } }]]);
    expect(finished).toMatchObject({
      done: { printed: "hi\n", answer: "Done." },
      calls: [{ command: "query.run", ok: true }],
    });
    expect(sandbox.stops).toBe(1);
  });

  it("stops a run over its limits and says which", async () => {
    const calling = fakeSandbox(async (run) => {
      await run.read();
      for (;;) {
        run.write(callLine("query.run"));
        if ((await run.read()) === undefined) {
          return;
        }
      }
    });
    const limits = { ...LIMITS, calls: 3, bytesIn: 1000 };
    expect((await rejectionOf(converse(calling, { code: "", call: ok, limits }))).message).toMatch(
      "The run stopped: it called more than 3 commands.",
    );
    const big = async (): Promise<Envelope> =>
      Promise.resolve({ ok: true, result: "x".repeat(600) });
    expect((await rejectionOf(converse(calling, { code: "", call: big, limits }))).message).toMatch(
      "it read more than",
    );
    const long = fakeSandbox(async (run) => {
      await run.read();
      run.write("x".repeat(200));
    });
    expect(
      (
        await rejectionOf(
          converse(long, { code: "", call: ok, limits: { ...LIMITS, bytesOut: 100 } }),
        )
      ).message,
    ).toMatch("it returned more than");
    const quiet = fakeSandbox(async (run) => {
      await run.read();
      await run.read();
    });
    expect(
      (await rejectionOf(converse(quiet, { code: "", call: ok, limits: { ...LIMITS, ms: 20 } })))
        .message,
    ).toMatch("it took longer than 0.02 seconds.");
    expect(quiet.stops).toBe(1);
  });

  it("refuses a line it can't read, and says why a run ended without finishing", async () => {
    const noisy = fakeSandbox(async (run) => {
      await run.read();
      run.write("hello\n");
    });
    expect((await rejectionOf(converse(noisy, { code: "", call: ok }))).message).toMatch(
      "it wrote a line Dipper couldn't read",
    );
    const wrong = fakeSandbox(async (run) => {
      await run.read();
      run.write('{"call": 3}\n');
    });
    expect((await rejectionOf(converse(wrong, { code: "", call: ok }))).message).toMatch(
      "couldn't read",
    );
    const broken = fakeSandbox(async (run) => {
      run.complain("Unable to find image 'dipper-sandbox:local'");
      await run.read();
    });
    expect(await rejectionOf(converse(broken, { code: "", call: ok }))).toMatchObject({
      code: "upstream",
      message: "The run ended without finishing. Unable to find image 'dipper-sandbox:local'",
    });
    const silent = fakeSandbox(async (run) => {
      await run.read();
    });
    expect(await rejectionOf(converse(silent, { code: "", call: ok }))).toMatchObject({
      message: "The run ended without finishing. It may have needed more than its 2 GB of memory.",
    });
  });

  it("starts nothing for a caller who had already stopped waiting", async () => {
    const waiting = fakeSandbox(async (run) => {
      await run.read();
      await run.read();
    });
    const limits = { ...LIMITS, ms: 500 };
    expect(
      await rejectionOf(
        converse(waiting, { code: "", call: ok, signal: AbortSignal.abort(), limits }),
      ),
    ).toMatchObject({ message: "The run was stopped before it finished." });
    expect(waiting.stops).toBe(0);
  });

  it("stops when the caller stops waiting", async () => {
    const stop = new AbortController();
    const waiting = fakeSandbox(async (run) => {
      await run.read();
      run.write(callLine("query.run"));
      await run.read();
    });
    const call = async (): Promise<Envelope> => {
      stop.abort();
      return ok();
    };
    expect(
      await rejectionOf(converse(waiting, { code: "", call, signal: stop.signal })),
    ).toMatchObject({
      code: "upstream",
      message: "The run was stopped before it finished.",
    });
  });
});
