import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

describe("web.read", () => {
  it("says so where nothing reads the web, and refuses a URL that isn't http", async () => {
    const context = contextIn("/nowhere", "sam@acme.com", CUBE);
    expect(await runCommand("web.read", { url: "https://acme.example" }, context)).toEqual({
      ok: false,
      error: { code: "upstream", message: "Reading web pages isn't set up here." },
    });
    expect(await runCommand("web.read", { url: "file:///etc/passwd" }, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });
});
