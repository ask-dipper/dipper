// Same reporting tables and Cube YAML, different servers, compilers and caches.
// The second Cube uses no Dipper model loader or masking code.
import { rejects } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, it, onTestFinished } from "bun:test";
import { Value } from "typebox/value";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { load, type CubeConnection } from "../cube/client.ts";
import { QueryResult, type LoadQuery } from "../cube/schema.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { runCommand } from "../registry.ts";

const root = resolve(import.meta.dirname, "../../../..");
const config = readTestStack();
const AMOUNT = "portable_shipments.amount";
const REGION = "portable_regions.name";
const CONTACT = "portable_regions.contact";
const filtered: LoadQuery = {
  measures: [AMOUNT],
  filters: [
    { member: "portable_shipments.region_code", operator: "equals", values: ["east", "west"] },
  ],
};
const breakdown = { ...filtered, dimensions: [REGION], order: [[REGION, "asc"]] };
const personal: LoadQuery = {
  dimensions: [CONTACT],
  filters: [{ member: REGION, operator: "equals", values: ["East"] }],
};

function destination(): CubeConnection {
  const name = `dipper-portability-${randomUUID()}`;
  const compose = (...args: string[]) =>
    execFileSync(
      "docker",
      [
        "compose",
        "--env-file",
        "/dev/null",
        "-p",
        name,
        "-f",
        "compose.yaml",
        "-f",
        "stack/acme.compose.yaml",
        "-f",
        "stack/portability.compose.yaml",
        ...args,
      ],
      { cwd: root, encoding: "utf8", timeout: 120_000 },
    );
  onTestFinished(() => {
    compose("down", "--volumes");
  });
  compose("up", "-d", "--no-deps", "--wait", "cube");
  const address = compose("port", "cube", "4000").trim();
  if (!/^127\.0\.0\.1:[1-9]\d*$/u.test(address)) {
    throw new Error("Expected a loopback port on the destination Cube.");
  }
  return { apiUrl: `http://${address}/cubejs-api/v1`, secret: config.cube.secret };
}

async function compare(cube: CubeConnection) {
  const query = async (email: string, input: unknown) =>
    runCommand(
      "query.run",
      input,
      await contextFor({ ...config, cube }, email, { name: "cli", via: "process", scope: "write" }),
    );
  const rows = async (input: unknown) => {
    const answer = await query("dev@acme.com", input);
    if (!answer.ok) {
      throw new Error(answer.error.message);
    }
    const result = Value.Parse(QueryResult, answer.result);
    expect(result.truncated).toBe(false);
    return result.rows;
  };
  const restricted = { ok: false, error: { code: "restricted" } };
  expect(await query("sam@acme.com", filtered)).toMatchObject(restricted);
  expect(await query("sam@acme.com", personal)).toMatchObject(restricted);
  expect(await query("sam@acme.com", { measures: ["portable_shipments.count"] })).toMatchObject({
    ok: true,
    result: { rows: [{ "portable_shipments.count": 7 }] },
  });
  return {
    total: await rows(filtered),
    regions: await rows(breakdown),
    contact: await rows(personal),
  };
}

// Call Cube's /load directly with no /meta checks, member facts or Dipper masking.
async function direct(cube: CubeConnection, groups: string[], query: LoadQuery) {
  const result = await load(
    cube,
    {
      groups,
      query,
      timezone: "America/New_York",
      modelGroups: () => {
        throw new Error("Direct checks must not consult Dipper's access rules.");
      },
    },
    { personal: new Set(), measures: new Map(), meta: { cubes: [] } },
  );
  return result.rows;
}

it("moves a model to an independent Cube without changing totals, joins or access", async () => {
  const target = destination();
  expect(target.apiUrl).not.toBe(config.cube.apiUrl);
  const context = await contextFor(config, "dev@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const file = "model/cubes/shipments.yml";
  const text = await readFile(resolve(root, "fixtures/portability", file), "utf8");
  const original = await withCubeDraft(context, { file, text }, compare);
  expect(original).toEqual({
    total: [{ [AMOUNT]: 47 }],
    regions: [
      { [REGION]: "East", [AMOUNT]: 34 },
      { [REGION]: "West", [AMOUNT]: 13 },
    ],
    contact: [{ [CONTACT]: "east@example.invalid" }],
  });
  expect(await compare(target)).toEqual(original);
  const finance = ["everyone", "finance"];
  const permitted = [...finance, "pii"];
  expect(await direct(target, permitted, personal)).toEqual(original.contact);
  await rejects(direct(target, finance, personal), /hidden member: 'portable_regions\.contact'/u);
  expect(await direct(target, finance, filtered)).toEqual(original.total);
  await rejects(
    direct(target, ["everyone"], filtered),
    /hidden member: 'portable_shipments\.amount'/u,
  );
}, 150_000);
