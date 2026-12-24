import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { NODE } from "../test/node.ts";
import { countReaches, scanned } from "./boundary.ts";
import { ROOT } from "./files.ts";

test.each([
  ['import contract from "../../../connectors/contract.json";', 1],
  ["COPY connectors/packages/ingestion /app", 1],
  ['git -C "$root/connectors" status', 1],
  ["dir=${CONNECTORS_DIR:-$root/../connectors}", 1],
  ['readFileSync(join(ROOT, "connectors", "contract.json"))', 1],
  ['join(resolve(ROOT, ".."), "connectors")', 1],
  ["contract = root / 'connectors' / 'contract.json'", 1],
  ['compose="$connectors/deploy/compose"', 1],
  ["compose=${connectors}/deploy/compose", 1],
  ['git -C "$connectors" show HEAD:VERSION', 1],
  ["cd connectors && ./scripts/platform", 1],
  ["    working-directory: connectors", 1],
  ['spawnSync("git", ["status"], { cwd: "connectors" });', 1],
  ["COPY connectors /connectors-src", 1],
  ["ADD --chown=node ./connectors /src", 1],
  ["    build: connectors", 1],
  ["          path: ./connectors", 1],
  ["uv run --project connectors pytest", 1],
  ["uv run --directory=connectors pytest", 1],
  ['const FOLDER = "connectors";', 1],
  ["FOLDER = 'connectors'  # The other side", 1],
  ["export folder=connectors", 1],
  ["from analytics_ingestion.kit import runtime", 1],
  ["import analytics_transformations, analytics_client_config", 2],
  ["entrypoint: [python, -m, tests.history_trim_fixture]", 1],
])("%s reaches into Dipper Connectors", (text, count) => {
  expect(countReaches(text, "any-file")).toBe(count);
});

test.each([
  "env_file=$HOME/.dipper/clients/$name/connectors/connectors.env",
  "# Settings are in ~/.dipper/clients/<client>/connectors.",
  "https://github.com/ask-dipper/dipper/blob/main/connectors/docs/lake-move.md",
  "[Dipper Connectors](https://github.com/ask-dipper/dipper/tree/main/connectors)",
  'staged -- ":!:connectors/**"',
  '- "!connectors/**"',
  "git diff --quiet A B -- . ':!connectors'",
  '-f "$root/stack/e2e/connectors.compose.yaml"',
  '"connectors": [{ "name": "load" }]',
  'schema = "connectors" if name == "coverage" else STAGING',
  'mode: "connectors" | "bucket" = "connectors"',
  "COPY --from=connectors /app /app",
  "COPY packages /src/connectors-client",
  'if (side === "connectors") {',
  "Unreleased beyond ${connectors.latest}",
  "DIPPER_LAKE_VOLUME=analytics-connectors-development_lake",
  "The Dipper Connectors checkout has no nightly tag.",
])("%s does not", (text) => {
  expect(countReaches(text, "any-file")).toBe(0);
});

test.each([
  ["!connectors", 1],
  ["!/connectors/packages", 1],
  ["!**/connectors/**", 1],
  ["**\nconnectors/\nconnectors/packages", 0],
  ["!stack/e2e/connectors.compose.yaml", 0],
])("a .dockerignore with %j lets in %i Dipper Connectors paths", (text, count) => {
  expect(countReaches(text, "stack/sandbox/Dockerfile.dockerignore")).toBe(count);
  expect(countReaches(text, ".dockerignore")).toBe(count);
});

test("prose, fixture data, and the check itself are not scanned", () => {
  const files = [
    "docs/new-client.md",
    "packages/core/src/dagster/fixtures/listing.json",
    "scripts/checks/boundary.ts",
    "scripts/checks/boundary.test.ts",
    "fixtures/client/generator/acme_seed/load.py",
    "stack/e2e.sh",
  ];
  expect(files.filter(scanned)).toEqual(files.slice(4));
});

test("Dipper's hooks and workflows at the root are scanned, and Dipper Connectors' are not", () => {
  const repo = mkdtempSync(join(tmpdir(), "dipper-boundary-"));
  try {
    const cwd = join(repo, "dipper");
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    };
    for (const name of ["boundary.ts", "ratchet.ts", "files.ts"]) {
      cpSync(resolve(ROOT, "scripts/checks", name), join(cwd, "scripts/checks", name));
    }
    write("dipper/boundary-allowances.json", "{}\n");
    write(".githooks/pre-push", "sh connectors/scripts/x.sh\n");
    write(".github/workflows/dipper.yml", "- run: cat ../connectors/contract.json\n");
    write(".github/workflows/connectors.yml", "- run: cat connectors/contract.json\n");
    expect(spawnSync("git", ["init", "--quiet", repo]).status).toBe(0);
    const { status, stderr } = spawnSync(NODE, ["scripts/checks/boundary.ts"], {
      cwd,
      encoding: "utf8",
    });
    expect(status).toBe(1);
    expect([...stderr.matchAll(/^boundary: (\S+)/gm)].map(([, file]) => file)).toEqual([
      "../.githooks/pre-push",
      "../.github/workflows/dipper.yml",
    ]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
