// How captures share this machine's headless browsers, with none started.
import { afterEach, describe, expect, it, vi } from "bun:test";
import { chromium } from "playwright";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { RENDER_LIMIT_MS } from "./render-limits.ts";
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

afterEach(() => {
  vi.restoreAllMocks();
});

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

  it("waits out the longest a job ahead may take, and only then signs in to the page", async () => {
    const { launches, end } = fakeLauncher();
    const waits = vi.spyOn(globalThis, "setTimeout");
    const first = capture("sam");
    const renderToken = vi.fn(() => "token");
    const url = "http://127.0.0.1:1/";
    const target = { url, format: "png", owner: "sam@acme.com", renderToken } as const;
    const second = rejectionOf(capturePage(target));
    await settled();
    // Open, load and draw, paint, draw again at full height, paint, and make the file.
    const longest = 30_000 + 150_000 + 10_000 + 150_000 + 10_000 + 60_000;
    const refusals = waits.mock.calls.filter(([, ms = 0]) => ms >= 10_000);
    expect(refusals).toHaveLength(1);
    for (const [refuse, ms = 0] of refusals) {
      // The web page gives up at this limit, so a wait and the job after it must fit in it.
      expect(ms + longest).toBeLessThanOrEqual(RENDER_LIMIT_MS);
      if (ms <= longest) {
        refuse();
      }
    }
    expect(launches).toHaveLength(1);
    // A token made before the wait could run out during it.
    expect(renderToken).not.toHaveBeenCalled();
    await end(0);
    expect(launches).toHaveLength(2);
    expect(renderToken).toHaveBeenCalledTimes(1);
    await end(1);
    expect((await second).message).toMatch("Chromium didn't start.");
    await first;
  });
});
