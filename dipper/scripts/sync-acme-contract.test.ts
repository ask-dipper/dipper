import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  ACME_SOURCES,
  buildAcmeStagingContract,
  parseToolkitVersion,
  syncAcmeContract,
} from "./sync-acme-contract.ts";
import { tempFolder } from "./test/temp-folder.ts";

function makeFakeConnectorContract() {
  const bySource: Record<string, Record<string, { name: string; type: string }[]>> = {
    bigquery: {
      stg_bigquery__unused: [{ name: "id", type: "varchar" }],
    },
  };
  for (const source of ACME_SOURCES) {
    bySource[source] = {
      [`stg_${source}__items`]: [
        { name: "id", type: "varchar" },
        { name: "amount", type: "decimal(38, 9)" },
      ],
    };
  }
  return {
    staging: { by_source: bySource },
    coverage: {
      columns: [
        { name: "source", type: "varchar" },
        { name: "complete_until", type: "timestamp with time zone" },
      ],
    },
  };
}

describe("parseToolkitVersion", () => {
  it("extracts TOOLKIT_VERSION from toolkit.env", () => {
    expect(parseToolkitVersion("TOOLKIT_VERSION=2.1.1\nOTHER=foo\n")).toBe("2.1.1");
  });

  it("throws when TOOLKIT_VERSION is missing", () => {
    expect(() => parseToolkitVersion("OTHER=foo\n")).toThrow("TOOLKIT_VERSION");
  });
});

describe("buildAcmeStagingContract", () => {
  it("filters to Acme's sources, sorts tables alphabetically, and rejects missing sources", () => {
    const contract = buildAcmeStagingContract(makeFakeConnectorContract(), "2.1.1");
    expect(contract.toolkit_version).toBe("2.1.1");
    expect(Object.keys(contract.staging)).toHaveLength(ACME_SOURCES.length);
    expect(contract.staging["stg_bigquery__unused"]).toBeUndefined();
    expect(contract.staging["stg_loop_returns__items"]).toEqual([
      { name: "id", type: "varchar" },
      { name: "amount", type: "decimal(38, 9)" },
    ]);
    expect(contract.coverage).toEqual([
      { name: "source", type: "varchar" },
      { name: "complete_until", type: "timestamp with time zone" },
    ]);

    const incomplete = makeFakeConnectorContract();
    delete incomplete.staging.by_source["loop_returns"];
    expect(() => buildAcmeStagingContract(incomplete, "2.1.1")).toThrow("loop_returns");
  });
});

describe("syncAcmeContract", () => {
  it("detects drift from the repo's own Dipper Connectors before syncing", async () => {
    const repoRoot = await tempFolder();
    const connectorsDir = join(repoRoot, "connectors");
    await mkdir(join(connectorsDir, "examples", "sample-client"), { recursive: true });
    await mkdir(join(repoRoot, "dipper", "fixtures", "client", "generator"), { recursive: true });
    await writeFile(
      join(connectorsDir, "contract.json"),
      JSON.stringify(makeFakeConnectorContract()),
    );
    await writeFile(
      join(connectorsDir, "examples", "sample-client", "toolkit.env"),
      "TOOLKIT_VERSION=2.1.1\n",
    );

    const checkBefore = await syncAcmeContract({ repoRoot, check: true });
    expect(checkBefore.driftedFiles).toHaveLength(2);

    const synced = await syncAcmeContract({ repoRoot, check: false });
    expect(synced.driftedFiles).toHaveLength(2);
    expect(synced.toolkitVersion).toBe("2.1.1");
    expect(synced.tableCount).toBe(ACME_SOURCES.length);

    const checkAfter = await syncAcmeContract({ repoRoot, check: true });
    expect(checkAfter.driftedFiles).toEqual([]);

    const writtenToolkit = await readFile(
      join(repoRoot, "dipper", "fixtures", "client", "toolkit.env"),
      "utf8",
    );
    expect(writtenToolkit).toBe("TOOLKIT_VERSION=2.1.1\n");
  });
});
