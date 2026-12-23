// The native workflow can only run on GitHub. These hold it to what the code that downloads its
// builds expects, and to the limits that make its attestation worth trusting.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { PLATFORMS } from "@dipper/core/native";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { ROOT } from "./checks/files.ts";

const Workflow = Type.Object({
  on: Type.Unknown(),
  permissions: Type.Unknown(),
  jobs: Type.Record(
    Type.String(),
    Type.Object({
      permissions: Type.Optional(Type.Unknown()),
      if: Type.Optional(Type.String()),
      needs: Type.Optional(Type.Unknown()),
      strategy: Type.Optional(Type.Unknown()),
      steps: Type.Array(
        Type.Object({ uses: Type.Optional(Type.String()), run: Type.Optional(Type.String()) }),
      ),
    }),
  ),
});
const { on, permissions, jobs } = Value.Parse(
  Workflow,
  parse(readFileSync(resolve(ROOT, ".github/workflows/native.yml"), "utf8")),
);

test("it builds, and publishes only with, every system setup:native downloads for", () => {
  const Matrix = Type.Object({
    matrix: Type.Object({ include: Type.Array(Type.Object({ platform: Type.String() })) }),
  });
  const { include } = Value.Parse(Matrix, jobs["build"]?.strategy).matrix;
  expect(include.map(({ platform }) => platform).toSorted()).toEqual(PLATFORMS.toSorted());
  const scripts = (jobs["publish"]?.steps ?? []).map(({ run }) => run ?? "").join("\n");
  const listed = /for platform in ([^;]+);/u.exec(scripts)?.[1]?.split(" ") ?? [];
  expect(listed.toSorted()).toEqual(PLATFORMS.toSorted());
});

test("only the job that publishes, on main, may write or sign, and it runs no code of ours", () => {
  expect(on).toEqual({
    push: {
      branches: ["main"],
      paths: ["packages/core/native/**", ".github/workflows/native.yml"],
    },
    workflow_dispatch: null,
  });
  expect(permissions).toEqual({ contents: "read" });
  const { publish, ...others } = jobs;
  expect(Object.values(others).filter((job) => job.permissions !== undefined)).toEqual([]);
  expect(publish).toMatchObject({
    if: "github.ref == 'refs/heads/main'",
    needs: ["source", "build"],
    permissions: { contents: "write", "id-token": "write", attestations: "write" },
  });
  const uses = (publish?.steps ?? []).map((step) => step.uses ?? "").join("\n");
  expect(uses).not.toContain("actions/checkout@");
});

test("every action is pinned to a commit", () => {
  const uses = Object.values(jobs).flatMap(({ steps }) => steps.flatMap((step) => step.uses ?? []));
  expect(uses.length).toBeGreaterThan(4);
  expect(uses.filter((name) => !/@[0-9a-f]{40}$/u.test(name))).toEqual([]);
});
