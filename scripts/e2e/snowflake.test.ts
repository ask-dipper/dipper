// Stand-in tools record only synthetic SQL and the isolated project's lifecycle.
// The test never resolves a real Snowflake profile or starts a Docker service.
import { execFile, spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { startFakeCube } from "@dipper/core";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "bun:test";
import { NODE } from "../test/node.ts";

const settings = [
  "CUBEJS_DB_TYPE=snowflake",
  "CUBEJS_DB_SNOWFLAKE_ACCOUNT=ACME-TEST",
  "CUBEJS_DB_SNOWFLAKE_WAREHOUSE=REPORTING",
  "CUBEJS_DB_SNOWFLAKE_ROLE=DRILL_READER",
  "CUBEJS_DB_NAME=DEV",
  "CUBEJS_DB_USER=CUBE_READ",
  "CUBEJS_DB_SNOWFLAKE_AUTHENTICATOR=SNOWFLAKE_JWT",
  "SNOWFLAKE_PRIVATE_KEY_BASE64=placeholder",
].join("\n");

let home: string;
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "dipper-drill-test-")));
  await writeFile(join(home, ".env"), settings, { mode: 0o600 });
  await writeFile(join(home, "called"), "");
  await writeFile(
    join(home, "snow"),
    `#!/bin/bash
set -eu
[[ "$*" == "sql --connection drill --account ACME-TEST --database DEV --format JSON --stdin" ]]
sql=$(cat)
echo "$sql" >>"$HOME/called"
case $sql in
  *DIPPER_PREFLIGHT*) [[ ! -f "$HOME/wrong-session" ]] || exit 1; echo '[{"DIPPER_PREFLIGHT":"OK"}]' ;;
  *"CREATE TRANSIENT SCHEMA"*) [[ ! -f "$HOME/occupied" ]] ;;
  *"DROP SCHEMA"*) [[ ! -f "$HOME/stuck" ]] ;;
esac
`,
    { mode: 0o700 },
  );
  await writeFile(
    join(home, "docker"),
    `#!/bin/bash
set -eu
echo "$*" >>"$HOME/called"
case " $* " in
  *" up "*)
    [[ "$CUBEJS_DB_SNOWFLAKE_ROLE" = DRILL_READER && "$SNOWFLAKE_PRIVATE_KEY_BASE64" = placeholder ]]
    [[ -f "$DIPPER_CLIENT_DIR/model/cubes/orders.yml" ]]
    [[ -z "\${PGPASSWORD:-}" && -z "\${CUBEJS_DB_PASS:-}" ]]
    grep -q 'SNOWFLAKE_PRIVATE_KEY_BASE64:' || exit 11
    echo ready >>"$HOME/called"
    ;;
  *" port "*) if [[ -e "$HOME/address" ]]; then cat "$HOME/address"; else echo "127.0.0.1:1"; fi ;;
esac
`,
    { mode: 0o700 },
  );
});

afterEach(async () => rm(home, { recursive: true, force: true }));

async function drill(options: string[] = ["--development", "ACME-TEST", "DEV"]) {
  const result = spawnSync(
    "bash",
    ["stack/snowflake.sh", ...options, "--connection", "drill", "--reader", home],
    {
      env: { HOME: home, PATH: [home, dirname(NODE), "/usr/bin", "/bin"].join(":") },
      timeout: 15000,
      encoding: "utf8",
    },
  );
  const called = await readFile(join(home, "called"), "utf8");
  expect(result.error).toBeUndefined();
  expect(result.status).not.toBe(0);
  expect(called + result.stdout + result.stderr).not.toContain("placeholder");
  return { called, output: result.stdout + result.stderr };
}

it("requires an explicit target and matching dedicated reader before contacting Snowflake", async () => {
  for (const options of [
    [],
    ["--development", "OTHER-TEST", "DEV"],
    ["--development", "ACME-TEST", "A;B"],
    ["--development", "ACME-TEST", "OTHER"],
  ]) {
    const { called, output } = await drill(options);
    expect(called).toBe("");
    expect(output).toMatch(/development|reader/iu);
  }
  await writeFile(join(home, ".env"), settings.replace("DRILL_READER", "ACCOUNTADMIN"));
  expect((await drill()).called).toBe("");
  await writeFile(join(home, ".env"), `${settings}\nCUBEJS_DB_PASS=extra`);
  expect((await drill()).called).toBe("");
});

function created(called: string) {
  const name = /CREATE TRANSIENT SCHEMA (DEV\.DIPPER_CHECK_[0-9A-F]{16})/u.exec(called)?.[1];
  if (name === undefined) {
    throw new Error("Expected a disposable schema.");
  }
  return name;
}

it("requires a distinct setup user and role on the selected account and database", async () => {
  await writeFile(join(home, "wrong-session"), "");
  const { called } = await drill();
  expect(called).toContain("CURRENT_DATABASE() = 'DEV'");
  expect(called).toContain("UPPER(CURRENT_ROLE()) <> 'DRILL_READER'");
  expect(called).toContain("UPPER(CURRENT_USER()) <> 'CUBE_READ'");
  expect(called).not.toContain("CREATE");
});

it("never drops a schema it did not create", async () => {
  await writeFile(join(home, "occupied"), "");
  const { called } = await drill();
  expect(called).toContain("CREATE TRANSIENT SCHEMA DEV.DIPPER_CHECK_");
  expect(called).not.toContain("DROP SCHEMA");
  expect(called).not.toContain("GRANT");
});

it("uses the generated settings, grants the reader only the fixture and cleans up after a failed query", async () => {
  const { called } = await drill();
  const name = created(called);
  expect(called).toContain("CURRENT_USER()");
  expect(called).toContain("CURRENT_ROLE()");
  expect(called).toContain(`GRANT USAGE ON SCHEMA ${name} TO ROLE DRILL_READER`);
  expect(called).toContain(`GRANT SELECT ON VIEW ${name}.ORDERS TO ROLE DRILL_READER`);
  expect(called).not.toContain("GRANT ALL");
  expect(called).toContain("ready\n");
  expect(called).toContain(" down");
  expect(called).toContain(`DROP SCHEMA ${name};`);
}, 15000);

it("prints the exact cleanup target if setup cannot drop the schema", async () => {
  await writeFile(join(home, "stuck"), "");
  const { called, output } = await drill();
  const name = created(called);
  expect(output).toContain(`DROP SCHEMA ${name};`);
}, 15000);

const n = "dipper_warehouse_query.dipper_n";
const row = "dipper_warehouse_query.dipper_row";

function packed(values: string[]) {
  return {
    annotation: {
      measures: {},
      dimensions: { [n]: { type: "number", title: "n" }, [row]: { type: "string", title: "row" } },
      timeDimensions: {},
    },
    data: values.map((text, index) => ({ [n]: index + 1, [row]: text })),
  };
}

async function answers() {
  const cube = await startFakeCube();
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", type: "number" },
    { name: "orders.region", kind: "dimension", type: "string" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  cube.members.set("finance", [{ name: "orders.amount", kind: "measure", type: "number" }]);
  cube.draftMembers.set("everyone", [
    { name: n, kind: "dimension", type: "number" },
    { name: row, kind: "dimension", type: "string" },
  ]);
  cube.replies.push(
    {
      annotation: {
        measures: { "orders.amount": { type: "number", title: "Amount" } },
        dimensions: { "orders.region": { type: "string", title: "Region" } },
        timeDimensions: {},
      },
      data: [
        { "orders.region": "East", "orders.amount": "26" },
        { "orders.region": "West", "orders.amount": "42" },
      ],
    },
    {
      annotation: {
        measures: { "orders.count": { type: "number", title: "Count" } },
        dimensions: {},
        timeDimensions: {},
      },
      data: [{ "orders.count": "6" }],
    },
    packed(['{"Order ID":9007199254740993,"Copies":3}', '{"Order ID":42,"Copies":2}']),
    packed(
      Array.from({ length: 201 }, (_, i) =>
        JSON.stringify({
          A: Math.floor(i / 36) + 1,
          B: (Math.floor(i / 6) % 6) + 1,
          C: (i % 6) + 1,
          Details: i < 36 ? null : "x".repeat(205),
        }),
      ),
    ),
  );
  return cube;
}

it("runs the drill through the real Dipper commands with offline Cube replies", async () => {
  const cube = await answers();
  try {
    await writeFile(join(home, "address"), new URL(cube.cube.apiUrl).host);
    const { stdout } = await promisify(execFile)(
      "bash",
      [
        "stack/snowflake.sh",
        "--development",
        "ACME-TEST",
        "DEV",
        "--connection",
        "drill",
        "--reader",
        home,
      ],
      {
        env: { HOME: home, PATH: [home, dirname(NODE), "/usr/bin", "/bin"].join(":") },
        timeout: 15000,
        encoding: "utf8",
      },
    );
    expect(stdout).toContain("Snowflake drill passed and cleaned up at");
    expect(cube.queries).toHaveLength(4);
    expect(cube.queries[0]).toMatchObject({
      measures: ["orders.amount"],
      dimensions: ["orders.region"],
      timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-01-01", "2026-01-31"] }],
    });
    expect(cube.queries[3]).toMatchObject({ dimensions: [n, row], limit: 201 });
  } finally {
    cube.close();
  }
}, 20000);
