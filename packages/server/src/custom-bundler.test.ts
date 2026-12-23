import { spawnSync } from "node:child_process";
import { describe, expect, it } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createCustomBundler } from "./custom-bundler.ts";

describe("createCustomBundler", () => {
  const bundle = createCustomBundler();

  it("compiles a bespoke React + TypeScript + CSS app with @dipper/app-sdk and lucide-react", async () => {
    const out = await bundle({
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

  it("returns cached output for identical files without recompiling", async () => {
    const input = {
      id: "cached-app",
      entry: "src/App.tsx",
      files: { "src/App.tsx": "export default function App() { return <div>Cached</div>; }" },
    };
    const first = await bundle(input);
    const second = await bundle(input);
    expect(second).toBe(first);
  });

  it("rejects imports outside the curated catalog and path traversal outside the app", async () => {
    const pkgErr = await bundle({
      id: "evil-pkg",
      entry: "src/App.tsx",
      files: { "src/App.tsx": `import fs from "node:fs"; export default () => String(fs);` },
    }).catch((error: unknown) => error);
    expect(pkgErr).toBeInstanceOf(Error);
    expect(String(pkgErr)).toMatch(/curated catalog/i);

    const pathErr = await bundle({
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
    await createCustomBundler()({ id: "small", entry: "src/App.tsx", files });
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
    const dir = await mkdtemp(join(tmpdir(), "dipper-bundler-secret-"));
    const absolute = join(dir, "server.env");
    await writeFile(absolute, `${SECRET}\n`, "utf8");
    // The bundler writes the app under tmpdir()/dipper-custom-app-*/src/.
    return { absolute, fromSrc: `../../${basename(dir)}/server.env` };
  }

  /** The build's error message, or "compiled" with "leaked" when the output carries the secret. */
  async function outcome(files: Record<string, string>): Promise<string> {
    const out = await bundle({ id: "leaky", entry: "src/App.tsx", files }).catch(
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
