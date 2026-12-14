// guide.list and guide.get (concept/guide.md).
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { contextIn, supportContext } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const as = (email: string) => contextIn("/nowhere", email, CUBE);

describe("guide.list", () => {
  const overview: unknown = expect.objectContaining({
    name: "how-dipper-builds-a-pipeline",
    for: "everyone",
  });

  it("lists developer and public pages for developers and support accounts", async () => {
    const support = supportContext("/nowhere", CUBE);
    const viewerSupport = { ...support, person: { ...support.person, role: "viewer" as const } };
    for (const context of [as("omar@acme.com"), viewerSupport]) {
      const listed = await runCommand("guide.list", {}, context);
      const pages = listed.ok ? listed.result : undefined;
      expect(pages).toContainEqual(overview);
      expect(pages).toContainEqual<unknown>(
        expect.objectContaining({ name: "build-a-connector", for: "developers" }),
      );
    }
  });

  it("lists public pages and hides all developer pages from viewers and editors, including admins", async () => {
    for (const email of ["sam@acme.com", "nia@acme.com", "maya@acme.com"]) {
      const listed = await runCommand("guide.list", {}, as(email));
      const pages = listed.ok ? listed.result : undefined;
      expect(pages).toContainEqual(overview);
      expect(pages).not.toContainEqual<unknown>(expect.objectContaining({ for: "developers" }));
      for (const name of ["context", "discover"]) {
        expect(pages).toContainEqual<unknown>(expect.objectContaining({ name, for: "everyone" }));
      }
    }
  });
});

describe("guide.get", () => {
  it("loads a page with its file and text", async () => {
    const got = await runCommand("guide.get", { name: "load-data" }, as("omar@acme.com"));
    const commands: unknown = expect.arrayContaining(["load.start"]);
    const text: unknown = expect.stringContaining("## Start a load");
    expect(got).toMatchObject({
      ok: true,
      result: {
        title: "Load data",
        file: "dipper:docs/guide/load-data.md",
        for: "developers",
        commands,
        text,
      },
    });
  });

  it("answers a developers' page as missing to anyone else, and a page there isn't", async () => {
    const missing = {
      ok: false,
      error: {
        code: "not_found",
        message: "The guide has no page named load-data. guide.list gives the pages.",
      },
    } as const;
    expect(await runCommand("guide.get", { name: "load-data" }, as("sam@acme.com"))).toEqual(
      missing,
    );
    expect(
      await runCommand("guide.get", { name: "no-such-page" }, as("omar@acme.com")),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
