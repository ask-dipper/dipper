// How captures share this machine's headless browsers, with none started.
import { describe, expect, it, vi } from "bun:test";
import { chromium } from "playwright";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { capturePage } from "./render.ts";

/** Stands in for Chromium: each launch waits to be ended, and then fails to start. */
function fakeLauncher() {
  const launches: PromiseWithResolvers<never>[] = [];
  vi.spyOn(chromium, "launch").mockImplementation(async () => {
    const launch = Promise.withResolvers<never>();
    launches.push(launch);
    return launch.promise;
  });
  return {
    launches,
    end: async (index: number) => {
      launches[index]?.reject(new Error("No browser."));
      await settled();
    },
  };
}

const settled = async () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 5);
  });

const capture = async (owner: string, signal?: AbortSignal) =>
  rejectionOf(
    capturePage({ url: "http://127.0.0.1:1/", format: "png", owner: `${owner}@acme.com`, signal }),
  );

describe("capturePage", () => {
  it("runs two browsers at most, one a person", async () => {
    const { launches, end } = fakeLauncher();
    const all = ["sam", "sam", "li", "maya"].map(async (owner) => capture(owner));
    await settled();
    expect(launches).toHaveLength(2);
    // Sam's and Li's run. Sam's second waits behind Maya's, since Sam had a turn.
    for (const [index, started] of [3, 4, 4, 4].entries()) {
      await end(index);
      expect(launches).toHaveLength(started);
    }
    for (const error of await Promise.all(all)) {
      expect(error.message).toMatch("Chromium didn't start.");
    }
  });

  it("never starts a browser for a caller that stopped waiting for its turn", async () => {
    const { launches, end } = fakeLauncher();
    const stop = new AbortController();
    const running = [capture("sam"), capture("li")];
    const waiting = capture("maya", stop.signal);
    await settled();
    stop.abort();
    expect((await waiting).message).toMatch("The caller stopped waiting");
    await end(0);
    await end(1);
    await Promise.all(running);
    expect(launches).toHaveLength(2);
  });
});
