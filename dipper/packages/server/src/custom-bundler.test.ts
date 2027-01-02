import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { tempFolder } from "../../../scripts/test/temp-folder.ts";
import { createCustomBundler } from "./custom-bundler.ts";

describe("createCustomBundler", () => {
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

  it("inlines declared custom fonts into bundle CSS and includes them in the cache key", async () => {
    const fonts = {
      loadCss: async (specs: readonly string[]) =>
        Promise.resolve(specs.map((name) => `@font-face { font-family: '${name}'; }`).join("\n")),
    };
    const bundler = createCustomBundler(undefined, { fonts });
    const files = { "src/App.tsx": "export default () => <main>Hi</main>;" };
    const a = await bundler({
      kind: "app",
      id: "font-app",
      entry: "src/App.tsx",
      files,
      fonts: ["Playfair Display"],
    });
    const b = await bundler({
      kind: "app",
      id: "font-app",
      entry: "src/App.tsx",
      files,
      fonts: ["Space Grotesk"],
    });
    expect(a.css).toContain("@font-face { font-family: 'Playfair Display'; }");
    expect(b.css).toContain("@font-face { font-family: 'Space Grotesk'; }");
    expect(a.hash).not.toBe(b.hash);
  });

  it("compiles again once a font that couldn't be fetched can be", async () => {
    const face = "@font-face { font-family: 'Inter'; }";
    const answers = ["", "", face, face];
    const fonts = { loadCss: async () => Promise.resolve(answers.shift() ?? face) };
    const compiled: string[] = [];
    const bundler = createCustomBundler(
      async (_input, fontCss) => {
        compiled.push(fontCss);
        return Promise.resolve({ code: "app", css: fontCss, hash: fontCss });
      },
      { fonts },
    );
    const app = async () =>
      bundler({ kind: "app", id: "a", entry: "view.tsx", files: {}, fonts: ["Inter"] });
    await app();
    expect((await app()).css).toBe("");
    expect((await app()).css).toBe(face);
    await app();
    expect(compiled).toEqual(["", face]);
  });
});
