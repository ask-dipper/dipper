import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../test/rejection.ts";
import type { Dipper } from "./dipper.ts";
import { kitFor, runPath, StepFailed, type Step, type StepReport } from "./steps.ts";

const people = { admin: "admin@e2e.test", developer: "dev@e2e.test" };
const kitOver = (call: Dipper, timeoutMs = 1000) =>
  kitFor(call, { people, marts: "DB.MARTS", patience: { timeoutMs, everyMs: 1 } });
const passing: Dipper = async () => Promise.resolve({ ok: true, result: { fine: true } });

describe("running a path", () => {
  it("stops at the first failed step and reports the rest as not run", async () => {
    const steps: Step[] = [
      { name: "one", run: async () => Promise.resolve("saw one") },
      {
        name: "two",
        run: async () => Promise.reject(new StepFailed("two broke")),
      },
      { name: "three", run: async () => Promise.resolve("never") },
    ];
    const told: StepReport[] = [];
    const report = await runPath("path", steps, {
      kit: kitOver(passing),
      tell: (step) => told.push(step),
    });
    expect(report.passed).toBe(false);
    expect(report.steps.map(({ outcome }) => outcome)).toEqual(["passed", "failed", "not run"]);
    expect(report.steps[1]?.said).toBe("two broke");
    expect(told).toHaveLength(3);
  });

  it("passes when every step does", async () => {
    const steps: Step[] = [{ name: "one", run: async () => Promise.resolve("saw one") }];
    const report = await runPath("path", steps, { kit: kitOver(passing), tell: () => undefined });
    expect(report).toMatchObject({ path: "path", passed: true });
  });

  it("lets an error that isn't a step's failure through", async () => {
    const steps: Step[] = [{ name: "one", run: async () => Promise.reject(new Error("bug")) }];
    expect(
      (await rejectionOf(runPath("path", steps, { kit: kitOver(passing), tell: () => undefined })))
        .message,
    ).toMatch("bug");
  });
});

describe("a step's kit", () => {
  it("returns a passed command's result and fails the step with a failed command's error", async () => {
    expect(await kitOver(passing).ok({ as: "a", command: "load.list" })).toEqual({
      fine: true,
    });
    const refusing: Dipper = async () =>
      Promise.resolve({ ok: false, code: "forbidden", message: "Only an admin." });
    expect(
      (await rejectionOf(kitOver(refusing).ok({ as: "dev", command: "source.add" }))).message,
    ).toMatch("source.add as dev failed (forbidden): Only an admin.");
  });

  it("looks again until the probe answers", async () => {
    let looks = 0;
    const found = await kitOver(passing).until("it", async () => {
      looks += 1;
      return Promise.resolve(looks === 3 ? "there" : undefined);
    });
    expect(found).toBe("there");
  });

  it("fails the step once the wait runs out", async () => {
    expect(
      (
        await rejectionOf(
          kitOver(passing, 5).until("the run to end", async () => Promise.resolve(undefined)),
        )
      ).message,
    ).toMatch("for the run to end");
  });
});
