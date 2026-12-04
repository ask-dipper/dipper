// access.get: what the settings menu's dialogs offer. Editors get the groups an app can name;
// admins also get the people who could own it.
import { describe, expect, it } from "vitest";
import { startFakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, failed } from "./client-repo.ts";

// pii and lake are scopes, which an app can't name.
const GROUPS = [
  { name: "finance", description: "Margins" },
  { name: "marketing", description: "Ads" },
];

async function accessAs(email: string) {
  const fake = await startFakeCube();
  try {
    const repoDir = await clientRepo(false);
    return await runCommand("access.get", {}, contextIn(repoDir, email, fake.cube));
  } finally {
    fake.close();
  }
}

describe("access.get", () => {
  it("gives an editor the groups an app can name, each with its description, and no people", async () => {
    await expect(accessAs("li@acme.com")).resolves.toEqual({
      ok: true,
      result: { groups: GROUPS },
    });
  });

  it("also gives an admin every person, in the file's order", async () => {
    await expect(accessAs("maya@acme.com")).resolves.toEqual({
      ok: true,
      result: {
        groups: GROUPS,
        people: [
          "maya@acme.com",
          "li@acme.com",
          "omar@acme.com",
          "sam@acme.com",
          "nia@acme.com",
          "ana@acme.com",
        ],
      },
    });
  });

  it("answers an admin with the viewer role, who hands apps to new owners", async () => {
    const answer = await accessAs("nia@acme.com");
    expect(answer).toMatchObject({ ok: true, result: { groups: GROUPS } });
    expect(answer.ok && answer.result).toHaveProperty("people.1", "li@acme.com");
  });

  it("refuses a viewer, who changes no app's settings", async () => {
    await expect(accessAs("sam@acme.com")).resolves.toEqual(
      failed("forbidden", "access.get needs the editor role or higher, an admin."),
    );
  });
});
