// Disposable two-database probe. Run from the repo with Node 24 and Docker Compose.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Value } from "typebox/value";
import type { Context } from "../../packages/core/src/command.ts";
import { homeMetricRun } from "../../packages/core/src/commands/home.ts";
import { coverageOf } from "../../packages/core/src/query/coverage.ts";
import { refreshHomeMirror } from "../../packages/core/src/home/mirror/refresh.ts";
import { memoryMirror } from "../../packages/core/src/home/mirror/store.ts";
import { HomeMetricResult } from "../../packages/core/src/model/metric-result.ts";

const dir = import.meta.dirname;
const stack = `dipper-coverage-probe-${randomUUID()}`;
const first = "2026-02-06T00:00:00Z";
const next = "2026-02-07T00:00:00Z";
const duringBuild = "2026-02-08T00:00:00Z";
const outageProbe = "2026-02-09T00:00:00Z";
const metric = "sales.revenue";
const homeMirror = memoryMirror();
const fetchNormally = globalThis.fetch;

function compose(...args: string[]): string {
  return execFileSync(
    "docker",
    ["compose", "--env-file", "/dev/null", "-p", stack, "-f", join(dir, "compose.yaml"), ...args],
    { encoding: "utf8", timeout: 90_000, stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

function sql(service: "warehouse" | "metadata", statement: string): string {
  return compose(
    "exec",
    "-T",
    service,
    "psql",
    "-XAtq",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "probe",
    "-d",
    "probe",
    "-c",
    statement,
  );
}

// One source and one full live build. The transaction stands in for dbt; exercise both exit paths.
function build(
  id: number,
  revenue: number,
  options: { fail?: boolean; advanceTo?: string } = {},
): void {
  const cutoff = sql("warehouse", "SELECT complete_until FROM source_coverage");
  // Simulate ingestion advancing while the mart is building, before the build reports success.
  const advance =
    options.advanceTo === undefined
      ? ""
      : `UPDATE source_coverage SET complete_until = '${options.advanceTo}';`;
  sql(
    "warehouse",
    `BEGIN; UPDATE sales_mart SET revenue = ${revenue}; ${advance} ${options.fail ? "SELECT 1/0;" : ""} COMMIT;`,
  );
  sql(
    "metadata",
    `INSERT INTO published_coverage VALUES ('probe.orders', '${cutoff}', ${id})
    ON CONFLICT (source) DO UPDATE SET complete_until = EXCLUDED.complete_until, build_id = EXCLUDED.build_id`,
  );
}

let probeFailed = false;
try {
  compose("up", "-d", "--wait", "--wait-timeout", "60", "--pull", "never");
  sql(
    "metadata",
    "CREATE TABLE published_coverage (source text PRIMARY KEY, complete_until text NOT NULL, build_id integer NOT NULL)",
  );
  sql(
    "warehouse",
    `CREATE TABLE source_coverage (complete_until text NOT NULL);
    INSERT INTO source_coverage VALUES ('${first}');
    CREATE TABLE sales_mart (ordered_at timestamptz NOT NULL, revenue integer NOT NULL);
    INSERT INTO sales_mart VALUES ('2026-02-05 12:00+00', 0)`,
  );

  const address = compose("port", "cube", "4000");
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const apiUrl = `http://${address}/cubejs-api/v1`;
  const context = {
    cube: { apiUrl, secret: "local-coverage-probe" },
    repoDir: join(dir, "../../fixtures/client"), // Only the made-up group definitions are used.
    person: {
      email: "sam@acme.com",
      role: "viewer",
      admin: false,
      support: false,
      groups: ["everyone"],
    },
    surface: { name: "web", via: "picker" },
    timezone: "UTC",
    weekStart: "monday",
    now: () => new Date("2026-02-09T12:00:00Z"),
    homeMetrics: [metric],
    homeMirror,
  } satisfies Context;

  // Existing Dipper doesn't expose Cube's cache option. Add it only to this probe's requests.
  // Cube v1.8.15 reads POST's cache option next to `query`, not inside it or in the URL.
  let bypass = false;
  let blockLoads = false;
  globalThis.fetch = (input, init) => {
    if (input === `${apiUrl}/load` && blockLoads) {
      assert.fail("A mirrored Home tile must not call Cube's /load");
    }
    const body = init?.body;
    if (
      input === `${apiUrl}/load` &&
      typeof body === "string" &&
      (bypass || body.includes("coverage.complete_until"))
    ) {
      const parsed: unknown = JSON.parse(body);
      assert.ok(typeof parsed === "object" && parsed !== null);
      return fetchNormally(input, {
        ...init,
        body: JSON.stringify({ ...parsed, cache: "no-cache" }),
      });
    }
    return fetchNormally(input, init);
  };

  const checkTile = async (revenue: number, asOf: string) => {
    const tile = await homeMetricRun.execute({ metric }, context);
    assert.ok(tile.ok, tile.ok ? undefined : tile.error.message);
    assert.ok(Value.Check(HomeMetricResult, tile.result));
    assert.equal(
      tile.result.current.rows[0]?.[metric],
      revenue,
      "Home must not reuse stale Cube results",
    );
    assert.equal(tile.asOf, asOf);
  };
  const refresh = async () => {
    assert.deepEqual(await refreshHomeMirror(context), { tiles: 1, failed: 0 });
  };
  let seen = "";
  const poll = async () => {
    const version = sql("metadata", "SELECT build_id FROM published_coverage");
    if (version === seen) return false;
    bypass = !process.argv.includes("--without-cache-bypass");
    try {
      await refresh();
      seen = version;
      return true;
    } finally {
      bypass = false;
    }
  };

  build(1, 100);
  await refresh(); // Warm Cube's ordinary cache with the original data.
  seen = "1";
  await checkTile(100, first);
  console.log("PASS: Home shows the initial published version.");

  sql("warehouse", `UPDATE source_coverage SET complete_until = '${next}'`);
  assert.throws(() => build(2, 125, { fail: true }), /division by zero/);
  assert.equal(await poll(), false);
  assert.equal(await coverageOf(context, [metric]), first);
  await checkTile(100, first);
  console.log("PASS: A failed build advances neither published freshness nor the Home tile.");

  build(2, 125, { advanceTo: duringBuild });
  assert.equal(sql("warehouse", "SELECT complete_until FROM source_coverage"), duringBuild);
  assert.equal(await poll(), true);
  await checkTile(125, next);
  assert.equal(await poll(), false);
  console.log(
    "PASS: A new build refreshes Home with new data and the cutoff captured at build start.",
  );

  build(3, 130);
  assert.equal(await poll(), true);
  await checkTile(130, duringBuild);
  build(4, 140);
  assert.equal(await poll(), true);
  await checkTile(140, duringBuild);
  console.log("PASS: A backfill refreshes Home even when the coverage cutoff is unchanged.");

  compose("stop", "warehouse");
  // Inject a value that cannot already be in Cube's cache. No warehouse build takes place here.
  sql("metadata", `UPDATE published_coverage SET complete_until = '${outageProbe}'`);
  assert.equal(await coverageOf(context, [metric]), outageProbe);
  blockLoads = true; // Cube's /meta permission check is still allowed.
  await checkTile(140, duringBuild);
  console.log(
    "PASS: Coverage sees the new Postgres value and Home serves the mirrored tile without /load.",
  );
} catch (error) {
  probeFailed = true;
  throw error;
} finally {
  globalThis.fetch = fetchNormally;
  homeMirror.close();
  try {
    compose("down", "--volumes");
  } catch (error) {
    if (!probeFailed) throw error;
    console.error(`Could not remove Compose project ${stack}:`, error);
  }
}
