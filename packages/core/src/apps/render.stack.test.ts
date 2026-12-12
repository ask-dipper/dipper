// Needs Chromium (pnpm exec playwright install chromium-headless-shell), but no web server.
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { capturePage } from "./render.ts";

describe("capturePage", () => {
  it("says the web server isn't running when nothing answers", async () => {
    expect(
      await rejectionOf(
        capturePage({ url: "http://127.0.0.1:1/apps/weekly-sales", format: "png" }),
      ),
    ).toMatchObject({
      code: "upstream",
      message: "Can't open http://127.0.0.1:1. Is Dipper's web server running?",
    });
  });
});
