// guide.list and guide.get (concept/guide.md).
import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { contextIn } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const as = (email: string) => contextIn("/nowhere", email, CUBE);

describe("guide.list", () => {
  it("lists every page for a developer", async () => {
    const listed = await runCommand("guide.list", {}, as("omar@acme.com"));
    expect(listed).toMatchObject({ ok: true });
    expect(JSON.stringify(listed)).toContain('"name":"build-a-connector"');
    expect(JSON.stringify(listed)).toContain('"name":"how-dipper-builds-a-pipeline"');
  });

  it("lists only the pages for everyone to a viewer, and to an admin without the developer role", async () => {
    for (const email of ["sam@acme.com", "nia@acme.com"]) {
      const listed = await runCommand("guide.list", {}, as(email));
      expect(listed).toMatchObject({
        ok: true,
        result: [
          { name: "chat-settings", for: "everyone" },
          { name: "freshness", for: "everyone" },
          { name: "how-dipper-builds-a-pipeline", for: "everyone" },
          { name: "runs-and-the-queue", for: "everyone" },
        ],
      });
    }
  });
});

describe("guide.get", () => {
  it("loads a page with its file and text", async () => {
    const got = await runCommand("guide.get", { name: "load-data" }, as("omar@acme.com"));
    expect(got).toMatchObject({
      ok: true,
      result: { title: "Load data", file: "dipper:docs/guide/load-data.md", for: "developers" },
    });
    expect(JSON.stringify(got)).toContain("load.start");
    expect(JSON.stringify(got)).toContain("## Steps");
  });

  it("answers a developers' page as missing to anyone else, and a page there isn't", async () => {
    const missing = {
      ok: false,
      error: {
        code: "not_found",
        message: "The guide has no page named load-data. guide.list gives the pages.",
      },
    };
    await expect(
      runCommand("guide.get", { name: "load-data" }, as("sam@acme.com")),
    ).resolves.toEqual(missing);
    await expect(
      runCommand("guide.get", { name: "no-such-page" }, as("omar@acme.com")),
    ).resolves.toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
