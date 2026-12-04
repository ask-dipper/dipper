// Playwright stands in here, so this runs without Chromium; render.stack.test.ts drives the real one.
import { describe, expect, it, vi } from "vitest";

const playwright = vi.hoisted(() => ({ loads: 0 }));

vi.mock("playwright", () => {
  playwright.loads += 1;
  return {
    chromium: { launch: async () => Promise.reject(new Error("Executable doesn't exist")) },
    errors: { TimeoutError: Error },
  };
});

describe("capturePage", () => {
  it("loads Playwright only when it captures a page", async () => {
    const { capturePage } = await import("./render.ts");
    expect(playwright.loads).toBe(0);

    await expect(
      capturePage({ url: "http://127.0.0.1:1/apps/weekly-sales", format: "png" }),
    ).rejects.toMatchObject({
      code: "upstream",
      message: "Chromium didn't start. Run pnpm exec playwright install chromium-headless-shell.",
    });
    expect(playwright.loads).toBe(1);
  });
});
