// skill.reference (concept/plugins.md#fitted-to-the-client).
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { contextIn, fixtureRepo } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SHOPIFY_SALES = { name: "shopify-sales" };
describe("skill.reference", () => {
  it("no longer supplies Shopify templates even to a developer", async () => {
    const repoDir = await fixtureRepo();
    const got = await runCommand(
      "skill.reference",
      SHOPIFY_SALES,
      contextIn(repoDir, "omar@acme.com", CUBE),
    );
    expect(got).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("is for developers", async () => {
    const repoDir = await fixtureRepo();
    expect(
      await runCommand("skill.reference", SHOPIFY_SALES, contextIn(repoDir, "sam@acme.com", CUBE)),
    ).toMatchObject({ ok: false, error: { code: "forbidden" } });
  });

  it("refuses a skill without reference files", async () => {
    const repoDir = await fixtureRepo();
    expect(
      await runCommand(
        "skill.reference",
        { name: "set-up-dipper" },
        contextIn(repoDir, "omar@acme.com", CUBE),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
