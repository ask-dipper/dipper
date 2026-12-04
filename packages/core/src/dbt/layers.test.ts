// A drafted model's layer section (layers.ts): where Pipelines builds the project, a staging or
// intermediate model's draft adds the schema its folder builds in to dbt_project.yml.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { layerSection } from "./layers.ts";

const PROJECT = `# Sample Shop's own marts.
name: sample_shop
models:
  sample_shop:
    marts:
      +schema: marts
      +meta:
        schema_description: >
          Tables that Dipper's Cube model reads.
`;

/** The toolkit's own description of the staging schema, which a client's must match exactly. */
const SECTION =
  "Internal views, one per source entity: renamed, cast and lightly normalized raw data. Not a consumer interface.\n";

let repoDir: string;

beforeEach(async () => {
  repoDir = await mkdtemp(join(tmpdir(), "dipper-layers-"));
  await mkdir(join(repoDir, "transform"));
  await writeFile(join(repoDir, "transform", "dbt_project.yml"), PROJECT);
  await writeFile(join(repoDir, "client.yaml"), "version: 1\n");
});

describe("layerSection", () => {
  it("adds the staging section a project lacks, and keeps the rest", async () => {
    const added = await layerSection(repoDir, [
      "staging",
      "google_sheets",
      "stg_google_sheets__skus",
    ]);
    expect(added?.file).toBe("transform/dbt_project.yml");
    expect(added?.text).toContain("# Sample Shop's own marts.");
    expect(added?.text).toContain("Tables that Dipper's Cube model reads.");
    expect(parse(added?.text ?? "")).toMatchObject({
      models: {
        sample_shop: {
          marts: { "+schema": "marts" },
          staging: {
            "+schema": "staging",
            "+materialized": "view",
            "+meta": { schema_description: SECTION },
          },
        },
      },
    });
  });

  it("changes nothing for a folder that names its schema", async () => {
    await expect(layerSection(repoDir, ["marts", "dim_products"])).resolves.toBeUndefined();
  });

  it("changes nothing where Pipelines doesn't build the project", async () => {
    await rm(join(repoDir, "client.yaml"));
    await expect(layerSection(repoDir, ["staging", "x", "stg_x__y"])).resolves.toBeUndefined();
  });
});
