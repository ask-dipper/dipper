// Playwright stands in here, so this runs without Chromium; render.stack.test.ts drives the real one.
import { describe, expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";

import * as config from "../config.ts";

const playwright = {
  loads: 0,
  launch: vi.fn<() => Promise<unknown>>(),
};

await vi.mock("playwright", () => {
  playwright.loads += 1;
  return {
    chromium: { launch: playwright.launch },
    errors: { TimeoutError: Error },
  };
});

describe("capturePage", () => {
  it("loads Playwright only when it captures a page", async () => {
    const env = { PATH: "/bin" };
    const selection = vi.spyOn(config, "toolEnv").mockReturnValue(env);
    playwright.launch.mockRejectedValueOnce(new Error("Executable doesn't exist"));
    const { capturePage } = await import("./render.ts");
    expect(playwright.loads).toBe(0);

    expect(
      await rejectionOf(
        capturePage({ url: "http://127.0.0.1:1/apps/weekly-sales", format: "png" }),
      ),
    ).toMatchObject({
      code: "upstream",
      message: "Chromium didn't start. Run pnpm exec playwright install chromium-headless-shell.",
    });
    expect(playwright.loads).toBe(1);
    expect(selection).toHaveBeenCalledWith("chromium");
    expect(playwright.launch).toHaveBeenCalledWith({ env });
  });
  it("applies the drawing timeout after navigation commits", async () => {
    const screenshot = vi.fn(async () => Promise.resolve(Buffer.from("image")));
    const goto = vi.fn(async () => Promise.resolve());
    const waitForSelector = vi.fn(async () => Promise.resolve());
    playwright.launch.mockResolvedValueOnce({
      newPage: async () =>
        Promise.resolve({
          route: async () => Promise.resolve(),
          goto,
          waitForSelector,
          locator: () => ({ screenshot }),
        }),
      close: async () => Promise.resolve(),
    });
    const { capturePage } = await import("./render.ts");
    const url = "http://127.0.0.1:5173/apps/weekly-sales";
    expect(await capturePage({ url, format: "png" })).toEqual(Buffer.from("image"));
    expect(goto).toHaveBeenCalledWith(url, { waitUntil: "commit", timeout: 30_000 });
    expect(waitForSelector).toHaveBeenCalledWith("[data-ready]", {
      state: "attached",
      timeout: 150_000,
    });
  });
});
