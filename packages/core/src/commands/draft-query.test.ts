import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, repoWithModel, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);

async function withDraftDir() {
  const repoDir = await repoWithModel();
  await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
  await writeFile(
    join(repoDir, "transform/models/marts/_marts.yml"),
    `version: 2
models:
  - name: fct_orders
    columns:
      - name: channel
        data_type: varchar
      - name: order_value
        data_type: decimal
`,
  );
  const cubeDrafts = await mkdtemp(join(tmpdir(), "dipper-draft-query-"));
  const who = { ...authorIn(fake, "omar@acme.com", repoDir), cubeDrafts };
  return {
    who,
    cleanup: async () => {
      await rm(cubeDrafts, { recursive: true, force: true });
    },
  };
}

describe("draft.query", () => {
  it("fails clearly when there are no open Cube drafts", async () => {
    const { who, cleanup } = await withDraftDir();
    try {
      expect(await runCommand("draft.query", { measures: ["orders.count"] }, who)).toMatchObject({
        ok: false,
        error: { code: "not_found" },
      });
    } finally {
      await cleanup();
    }
  });

  it("queries a drafted metric split by a drafted dimension on a dateless cube", async () => {
    const { who, cleanup } = await withDraftDir();
    try {
      expect(await runCommand("metric.draft", BIG, who)).toMatchObject({ ok: true });
      expect(
        await runCommand(
          "dimension.draft",
          {
            cube: "orders",
            name: "channel",
            column: "channel",
            title: "Channel",
            type: "string",
          },
          who,
        ),
      ).toMatchObject({ ok: true });

      fake.draftMembers.set("everyone", [
        { name: "orders.big_orders", kind: "measure" },
        { name: "orders.channel", kind: "dimension", type: "string" },
      ]);
      fake.replies.push({
        annotation: {
          measures: { "orders.big_orders": { title: "Big orders", type: "number" } },
          dimensions: { "orders.channel": { title: "Channel", type: "string" } },
          timeDimensions: {},
        },
        data: [
          { "orders.channel": "web", "orders.big_orders": "7" },
          { "orders.channel": "pos", "orders.big_orders": "3" },
        ],
      });

      const outcome = await runCommand(
        "draft.query",
        { measures: ["orders.big_orders"], dimensions: ["orders.channel"] },
        who,
      );
      expect(outcome).toMatchObject({
        ok: true,
        result: {
          rows: [
            { "orders.channel": "web", "orders.big_orders": 7 },
            { "orders.channel": "pos", "orders.big_orders": 3 },
          ],
        },
      });
      const outcomeText = JSON.stringify(outcome);
      expect(outcomeText).toContain('{"kind":"metric","name":"orders.big_orders","version":1}');
      expect(outcomeText).toContain('{"kind":"dimension","name":"orders.channel","version":1}');
    } finally {
      await cleanup();
    }
  });

  it("scopes explicitly requested drafts and pulls in dependent open member drafts", async () => {
    const { who, cleanup } = await withDraftDir();
    try {
      expect(await runCommand("metric.draft", BIG, who)).toMatchObject({ ok: true });
      expect(
        await runCommand(
          "metric.draft",
          {
            cube: "orders",
            name: "big_share",
            title: "Big share",
            description: "Share of orders over $200.",
            type: "number",
            sql: "{big_orders} / NULLIF({count}, 0)",
            format: "percent",
            better: "higher",
          },
          who,
        ),
      ).toMatchObject({ ok: true });

      fake.draftMembers.set("everyone", [
        { name: "orders.big_share", kind: "measure" },
        { name: "orders.big_orders", kind: "measure" },
      ]);
      fake.replies.push({
        annotation: {
          measures: { "orders.big_share": { title: "Big share", type: "number" } },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "orders.big_share": "0.25" }],
      });

      const outcome = await runCommand(
        "draft.query",
        {
          measures: ["orders.big_share"],
          drafts: [{ kind: "metric", name: "orders.big_share" }],
        },
        who,
      );
      expect(outcome).toMatchObject({
        ok: true,
        result: {
          rows: [{ "orders.big_share": 0.25 }],
        },
      });
      const outcomeText = JSON.stringify(outcome);
      expect(outcomeText).toContain('{"kind":"metric","name":"orders.big_orders","version":1}');
      expect(outcomeText).toContain('{"kind":"metric","name":"orders.big_share","version":1}');
    } finally {
      await cleanup();
    }
  });

  it("rejects viewers without developer access", async () => {
    const { who, cleanup } = await withDraftDir();
    try {
      const sam = { ...authorIn(fake, "sam@acme.com", who.repoDir), cubeDrafts: who.cubeDrafts };
      expect(await runCommand("draft.query", { measures: ["orders.count"] }, sam)).toMatchObject({
        ok: false,
        error: { code: "forbidden" },
      });
    } finally {
      await cleanup();
    }
  });
});
