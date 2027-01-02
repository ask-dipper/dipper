import { expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { readersOf } from "./uses.ts";

it("counts each ref() dbt renders as a reader, in an SQL comment or after quoted dashes too", async () => {
  const repo = await tempFolder();
  const models = join(repo, "transform/models");
  await mkdir(models, { recursive: true });
  await writeFile(join(repo, "transform/dbt_project.yml"), "name: acme\n");
  const sql = {
    orders: "select 1 as id",
    forced: "-- depends_on: {{ ref('orders') }}\nselect 1 as id",
    dashes: "select '--' as gap from {{ ref('orders') }}",
    joined: "select * from {{ ref('ord' ~ 'ers') }}",
    dropped: "{# {{ ref('orders') }} #} select 1 as id",
    named: "-- was ref('orders')\nselect 1 as id",
  };
  await Promise.all(
    Object.entries(sql).map(async ([name, text]) => writeFile(join(models, `${name}.sql`), text)),
  );
  expect((await readersOf(repo, "orders")).models).toEqual(["dashes", "forced", "joined"]);
});
