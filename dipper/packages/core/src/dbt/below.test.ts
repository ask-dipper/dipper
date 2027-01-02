import { describe, expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDraftStores } from "../commands/draft.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { contextIn } from "../test/client-repo.ts";
import { chainFiles } from "./below.ts";
import { DBT_DRAFTS, SEED_DRAFTS, SNAPSHOT_DRAFTS } from "./stored.ts";
import { dbtDraftSummary } from "./summary.ts";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";

const fake = fakeCube();

describe("chainFiles with seed and snapshot drafts", () => {
  it("chains open dbt.seed and dbt.snapshot drafts referenced via ref()", async () => {
    const repoDir = await tempFolder();
    await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
    await mkdir(join(repoDir, "transform/seeds"), { recursive: true });
    await mkdir(join(repoDir, "transform/snapshots"), { recursive: true });
    await writeFile(
      join(repoDir, "access.yaml"),
      "people:\n  - email: omar@acme.com\n    role: developer\n    groups: [everyone]\n",
    );
    await writeFile(
      join(repoDir, "transform/dbt_project.yml"),
      `name: test\nmodel-paths: ["models"]\nseed-paths: ["seeds"]\nsnapshot-paths: ["snapshots"]\n`,
    );
    await writeFile(
      join(repoDir, "transform/models/marts/_marts.yml"),
      `version: 2
models:
  - name: dim_products
    columns:
      - name: product_id
        description: Product ID.
        data_type: varchar
        meta: { pii: false }
      - name: price
        description: Unit price.
        data_type: decimal
        meta: { pii: false }
`,
    );
    const draftStores = openDraftStores(() => memoryDrafts());
    const context = {
      ...contextIn(repoDir, "omar@acme.com", fake.cube),
      draftStores,
    };
    await saveDraft(SEED_DRAFTS, context, {
      definition: {
        seed: "exchange_tags",
        description: "Order tags that denote exchanges.",
        csv: "tag\n",
        columns: [{ name: "tag", type: "varchar", description: "Tag value.", pii: false }],
      },
      expected: undefined,
    });
    await saveDraft(SNAPSHOT_DRAFTS, context, {
      definition: {
        snapshot: "snap_products",
        description: "History of product prices.",
        watches: { ref: "dim_products" },
        key: "product_id",
        checkCols: ["price"],
      },
      expected: undefined,
    });
    const modelDraft = {
      model: "fct_exchanges",
      description: "Orders matching exchange tags.",
      sql: "select * from {{ ref('exchange_tags') }} join {{ ref('snap_products') }} on true",
      columns: [{ name: "tag", type: "varchar", description: "Tag value.", pii: false }],
    };
    await saveDraft(DBT_DRAFTS, context, { definition: modelDraft, expected: undefined });
    const chained = await chainFiles(context, modelDraft);
    expect(chained.with).toEqual([
      { model: "exchange_tags", kind: "dbt.seed", version: 1 },
      { model: "snap_products", kind: "dbt.snapshot", version: 1 },
    ]);
    const paths = chained.files.map((file) => file.file);
    expect(paths).toContain("transform/seeds/exchange_tags.csv");
    expect(paths).toContain("transform/seeds/exchange_tags.yml");
    expect(paths).toContain("transform/snapshots/snap_products.yml");
    const { summary, othersEdit } = (await dbtDraftSummary(context, "fct_exchanges", 1)) ?? {};
    expect(othersEdit).toBe(false);
    const recased = { ...context, person: { ...context.person, email: "Omar@Acme.com" } };
    expect(await dbtDraftSummary(recased, "fct_exchanges", 1)).toMatchObject({ othersEdit: false });
    const other = { ...context, person: { ...context.person, email: "li@acme.com" } };
    expect(await dbtDraftSummary(other, "fct_exchanges", 1)).toMatchObject({ othersEdit: true });
    expect(summary).toContain("dbt seed exchange_tags");
    expect(summary).toContain("dbt snapshot snap_products");
  });
});
