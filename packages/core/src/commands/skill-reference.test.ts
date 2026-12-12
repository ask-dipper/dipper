// skill.reference (concept/plugins.md#fitted-to-the-client).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { onCalendar } from "../test/calendar.ts";
import { contextIn, fixtureRepo } from "./client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const SHOPIFY_SALES = { name: "shopify-sales" };
const Files = Type.Array(Type.Object({ path: Type.String(), text: Type.String() }));
const Reference = Type.Object({ dbt: Files, cubes: Files });

describe("skill.reference", () => {
  it("gives a plugin's files fitted to Acme, the same as Acme's own copies", async () => {
    const repoDir = await fixtureRepo();
    const got = await runCommand("skill.reference", SHOPIFY_SALES, {
      ...contextIn(repoDir, "omar@acme.com", CUBE),
    });
    if (!got.ok) {
      throw new Error(JSON.stringify(got.error));
    }
    const { dbt, cubes } = Value.Parse(Reference, got.result);
    const files = [...dbt, ...cubes];
    expect(files.map(({ path }) => path)).toContain(
      "transform/models/marts/shopify_sales/fct_orders.sql",
    );
    for (const { path, text } of files) {
      // Acme's cubes also hold the calendar join Dipper writes when a cube with a date is published.
      expect({ path, text: await readFile(join(repoDir, path), "utf8") }).toEqual({
        path,
        text: onCalendar(path, text),
      });
    }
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
        { name: "my-data" },
        contextIn(repoDir, "omar@acme.com", CUBE),
      ),
    ).toMatchObject({ ok: false, error: { code: "not_found" } });
  });
});
