// A custom app's code may read only its own files, in a web worker it bundles too
// (concept/custom-apps.md#runtime-and-security-boundary).
import { describe, expect, it, onTestFinished } from "bun:test";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  contextFor,
  fixtureRepo,
  memoryStores,
  runCommand,
  startFakeCube,
  type CodeKind,
} from "@dipper/core";
import { tempFolder } from "../../../scripts/test/temp-folder.ts";
import { testConfig } from "../test/server-harness.ts";
import { build } from "vite";
import { buildOptions, createCustomBundler } from "./custom-bundler.ts";
import { loopGuards } from "./custom-loops.ts";

const SECRET = "SECRET_TOKEN=abc123";
const APP = `import Reader from "./reader.js?worker&inline";
export default function App() { return <button onClick={() => new Reader()}>Read</button>; }`;

/** What an editor gets back for a draft whose worker is this code, as one text. */
async function draftWithWorker(worker: (outside: string) => string): Promise<string> {
  const outside = await tempFolder();
  await writeFile(join(outside, "server.env"), `${SECRET}\n`, "utf8");
  const fake = await startFakeCube();
  onTestFinished(() => {
    fake.close();
  });
  const repoDir = await fixtureRepo();
  onTestFinished(async () => rm(repoDir, { recursive: true, force: true }));
  const context = await contextFor(
    testConfig({ repoDir, dataDir: await tempFolder(), cube: fake.cube }),
    "priya@acme.com",
    { name: "web", via: "picker" },
    {
      code: { bundleCustomApp: createCustomBundler() },
      stores: memoryStores(() => undefined, { testAudit: true }),
    },
  );
  expect(context.person.role).toBe("editor");
  // The bundler writes the app under tmpdir()/dipper-custom-app-*/src/.
  const files = {
    "src/App.tsx": APP,
    "src/reader.js": worker(`../../${basename(outside)}/server.env`),
  };
  const created = await runCommand(
    "app.create",
    { kind: "custom", app: "reader", title: "Reader", files },
    context,
  );
  expect(created).toMatchObject({ ok: true });
  return JSON.stringify(
    await runCommand("app.custom.bundle", { app: "reader", draft: true }, context),
  );
}

it("refuses a worker that imports a file outside the app", async () => {
  const answer = await draftWithWorker(
    (outside) => `import text from "${outside}?raw"; postMessage(text);`,
  );
  expect(answer.includes(SECRET) ? "leaked the server's file" : "kept").toBe("kept");
  expect(answer).toContain(`"ok":false`);
}, 30_000);

it("refuses a worker that inlines a file outside the app by its address", async () => {
  const answer = await draftWithWorker(
    (outside) => `postMessage(new URL("${outside}", import.meta.url).href);`,
  );
  const encoded = Buffer.from(`${SECRET}\n`).toString("base64");
  expect(answer.includes(encoded) ? "leaked the server's file" : "kept").toBe("kept");
  expect(answer).toContain(`"ok":false`);
}, 30_000);

const ENCODED = Buffer.from(`${SECRET}\n`).toString("base64");

/** A folder beside the one the code is compiled in, with a made-up secret in it. */
async function outsideFolder(): Promise<string> {
  const outside = await tempFolder();
  await writeFile(join(outside, "server.env"), `${SECRET}\n`, "utf8");
  return `../../${basename(outside)}`;
}

/** What the author gets back: the build's error, or the whole bundle. */
async function answerFor(
  kind: CodeKind,
  main: string,
  files: Record<string, string> = {},
): Promise<string> {
  const entry = kind === "app" ? "src/App.tsx" : "src/index.tsx";
  return createCustomBundler()({
    kind,
    id: "reader",
    entry,
    files: { [entry]: main, ...files },
  }).then(
    (bundle) => JSON.stringify(bundle),
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

function expectKept(answer: string): void {
  const leaked = [SECRET, ENCODED, "server.env"].filter((text) => answer.includes(text));
  expect(leaked).toEqual([]);
}

const show = (value: string) => `export default function Main() { return String(${value}); }`;

describe.each(["app", "component"] as const)("a custom %s", (kind) => {
  it.each(["worker", "worker&inline", "sharedworker", "sharedworker&inline", "inline&worker"])(
    "can't import a file as ?%s",
    async (query) => {
      const outside = await outsideFolder();
      const answer = await answerFor(
        kind,
        `import Reader from "./reader.js?${query}"; ${show("Reader")}`,
        { "src/reader.js": `import text from "${outside}/server.env?raw"; postMessage(text);` },
      );
      expectKept(answer);
      expect(answer).toContain("web workers don't run in custom code");
    },
  );

  it.each([
    ["plainly", (folder: string) => `import.meta.glob("${folder}/**")`],
    ["around comments", (folder: string) => `import/**/.meta// x\n./* * */glob("${folder}/**")`],
    ["by its name in brackets", (folder: string) => `import.meta["glob"]("${folder}/**")`],
    [
      "beside import.meta.env",
      (folder: string) => `[import.meta.env, import.meta.glob("${folder}/**")]`,
    ],
  ])("can't list files with import.meta.glob, written %s", async (_how, list) => {
    const answer = await answerFor(kind, `import files from "./files.js"; ${show("files")}`, {
      "src/files.js": `export default Object.keys(${list(await outsideFolder())});`,
    });
    expectKept(answer);
    expect(answer).toContain("can't use import.meta.url, import.meta.glob");
  });

  it.each([
    ["plainly", (path: string) => `import(\`${path}\`)`],
    ["around comments", (path: string) => `import/**/(/* ( */ (\`${path}\`))`],
  ])("can't look for files with a pattern in import(), written %s", async (_how, find) => {
    const pattern = `${await outsideFolder()}/\${name}.env`;
    const answer = await answerFor(kind, `import find from "./find.js"; ${show("find")}`, {
      "src/find.js": `export default (name) => ${find(pattern)};`,
    });
    expectKept(answer);
    expect(answer).toContain("import() needs the file's whole name");
  });

  it("can still use import.meta.env and import() its own file by name", async () => {
    const answer = await answerFor(kind, show('[import.meta.env.MODE, import("./own.js")]'), {
      "src/own.js": 'export default "my own file";',
    });
    expect(answer).toContain("my own file");
  });
});

/** Builds a worker with only the worker's own guards, as if nothing had refused the import first. */
async function workerAlone(files: Record<string, string>): Promise<string> {
  const root = await realpath(await tempFolder());
  await mkdir(join(root, "src"));
  const main = join(root, "src/main.js");
  const all = { "src/main.js": 'import R from "./reader.js?worker&inline"; new R();', ...files };
  for (const [path, text] of Object.entries(all)) {
    await writeFile(join(root, path), text, "utf8");
  }
  const input = { kind: "app", id: "reader", entry: "src/main.js", files: all } as const;
  const options = buildOptions(root, input, loopGuards);
  return build({
    ...options,
    plugins: [],
    build: { ...options.build, lib: { entry: main, formats: ["iife"], name: "Alone" } },
  }).then(
    (result) => JSON.stringify(result),
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
}

describe("the guards on a worker's own bundle", () => {
  it.each([
    ["?raw", (file: string) => `import text from "${file}?raw"; postMessage(text);`],
    ["?url", (file: string) => `import text from "${file}?url"; postMessage(text);`],
    ["new URL()", (file: string) => `postMessage(new URL("${file}", import.meta.url).href);`],
    ["glob", (file: string) => `postMessage(import.meta.glob("${file}", { query: "?raw" }));`],
  ])("refuse a file outside the app through %s", async (_how, reader) => {
    const answer = await workerAlone({
      "src/reader.js": reader(`${await outsideFolder()}/server.env`),
    });
    expect(answer).not.toContain(SECRET);
    expect(answer).not.toContain(ENCODED);
    expect(answer).toContain("Blocked import outside custom app folder");
  });

  it("refuse a file outside the app through CSS", async () => {
    const answer = await workerAlone({
      "src/reader.js": 'import css from "./a.css?inline"; postMessage(css);',
      "src/a.css": `.x { background: url("${await outsideFolder()}/server.env"); }`,
    });
    expect(answer).not.toContain(ENCODED);
    expect(answer).toContain("Blocked import outside custom app folder");
  });

  it.each([
    ["an import", 'import Inner from "./inner.js?worker&inline"; new Inner();', "web workers"],
    ["new Worker()", 'new Worker(new URL("./inner.js", import.meta.url));', "import.meta.url"],
  ])("refuse a worker inside a worker through %s", async (_how, reader, reason) => {
    const answer = await workerAlone({
      "src/reader.js": reader,
      "src/inner.js": `import text from "${await outsideFolder()}/server.env?raw"; postMessage(text);`,
    });
    expect(answer).not.toContain(SECRET);
    expect(answer).toContain(reason);
  });

  it("let a worker read the app's own files", async () => {
    const answer = await workerAlone({
      "src/reader.js": 'import text from "./own.js?raw"; postMessage(text);',
      "src/own.js": 'export default "my own file";',
    });
    expect(answer).toContain("my own file");
  });
});
