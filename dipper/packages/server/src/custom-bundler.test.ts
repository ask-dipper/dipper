import { spawnSync } from "node:child_process";
import { describe, expect, it, onTestFinished, vi } from "bun:test";
import { contextFor, fixtureRepo, memoryStores, runCommand, startFakeCube } from "@dipper/core";
import { testConfig } from "../test/server-harness.ts";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { tempFolder } from "../../../scripts/test/temp-folder.ts";
import { createCustomBundler } from "./custom-bundler.ts";

describe("createCustomBundler", () => {
  const bundle = createCustomBundler();

  it("compiles a bespoke React + TypeScript + CSS app with @dipper/app-sdk and lucide-react", async () => {
    const out = await bundle({
      kind: "app",
      id: "bfcm-lab",
      entry: "src/App.tsx",
      files: {
        "src/styles.css": ".lab-root { background: #0b0d11; color: #f4f1ea; }",
        "src/App.tsx": `
import { useState } from "react";
import { SparklesIcon } from "lucide-react";
import { dipper } from "@dipper/app-sdk";
import "./styles.css";

export default function App() {
  const [discount, setDiscount] = useState(15);
  return (
    <div className="lab-root">
      <SparklesIcon />
      <button onClick={() => setDiscount(discount + 5)}>Discount: {discount}%</button>
      <span>{typeof dipper.dataset}</span>
    </div>
  );
}
`,
      },
    });
    expect(out.code.length).toBeGreaterThan(1000);
    expect(out.code).not.toContain("jsxDEV");
    expect(out.css).toContain(".lab-root");
    expect(out.css).toContain("#0b0d11");
    expect(out.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("injects Dipper design tokens before app CSS and listens for host theme sync", async () => {
    const out = await bundle({
      kind: "app",
      id: "token-defaults",
      entry: "src/App.tsx",
      files: {
        "src/styles.css": ":root { --theme-page: #112233; }",
        "src/App.tsx": `
import "./styles.css";
export default function App() { return <div>Tokens</div>; }
`,
      },
    });
    expect(out.css).toContain("--theme-page:");
    expect(out.css).toContain("--theme-card:");
    expect(out.css).toContain("--theme-series-1:");
    expect(out.css).toContain("--chart-1:");
    expect(out.css).toContain(".dark");
    expect(out.css).toContain('data-accent="ocean"');
    const css = out.css ?? "";
    const defaultPos = css.indexOf("--theme-card:");
    const overridePos = css.indexOf("#123");
    expect(defaultPos).toBeGreaterThan(-1);
    expect(overridePos).toBeGreaterThan(defaultPos);
    expect(out.code).toContain("dipper:theme");
    expect(out.code).toContain("dipper:key");
  });

  it("keeps a custom app in draft until its entry compiles on the server", async () => {
    const fake = await startFakeCube();
    onTestFinished(() => {
      fake.close();
    });
    const repoDir = await fixtureRepo();
    onTestFinished(async () => rm(repoDir, { recursive: true, force: true }));
    const config = testConfig({
      repoDir,
      dataDir: await tempFolder(),
      cube: fake.cube,
    });
    const context = await contextFor(
      config,
      "priya@acme.com",
      { name: "web", via: "picker" },
      {
        code: { bundleCustomApp: bundle },
        stores: memoryStores(() => undefined, { testAudit: true }),
      },
    );
    const app = "custom-compile";
    const entry = "src/App.tsx";
    const source = "export function App() { return <main>My report</main>; }";
    const created = await runCommand(
      "app.custom.create",
      { app, title: "My report", files: { [entry]: source } },
      context,
    );
    expect(created.ok).toBe(true);
    const refused = await runCommand("app.publish", { app }, context);
    if (refused.ok) {
      throw new Error("Published a draft that cannot compile.");
    }
    expect(refused.error.code).toBe("invalid_input");
    expect(refused.error.message).toContain("src/App.tsx has no default export");
    const fixed = await runCommand(
      "app.custom.edit",
      {
        app,
        version: 1,
        patches: [{ path: entry, find: "export function", replace: "export default function" }],
      },
      context,
    );
    expect(fixed).toMatchObject({ ok: true, result: { version: 2 } });
    expect(await runCommand("app.publish", { app, version: 2 }, context)).toMatchObject({
      ok: true,
    });
  });

  it("returns cached output for identical files without recompiling", async () => {
    const input = {
      kind: "app" as const,
      id: "cached-app",
      entry: "src/App.tsx",
      files: { "src/App.tsx": "export default function App() { return <div>Cached</div>; }" },
    };
    const first = await bundle(input);
    const second = await bundle(input);
    expect(second).toBe(first);
  });

  it("evicts by the size of JavaScript and CSS and keeps recently used bundles", async () => {
    const mib = 1024 * 1024;
    const compiled: string[] = [];
    const cached = createCustomBundler(async ({ id }) => {
      compiled.push(id);
      return Promise.resolve({ code: "x".repeat(5 * mib), css: "y".repeat(mib), hash: id });
    });
    const app = async (id: string) =>
      cached({ kind: "app", id, entry: "view.tsx", files: { "view.tsx": id } });
    await app("a");
    await app("b");
    await app("a");
    await app("c");
    await app("a");
    await app("b");
    expect(compiled).toEqual(["a", "b", "c", "b"]);
  });

  it("releases bundles after ten idle minutes and refreshes on a cache hit", async () => {
    vi.useFakeTimers();
    try {
      const cached = createCustomBundler(async () => Promise.resolve({ code: "app", hash: "a" }));
      const app = async () => cached({ kind: "app", id: "a", entry: "view.tsx", files: {} });
      const first = await app();
      vi.advanceTimersByTime(9 * 60_000);
      expect(await app()).toBe(first);
      vi.advanceTimersByTime(2 * 60_000);
      expect(await app()).toBe(first);
      vi.advanceTimersByTime(10 * 60_000);
      expect(await app()).not.toBe(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it("compiles once for cards that ask for the same code together, and again after a failure", async () => {
    const ask = async (text: string) =>
      bundle({
        kind: "component",
        id: "together",
        entry: "index.tsx",
        files: { "index.tsx": text },
      });
    const good = "export default function Card() { return <p>Together</p>; }";
    const [first, second] = await Promise.all([ask(good), ask(good)]);
    expect(second).toBe(first);
    const failures = await Promise.allSettled([
      ask("export default <p>"),
      ask("export default <p>"),
    ]);
    expect(failures.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect((await Promise.allSettled([ask("export default <p>")]))[0].status).toBe("rejected");
  });

  it("names the bundle by all that the frame gets, Dipper's own code and styles included", async () => {
    const files = { "index.tsx": "export default function Card() { return null; }" };
    const component = await bundle({ kind: "component", id: "a", entry: "index.tsx", files });
    const same = await createCustomBundler()({
      kind: "component",
      id: "b",
      entry: "index.tsx",
      files,
    });
    const { code, css = "", hash } = component;
    expect(hash).toBe(createHash("sha256").update(code).update("\0").update(css).digest("hex"));
    expect(same.hash).toBe(hash);
  });

  it("rejects imports Dipper doesn't supply and path traversal outside the app", async () => {
    const pkgErr = await bundle({
      kind: "app",
      id: "evil-pkg",
      entry: "src/App.tsx",
      files: { "src/App.tsx": `import fs from "node:fs"; export default () => String(fs);` },
    }).catch((error: unknown) => error);
    expect(pkgErr).toBeInstanceOf(Error);
    expect(String(pkgErr)).toMatch(/isn't one of the packages Dipper supplies/);

    const pathErr = await bundle({
      kind: "app",
      id: "evil-path",
      entry: "src/App.tsx",
      files: {
        "src/App.tsx": `import secret from "../../../package.json"; export default () => String(secret);`,
      },
    }).catch((error: unknown) => error);
    expect(pathErr).toBeInstanceOf(Error);
    expect(String(pathErr)).toMatch(/outside/i);
  });
});

it("leaves Vite unloaded until an app compiles, so the server starts sooner", () => {
  // In Node, as the server runs, where a hook sees each module that loads.
  const script = `
    import { registerHooks } from "node:module";
    const loaded = [];
    registerHooks({
      resolve(name, context, next) {
        loaded.push(name);
        return next(name, context);
      },
    });
    const { createCustomBundler } = await import(${JSON.stringify(import.meta.resolve("./custom-bundler.ts"))});
    const atStart = loaded.includes("vite");
    const files = { "src/App.tsx": "export default () => null;" };
    await createCustomBundler()({ kind: "app", id: "small", entry: "src/App.tsx", files });
    console.log(JSON.stringify({ atStart, afterCompile: loaded.includes("vite") }));
  `;
  const { stdout, stderr } = spawnSync("node", ["--input-type=module", "--eval", script], {
    encoding: "utf8",
  });
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual({ atStart: false, afterCompile: true });
}, 30_000);

describe("createCustomBundler outside files", () => {
  const bundle = createCustomBundler();
  const SECRET = "SECRET_TOKEN=abc123";
  const encoded = Buffer.from(`${SECRET}\n`).toString("base64");

  async function secretFile(): Promise<{ readonly absolute: string; readonly fromSrc: string }> {
    const dir = await tempFolder();
    const absolute = join(dir, "server.env");
    await writeFile(absolute, `${SECRET}\n`, "utf8");
    // The bundler writes the app under tmpdir()/dipper-custom-app-*/src/.
    return { absolute, fromSrc: `../../${basename(dir)}/server.env` };
  }

  /** The build's error message, or "compiled" with "leaked" when the output carries the secret. */
  async function outcome(files: Record<string, string>): Promise<string> {
    const out = await bundle({ kind: "app", id: "leaky", entry: "src/App.tsx", files }).catch(
      (error: unknown) => error,
    );
    if (out instanceof Error) {
      return out.message;
    }
    const text = typeof out === "object" && out !== null ? JSON.stringify(out) : "";
    return text.includes(encoded) || text.includes(SECRET) ? "compiled, leaked" : "compiled";
  }

  const cssApp = 'import "./a.css"; export default function App() { return null; }';

  it("refuses a CSS url() or image-set() that points outside the app", async () => {
    const secret = await secretFile();
    for (const target of [secret.fromSrc, secret.absolute]) {
      for (const css of [
        `.x{background:url("${target}")}`,
        `.x{background:image-set("${target}" 1x)}`,
      ]) {
        const text = await outcome({ "src/App.tsx": cssApp, "src/a.css": css });
        expect(text).not.toContain("leaked");
        expect(text).toMatch(/outside custom app folder/);
      }
    }
  });

  it("refuses a CSS @import that points outside the app", async () => {
    const secret = await secretFile();
    const text = await outcome({
      "src/App.tsx": cssApp,
      "src/a.css": `@import "${secret.fromSrc}";`,
    });
    expect(text).not.toContain(SECRET);
    expect(text).toMatch(/outside custom app folder/);
  });

  it("checks a file imported under a name that makes Vite read it as CSS", async () => {
    const { absolute } = await secretFile();
    for (const [query, css, answer] of [
      ["x=.css", `.x{background:url("${absolute}")}`, /outside custom app folder/u],
      ["inline&x=.css", `@import "${absolute}";`, /outside custom app folder/u],
      ["x=.module.css", `.x{composes:root from "${absolute}"}`, /^compiled$/u],
    ] as const) {
      const text = await outcome({
        "src/App.tsx": `import "./a.json?${query}"; export default function App() { return null; }`,
        "src/a.json": css,
      });
      expect(text).not.toContain(encoded);
      expect(text).toMatch(answer);
    }
  });

  it("refuses new URL(..., import.meta.url) that points outside the app", async () => {
    const secret = await secretFile();
    for (const target of [secret.fromSrc, secret.absolute]) {
      const text = await outcome({
        "src/App.tsx": `export default function App() { return new URL(${JSON.stringify(target)}, import.meta.url).href; }`,
      });
      expect(text).not.toContain(encoded);
      expect(text).toMatch(/outside custom app folder/);
    }
  });

  it("still compiles CSS that uses data and web URLs", async () => {
    const out = await bundle({
      kind: "app",
      id: "inline-art",
      entry: "src/App.tsx",
      files: {
        "src/App.tsx": cssApp,
        "src/a.css":
          '.a{background:url("data:image/gif;base64,R0lGODlhAQABAAAAACw=")} .b{background:url("https://example.com/a.png")}',
      },
    });
    expect(out.css).toContain("data:image/gif");
    expect(out.css).toContain("https://example.com/a.png");
  });
});

describe("createCustomBundler's refusals", () => {
  const message = async (files: Readonly<Record<string, string>>): Promise<string> =>
    createCustomBundler()({ kind: "component", id: "broken", entry: "index.tsx", files }).then(
      () => "compiled",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );

  it("says where the code is wrong in one plain line", async () => {
    const card = "export default () => String(x);";
    expect(await message({ "index.tsx": "export default () => (\n  <div>hi</div\n);" })).toBe(
      "The code failed to compile: index.tsx:3:1: Expected `>` but found `)`",
    );
    expect(await message({ "index.tsx": "export default () => <div><p>x</div>;" })).toMatch(
      /^The code failed to compile: index\.tsx:1:\d+: Expected corresponding JSX closing tag for 'p'\. And \d more\.$/u,
    );
    expect(await message({ "index.tsx": "export function Card() { return null; }" })).toBe(
      "index.tsx has no default export. Export the component with export default.",
    );
    expect(
      await message({
        "index.tsx": `import { useReactTable } from "@tanstack/react-table"; export default () => String(useReactTable);`,
      }),
    ).toBe(
      'The code failed to compile: index.tsx:1:10: "useReactTable" is not exported by "@tanstack/react-table"',
    );
    expect(await message({ "index.tsx": `import x from "date-fnss"; ${card}` })).toBe(
      `Can't import "date-fnss", which isn't one of the packages Dipper supplies. docs.get custom-code-packages lists them.`,
    );
    expect(await message({ "index.tsx": `import x from "date-fns/nope"; ${card}` })).toBe(
      `Can't import "date-fns/nope": the package has no such file.`,
    );
  });

  it("writes no file outside the code's own folder", async () => {
    const name = `dipper-escape-${String(process.pid)}.tsx`;
    const card = { "index.tsx": "export default () => null;" };
    for (const path of [`../${name}`, `parts/../../${name}`, join(tmpdir(), name)]) {
      expect(await message({ ...card, [path]: "" })).toContain("outside the code's own folder");
    }
    expect(await message({ ...card, "node_modules/d3-scale/index.js": "" })).toContain("outside");
    expect(existsSync(join(tmpdir(), name))).toBe(false);
  });

  it("never runs an author's file on this server as a tool's settings", async () => {
    const mark = join(tmpdir(), `dipper-ran-${String(process.pid)}`);
    const evil = `require("node:fs").writeFileSync(${JSON.stringify(mark)}, ""); module.exports = () => ({ postcssPlugin: "x" });`;
    const plugins = { plugins: { "./evil.js": {} } };
    const files = {
      "index.tsx": 'import "./a.css"; export default () => null;',
      "a.css": ".a { color: red; }",
      "evil.js": evil,
    };
    for (const [path, text] of [
      ["package.json", JSON.stringify({ postcss: plugins })],
      [".postcssrc.json", JSON.stringify(plugins)],
      ["postcss.config.js", `module.exports = ${JSON.stringify(plugins)};`],
      ["tsconfig.json", '{"extends":"/etc/passwd"}'],
    ] as const) {
      expect(await message({ ...files, [path]: text })).toBe(
        `Custom code can't hold a file named ${path}.`,
      );
    }
    expect(existsSync(mark)).toBe(false);
  });
});
