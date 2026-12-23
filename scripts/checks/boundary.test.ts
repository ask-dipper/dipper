import { expect, test } from "bun:test";
import { countReaches, scanned } from "./boundary.ts";

test.each([
  ['import contract from "../../../pipelines/contract.json";', 1],
  ["COPY pipelines/packages/ingestion /app", 1],
  ['git -C "$root/pipelines" status', 1],
  ["dir=${PIPELINES_DIR:-$root/../pipelines}", 1],
  ['readFileSync(join(ROOT, "pipelines", "contract.json"))', 1],
  ['join(resolve(ROOT, ".."), "pipelines")', 1],
  ["contract = root / 'pipelines' / 'contract.json'", 1],
  ['compose="$pipelines/deploy/compose"', 1],
  ["compose=${pipelines}/deploy/compose", 1],
  ['git -C "$pipelines" show HEAD:VERSION', 1],
  ["cd pipelines && ./scripts/platform", 1],
  ["    working-directory: pipelines", 1],
  ['spawnSync("git", ["status"], { cwd: "pipelines" });', 1],
  ["COPY pipelines /pipelines-src", 1],
  ["ADD --chown=node ./pipelines /src", 1],
  ["    build: pipelines", 1],
  ["          path: ./pipelines", 1],
  ["uv run --project pipelines pytest", 1],
  ["uv run --directory=pipelines pytest", 1],
  ['const FOLDER = "pipelines";', 1],
  ["FOLDER = 'pipelines'  # The other side", 1],
  ["export folder=pipelines", 1],
  ["from analytics_ingestion.kit import runtime", 1],
  ["import analytics_transformations, analytics_client_config", 2],
  ["entrypoint: [python, -m, tests.history_trim_fixture]", 1],
])("%s reaches into Pipelines", (text, count) => {
  expect(countReaches(text, "any-file")).toBe(count);
});

test.each([
  "env_file=$HOME/.dipper/clients/$name/pipelines/pipelines.env",
  "# Settings are in ~/.dipper/clients/<client>/pipelines.",
  "https://github.com/ask-dipper/dipper/blob/main/pipelines/docs/lake-move.md",
  "[Pipelines](https://github.com/ask-dipper/dipper/tree/main/pipelines)",
  'staged -- ":!:pipelines/**"',
  '- "!pipelines/**"',
  "git diff --quiet A B -- . ':!pipelines'",
  '-f "$root/stack/e2e/pipelines.compose.yaml"',
  '"pipelines": [{ "name": "load" }]',
  'schema = "pipelines" if name == "coverage" else STAGING',
  'mode: "pipelines" | "bucket" = "pipelines"',
  "COPY --from=pipelines /app /app",
  "COPY packages /src/pipelines-client",
  'if (side === "pipelines") {',
  "Unreleased beyond ${pipelines.latest}",
  "DIPPER_LAKE_VOLUME=analytics-pipelines-development_lake",
  "The Pipelines checkout has no nightly tag.",
])("%s does not", (text) => {
  expect(countReaches(text, "any-file")).toBe(0);
});

test.each([
  ["!pipelines", 1],
  ["!/pipelines/packages", 1],
  ["!**/pipelines/**", 1],
  ["**\npipelines/\npipelines/packages", 0],
  ["!stack/e2e/pipelines.compose.yaml", 0],
])("a .dockerignore with %j lets in %i Pipelines paths", (text, count) => {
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
    ".github/workflows/check.yml",
  ];
  expect(files.filter(scanned)).toEqual(files.slice(4));
});
