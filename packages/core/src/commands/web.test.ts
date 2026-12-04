import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

describe("web.read", () => {
  it("says so where nothing reads the web, and refuses a URL that isn't http", async () => {
    const context = contextIn("/nowhere", "sam@acme.com", CUBE);
    await expect(runCommand("web.read", { url: "https://acme.example" }, context)).resolves.toEqual(
      {
        ok: false,
        error: { code: "upstream", message: "Reading web pages isn't set up here." },
      },
    );
    await expect(
      runCommand("web.read", { url: "file:///etc/passwd" }, context),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
