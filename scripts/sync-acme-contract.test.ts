import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import {
  ACME_SOURCES,
  buildAcmeStagingContract,
  findPipelinesDir,
  parseToolkitVersion,
  syncAcmeContract,
} from "./sync-acme-contract.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakePipelinesContract() {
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
    const contract = buildAcmeStagingContract(makeFakePipelinesContract(), "2.1.1");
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

    expect(() =>
      buildAcmeStagingContract(makeFakePipelinesContract(), "2.1.1", ["nonexistent"]),
    ).toThrow("nonexistent");
  });
});

describe("findPipelinesDir & syncAcmeContract", () => {
  it("walks ancestor directories and detects drift in --check mode before syncing", async () => {
    const workspace = await makeTempDir("sync-acme-");
    const pipelinesDir = join(workspace, "pipelines");
    const repoRoot = join(workspace, "dipper", ".worktrees", "demo");
    await mkdir(join(pipelinesDir, "examples", "sample-client"), { recursive: true });
    await mkdir(join(repoRoot, "fixtures", "client", "generator"), { recursive: true });
    await writeFile(
      join(pipelinesDir, "contract.json"),
      JSON.stringify(makeFakePipelinesContract()),
    );
    await writeFile(
      join(pipelinesDir, "examples", "sample-client", "toolkit.env"),
      "TOOLKIT_VERSION=2.1.1\n",
    );

    expect(findPipelinesDir(repoRoot)).toBe(pipelinesDir);

    const checkBefore = await syncAcmeContract({ repoRoot, check: true });
    expect(checkBefore.changed).toBe(true);
    expect(checkBefore.driftedFiles).toHaveLength(2);

    const synced = await syncAcmeContract({ repoRoot, check: false });
    expect(synced.changed).toBe(true);
    expect(synced.toolkitVersion).toBe("2.1.1");
    expect(synced.tableCount).toBe(ACME_SOURCES.length);

    const checkAfter = await syncAcmeContract({ repoRoot, check: true });
    expect(checkAfter.changed).toBe(false);
    expect(checkAfter.driftedFiles).toEqual([]);

    const writtenToolkit = await readFile(
      join(repoRoot, "fixtures", "client", "toolkit.env"),
      "utf8",
    );
    expect(writtenToolkit).toBe("TOOLKIT_VERSION=2.1.1\n");
  });
});
