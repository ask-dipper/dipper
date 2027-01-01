// The code the agent's guide and app.edit's examples show, compiled and type-checked as a person's
// would be, so what they teach works.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, onTestFinished } from "bun:test";
import { contextFor, fixtureRepo, runCommand, startFakeCube } from "@dipper/core";
import { tempFolder } from "../../../scripts/test/temp-folder.ts";
import { testConfig } from "../test/server-harness.ts";
import { createCustomBundler } from "./custom-bundler.ts";
import { checkCustomTypes } from "./custom-types.ts";

async function guideCode(): Promise<string> {
  const url = new URL("../../../docs/guide/custom-component-sdk.md", import.meta.url);
  return /```tsx\n([\s\S]*?)```/u.exec(await readFile(url, "utf8"))?.[1] ?? "";
}

it("finds nothing wrong with the guide's component, which compiles", async () => {
  const files = { "index.tsx": await guideCode() };
  expect(files["index.tsx"]).toContain("export default function");
  expect(await checkCustomTypes(files)).toEqual([]);
  const { code, css } = await createCustomBundler()({
    kind: "component",
    id: "weekly-sales",
    entry: "index.tsx",
    files,
  });
  expect(code).toContain("dipper:set-input");
  // Tailwind's classes, and the web app's font inside the CSS, since a frame can't load one.
  expect(css).toContain(".text-fg-2");
  expect(css).toContain("url(data:font/woff2;base64,");
  expect(css).not.toContain("url(./files");
  // Tailwind's sizes are parts of the size on html, so only the body's text is smaller.
  expect(css).toMatch(/^html,body\{background[^}]*\}/mu);
  expect(/^html,body\{background[^}]*\}/mu.exec(css ?? "")?.[0]).not.toContain("font-size");
}, 60_000);

it("names the file and line of a type error, and knows the packages' types", async () => {
  const errors = await checkCustomTypes({
    "index.tsx": [
      'import { scaleLinear } from "d3-scale";',
      'import type { ComponentProps } from "@dipper/component-sdk";',
      "export default function Card({ data }: ComponentProps) {",
      "  return <p>{scaleLinear().domian([0, 1]).name}{data?.row.length}</p>;",
      "}",
    ].join("\n"),
  });
  expect(errors).toHaveLength(2);
  expect(errors[0]).toContain("index.tsx(4,");
  expect(errors.join("\n")).toContain("domian");
}, 60_000);

it("keeps the line that says why a type doesn't fit", async () => {
  const errors = await checkCustomTypes({
    "index.tsx": [
      'import { LineChart } from "@dipper/kit";',
      'export default () => <LineChart data={[]} x="a" series={[]} width={1} height={1} />;',
    ].join("\n"),
  });
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain("Property 'data' does not exist");
}, 60_000);

it("notes a file name it refuses, and writes nothing outside its folder", async () => {
  const card = { "index.tsx": "export default () => null;" };
  expect(await checkCustomTypes({ ...card, "../escape.tsx": "" })).toEqual([
    "../escape.tsx is outside the code's own folder.",
  ]);
  expect(await checkCustomTypes({ ...card, "tsconfig.json": "{}" })).toEqual([
    "Custom code can't hold a file named tsconfig.json.",
  ]);
});

it("says nothing of a file outside the code's own folder, however the code names it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "dipper-outside-"));
  await writeFile(join(folder, "secret.ts"), 'export const hidden = "MADE-UP";');
  await writeFile(join(folder, "secret.json"), '{ "hidden": "MADE-UP" }');
  const card = "export default () => null;";
  for (const code of [
    `/// <reference path="${folder}/secret.ts" />\n${card}`,
    `const n: never = null! as typeof import("${folder}/secret.ts").hidden;\n${card}`,
    `import type { hidden } from "${folder}/secret.ts";\nconst n: never = null! as typeof hidden;\n${card}`,
    `const n: never = null! as typeof import("${folder}/secret.json")["hidden"];\n${card}`,
  ]) {
    const errors = await checkCustomTypes({ "index.tsx": code });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("reads a file outside its own folder");
  }
}, 60_000);

it.each(["src/main.js", "src/pages/main.ts", "src/pages/main.jsx", "src/main.tsx"])(
  "compiles a custom app starter at %s",
  async (entry) => {
    const fake = await startFakeCube();
    onTestFinished(() => {
      fake.close();
    });
    const repoDir = await fixtureRepo();
    onTestFinished(async () => rm(repoDir, { recursive: true, force: true }));
    const config = testConfig({ repoDir, dataDir: await tempFolder(), cube: fake.cube });
    const context = await contextFor(
      config,
      "priya@acme.com",
      { name: "web", via: "picker" },
      { code: { bundleCustomApp: createCustomBundler() } },
    );
    const app = "new-app";
    const title = 'Sales < 30 days {region} "East"';
    expect(await runCommand("app.custom.create", { app, title, entry }, context)).toMatchObject({
      ok: true,
      result: { app: { custom: { entry } } },
    });
    const checked = await runCommand("app.custom.check", { app, draft: true }, context);
    expect(checked).toMatchObject({ ok: true, result: { ok: true, compiled: true, problems: [] } });
  },
  60_000,
);

it("gives no errors when they are too long to say which files were read", async () => {
  // The compiler lists the files it read after the errors, so a cut list could hide one.
  const many = "nope;".repeat(45_000);
  const errors = await checkCustomTypes({
    "index.tsx": 'import "./a.ts";\nimport "./b.ts";\nexport default () => null;',
    "a.ts": many,
    "b.ts": many,
  });
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain("too many");
}, 60_000);
