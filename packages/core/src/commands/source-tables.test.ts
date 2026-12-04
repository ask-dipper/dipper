import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { contractWithoutStaging, messageOf, setUp } from "../test/sources.ts";

describe("source.tables", () => {
  it("lists each source's tables by name, with how many columns each has", async () => {
    const { context } = await setUp();
    await expect(runCommand("source.tables", {}, context)).resolves.toEqual({
      ok: true,
      result: {
        schema: "<DBT_NAMESPACE>_staging",
        sources: [
          {
            source: "klaviyo",
            added: false,
            tables: [
              {
                name: "stg_klaviyo__metrics",
                dbtRef: "{{ ref('stg_klaviyo__metrics') }}",
                columnCount: 2,
              },
            ],
          },
          {
            source: "shopify_orders",
            added: true,
            tables: [
              {
                name: "stg_shopify_orders__order_tags",
                dbtRef: "{{ ref('stg_shopify_orders__order_tags') }}",
                columnCount: 3,
              },
              {
                name: "stg_shopify_orders__orders",
                dbtRef: "{{ ref('stg_shopify_orders__orders') }}",
                columnCount: 3,
              },
            ],
          },
        ],
      },
    });
  });

  it("gives every column of a named source's tables", async () => {
    const { context } = await setUp();
    const answer = await runCommand("source.tables", { source: "klaviyo" }, context);
    expect(answer).toEqual({
      ok: true,
      result: {
        schema: "<DBT_NAMESPACE>_staging",
        sources: [
          {
            source: "klaviyo",
            added: false,
            tables: [
              {
                name: "stg_klaviyo__metrics",
                dbtRef: "{{ ref('stg_klaviyo__metrics') }}",
                columnCount: 2,
                columns: [
                  { name: "metric_id", type: "varchar" },
                  { name: "metric_name", type: "varchar" },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  it("finds a word in table and column names, whatever its case", async () => {
    const { context } = await setUp();
    const answer = await runCommand("source.tables", { search: "TAG" }, context);
    expect(answer).toEqual({
      ok: true,
      result: {
        schema: "<DBT_NAMESPACE>_staging",
        sources: [
          {
            source: "shopify_orders",
            added: true,
            tables: [
              {
                name: "stg_shopify_orders__order_tags",
                dbtRef: "{{ ref('stg_shopify_orders__order_tags') }}",
                columnCount: 3,
                columns: [{ name: "tag", type: "varchar" }],
              },
            ],
          },
        ],
      },
    });
  });

  it("searches within a named source and keeps a matching table's every column", async () => {
    const { context } = await setUp();
    const answer = await runCommand(
      "source.tables",
      { source: "shopify_orders", search: "created" },
      context,
    );
    expect(answer).toMatchObject({
      result: {
        sources: [{ tables: [{ name: "stg_shopify_orders__orders", columns: { length: 3 } }] }],
      },
    });
  });

  it("answers with no sources when nothing holds the word", async () => {
    const { context } = await setUp();
    await expect(runCommand("source.tables", { search: "weather" }, context)).resolves.toEqual({
      ok: true,
      result: { schema: "<DBT_NAMESPACE>_staging", sources: [] },
    });
  });

  it("names the sources there are when asked for one there isn't", async () => {
    const { context } = await setUp();
    const answer = await runCommand("source.tables", { source: "zendesk" }, context);
    expect(messageOf(answer)).toBe(
      "Pipelines publishes no tables for a source named zendesk. It publishes them for klaviyo, shopify_orders.",
    );
  });

  it("says so when this Pipelines publishes no tables", async () => {
    const { context } = await setUp();
    const contract = await contractWithoutStaging();
    const older = { ...context, sources: { contract, settingsDir: "/nowhere" } };
    expect(messageOf(await runCommand("source.tables", {}, older))).toBe(
      "This Pipelines version doesn't publish its sources' tables. Upgrade Pipelines to see them.",
    );
  });

  it("is for developers", async () => {
    const { context } = await setUp("sam@acme.com");
    await expect(runCommand("source.tables", {}, context)).resolves.toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});
