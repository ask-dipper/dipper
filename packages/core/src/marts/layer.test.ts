// The layer a dbt model sits in: from the folders dipper.config.yaml names for each layer, or
// dbt's own layout, and outside those folders from its name.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { clientRepo } from "../commands/client-repo.ts";
import { DEFAULT_FOLDERS, layerOf, readLayerFolders } from "./layer.ts";

const byDefault = (inFolder: string) => layerOf(inFolder, DEFAULT_FOLDERS);

describe("a model's layer", () => {
  it("trusts the folder over the name", () => {
    expect(byDefault(join("marts", "stg_like_name.sql"))).toBe("mart");
    expect(byDefault(join("staging", "orders.yml"))).toBe("staging");
  });

  it("falls back to the name's prefix outside those folders", () => {
    expect(byDefault("stg_orders.sql")).toBe("staging");
    expect(byDefault(join("shopify", "INT_orders.sql"))).toBe("intermediate");
    expect(byDefault(join("reporting", "fct_orders.sql"))).toBe("mart");
    expect(byDefault("orders.sql")).toBe("mart");
  });

  it("goes by the deepest folder named for a layer", () => {
    const folders = { ...DEFAULT_FOLDERS, staging: [["marts", "prep"]] };
    expect(layerOf(join("marts", "prep", "orders.sql"), folders)).toBe("staging");
    expect(layerOf(join("marts", "orders.sql"), folders)).toBe("mart");
    expect(layerOf(join("staging", "stg_orders.sql"), folders)).toBe("staging");
    expect(layerOf(join("staging", "orders.sql"), folders)).toBe("mart");
  });
});

describe("the folders of each layer", () => {
  it("are dbt's own layout when dipper.config.yaml names none", async () => {
    expect(await readLayerFolders(await clientRepo(false))).toEqual(DEFAULT_FOLDERS);
  });

  it("are the client's where it names them, and dbt's for a layer it leaves out", async () => {
    const repoDir = await clientRepo(false);
    await writeFile(
      join(repoDir, "dipper.config.yaml"),
      "timezone: UTC\ndbt_layers:\n  staging: [base, prep/clean]\n  marts: [reporting]\n",
    );
    expect(await readLayerFolders(repoDir)).toEqual({
      staging: [["base"], ["prep", "clean"]],
      intermediate: [["intermediate"]],
      mart: [["reporting"]],
    });
  });

  it("refuses a folder outside the model path", async () => {
    const repoDir = await clientRepo(false);
    await writeFile(join(repoDir, "dipper.config.yaml"), "dbt_layers:\n  marts: [../other]\n");
    expect((await rejectionOf(readLayerFolders(repoDir))).message).toMatch(
      /dipper.config.yaml is invalid/u,
    );
  });
});
