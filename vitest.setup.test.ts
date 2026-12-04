import { describe, expect, test } from "vitest";

describe("the test setup", () => {
  test("blocks connections to other machines", async () => {
    await expect(fetch("https://example.com")).rejects.toThrow("fetch failed");
    await expect(
      fetch("https://example.com").catch((error: unknown) => error),
    ).resolves.toMatchObject({
      cause: { message: "Tests run offline, but this test tried to connect to example.com." },
    });
  });
});
