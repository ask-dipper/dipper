import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readMarts } from "../marts/dbt.ts";
import { sourceText } from "../pipes/declaration.ts";
import { readDeclaredSources } from "../sources/declared.ts";
import { declaredSources } from "./source-definitions.ts";
import { watchedColumns } from "./watched.ts";

test("models, source listings and snapshots agree on a pipe's columns and personal data after edits", async () => {
  const repo = await mkdtemp(join(tmpdir(), "dbt-declarations-"));
  const file = "transform/models/sources.yml";
  const columns = Object.fromEntries(
    Array.from({ length: 96 }, (_, i) => [`field_${String(i)}`, "text"]),
  );
  const generated = sourceText(
    { pipe: "shop", description: "The raw tables in raw_shop." },
    [{ name: "orders", rows: 0, columns, sample: [] }],
    { orders: ["field_95"] },
  );
  try {
    await mkdir(join(repo, "transform/models"), { recursive: true });
    await writeFile(join(repo, "transform/dbt_project.yml"), "name: probe\n");
    await writeFile(
      join(repo, "transform/models/stg_orders.sql"),
      "select * from {{ source('shop', 'orders') }}",
    );
    await writeFile(join(repo, file), generated);
    expect(await declaredSources(repo, [file])).toEqual([{ name: "shop", tables: ["orders"] }]);
    const [source] = await readDeclaredSources(repo);
    const fields = source?.tables[0]?.columns;
    expect(fields?.[0]).toEqual({ name: "field_0", type: "varchar", pii: false });
    expect(fields?.at(-1)).toEqual({ name: "field_95", type: "varchar", pii: true });
    expect((await readMarts(repo))[0]?.columns.at(-1)?.pii).toBe(true);
    const target = { source: "shop", table: "orders" };
    expect((await watchedColumns(repo, target)).at(-1)).toEqual({ name: "field_95", pii: true });

    // A change in the same file must retain hand-written models and column settings.
    const edited = `${generated.replace("pii: false", "pii: true # personal")}models:\n  - name: manual\n`;
    await writeFile(join(repo, file), edited);
    expect((await watchedColumns(repo, target))[0]).toEqual({ name: "field_0", pii: true });
    const [manual, staging] = await readMarts(repo);
    expect(manual?.name).toBe("manual");
    expect(staging?.columns[0]?.pii).toBe(true);

    await writeFile(join(repo, file), `${generated}sources: []\n`);
    expect(await rejectionOf(readMarts(repo))).toMatchObject({ code: "invalid_file" });
    expect(await rejectionOf(readDeclaredSources(repo))).toMatchObject({ code: "invalid_file" });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
