import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { clientRepo } from "../commands/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn } from "../test/metric-repo.ts";
import { existingDbtModels } from "./tables.ts";

const fake = fakeCube();

it.each([
  ["snowflake", 'from "ANALYTICS".information_schema.tables'],
  ["motherduck", 'from "analytics".information_schema.tables'],
])("reads %s's catalog by the name its database goes by", async (kind, from) => {
  const cubeDrafts = await tempFolder();
  const context = {
    ...authorIn(fake, "omar@acme.com", await clientRepo(true)),
    cubeDrafts,
    warehouse: { kind, database: "analytics" },
  };
  fake.members.set("everyone", [
    { name: "dipper_raw_look.table_name", kind: "dimension", type: "string" },
  ]);
  let probe = "";
  fake.replies.push(() => {
    const [draft = ""] = readdirSync(cubeDrafts);
    probe = readFileSync(join(cubeDrafts, draft, "cubes/dipper_raw_look.yml"), "utf8");
    return {
      annotation: {
        measures: {},
        dimensions: { "dipper_raw_look.table_name": { type: "string", title: "" } },
        timeDimensions: {},
      },
      data: [{ "dipper_raw_look.table_name": "fct_gone" }],
    };
  });
  expect(await existingDbtModels(context, ["fct_gone", "fct_never"])).toEqual(["fct_gone"]);
  expect(probe.replaceAll('\\"', '"')).toContain(from);
});
