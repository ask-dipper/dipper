import { describe, expect, it } from "vitest";
import type { Envelope } from "../command.ts";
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
    await expect(converse(calling, { code: "", call: ok, limits })).rejects.toThrow(
      "The run stopped: it called more than 3 commands.",
    );
    const big = async (): Promise<Envelope> =>
      Promise.resolve({ ok: true, result: "x".repeat(600) });
    await expect(converse(calling, { code: "", call: big, limits })).rejects.toThrow(
      "it read more than",
    );
    const long = fakeSandbox(async (run) => {
      await run.read();
      run.write("x".repeat(200));
    });
    await expect(
      converse(long, { code: "", call: ok, limits: { ...LIMITS, bytesOut: 100 } }),
    ).rejects.toThrow("it returned more than");
    const quiet = fakeSandbox(async (run) => {
      await run.read();
      await run.read();
    });
    await expect(
      converse(quiet, { code: "", call: ok, limits: { ...LIMITS, ms: 20 } }),
    ).rejects.toThrow("it took longer than 0.02 seconds.");
    expect(quiet.stops).toBe(1);
  });

  it("refuses a line it can't read, and says why a run ended without finishing", async () => {
    const noisy = fakeSandbox(async (run) => {
      await run.read();
      run.write("hello\n");
    });
    await expect(converse(noisy, { code: "", call: ok })).rejects.toThrow(
      "it wrote a line Dipper couldn't read",
    );
    const wrong = fakeSandbox(async (run) => {
      await run.read();
      run.write('{"call": 3}\n');
    });
    await expect(converse(wrong, { code: "", call: ok })).rejects.toThrow("couldn't read");
    const broken = fakeSandbox(async (run) => {
      run.complain("Unable to find image 'dipper-sandbox:local'");
      await run.read();
    });
    await expect(converse(broken, { code: "", call: ok })).rejects.toMatchObject({
      code: "upstream",
      message: "The run ended without finishing. Unable to find image 'dipper-sandbox:local'",
    });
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
    await expect(converse(waiting, { code: "", call, signal: stop.signal })).rejects.toMatchObject({
      code: "upstream",
      message: "The run was stopped before it finished.",
    });
  });
});
