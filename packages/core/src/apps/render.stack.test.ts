// Needs Chromium (pnpm exec playwright install chromium-headless-shell), but no web server.
import { describe, expect, it } from "vitest";
import { capturePage } from "./render.ts";

describe("capturePage", () => {
  it("says the web server isn't running when nothing answers", async () => {
    await expect(
      capturePage({ url: "http://127.0.0.1:1/apps/weekly-sales", format: "png" }),
    ).rejects.toMatchObject({
      code: "upstream",
      message: "Can't open http://127.0.0.1:1. Is Dipper's web server running?",
    });
  });
});
