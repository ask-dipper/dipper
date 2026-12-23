// Server-side curated-catalog bundler for custom apps (concept/custom-apps.md):
// compiles src/ against Dipper's pinned browser packages with Vite and injects @dipper/app-sdk.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CommandError,
  type CustomBundleInput,
  type CustomBundleOutput,
  type CustomBundler,
} from "@dipper/core";
import { build, type Plugin } from "vite";

const UI_PKG_JSON = fileURLToPath(new URL("../../ui/package.json", import.meta.url));
const UI_TOKENS_CSS = fileURLToPath(new URL("../../ui/src/client/tokens.css", import.meta.url));
const uiRequire = createRequire(UI_PKG_JSON);

const BASE_RESET_CSS =
  "html,body,#root{margin:0;padding:0;min-height:100%;box-sizing:border-box;background:var(--theme-page);color:var(--theme-text);font-family:var(--theme-font);}";

async function loadDipperTokenCss(): Promise<string> {
  const tokens = await readFile(UI_TOKENS_CSS, "utf8");
  return `${tokens}\n${BASE_RESET_CSS}`;
}

const ALLOWED_PACKAGES = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "lucide-react",
  "@tanstack/react-table",
  "@tanstack/react-virtual",
  "clsx",
  "tailwind-merge",
  "radix-ui",
]);

const SDK_VIRTUAL_ID = "\0dipper-app-sdk";
const TEST_KIT = fileURLToPath(new URL("custom-test-kit.ts", import.meta.url));
const MAX_CACHE = 48;

const SDK_SOURCE = `
let nextId = 1;
const pending = new Map();

window.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object" || msg.type !== "dipper:response") return;
  const entry = pending.get(msg.id);
  if (!entry) return;
  pending.delete(msg.id);
  if (msg.ok) entry.resolve(msg.result);
  else entry.reject(new Error(typeof msg.error === "string" ? msg.error : "Host rejected call"));
});

function invoke(method, payload) {
  return new Promise((resolve, reject) => {
    const id = "req_" + String(nextId++);
    pending.set(id, { resolve, reject });
    window.parent.postMessage({ type: "dipper:request", id, method, payload }, "*");
  });
}

export const dipper = {
  dataset: (dataset, inputs) => invoke("dataset", { dataset, inputs }),
  query: (query) => invoke("query", { query }),
  user: {
    current: () => invoke("user.current", {}),
  },
  navigate: (path) => invoke("navigate", { path }),
  preferences: {
    get: (key) => invoke("preferences.get", { key }),
    set: (key, value) => invoke("preferences.set", { key, value }),
  },
  tables: {
    find: (table, filter, options) =>
      invoke("tables.find", {
        table,
        ...(filter === undefined ? {} : { filter }),
        ...(options?.limit === undefined ? {} : { limit: options.limit }),
      }),
    insert: (table, record) => invoke("tables.insert", { table, record }),
    update: (table, id, patch, options) =>
      invoke("tables.update", {
        table,
        id,
        patch,
        ...(options?.version === undefined ? {} : { version: options.version }),
      }),
    delete: (table, id) => invoke("tables.delete", { table, id }),
  },
  python: {
    run: (fn, input) => invoke("python.run", { fn, input }),
  },
  actions: {
    request: (command, payload) => invoke("actions.request", { command, payload }),
  },
};
`;

/** In a test there is no host to answer, so a call fails at once instead of waiting forever. */
const TEST_SDK_SOURCE = SDK_SOURCE.replace(
  /function invoke[\s\S]*?\n\}\n/u,
  `function invoke(method) {
  return Promise.reject(new Error("Tests can't call dipper." + method + ". Pass made-up inputs instead."));
}
`,
);

/** Runs one test file and writes the results where Dipper's browser reads them (unit-tests.ts). */
function testEntrySource(test: string): string {
  return `
import { runTests } from "@dipper/app-test";
void runTests(() => import("./${test}")).then((results) => {
  document.documentElement.setAttribute("data-tests", JSON.stringify(results));
});
`;
}

// A frame keeps its key presses, so it hands Dipper's own shortcuts (search and the chat) to the host.
const KEY_RELAY_SOURCE = `  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (event.altKey || !(event.metaKey || event.ctrlKey) || (key !== "k" && key !== "j")) return;
    event.preventDefault();
    window.parent.postMessage(
      {
        type: "dipper:key",
        key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
      },
      "*",
    );
  });
`;

function entryWrapperSource(entry: string): string {
  return `
import { Component } from "react";
import { createRoot } from "react-dom/client";
import App from "./${entry}";

class DipperErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    const message = error instanceof Error ? error.message : String(error);
    window.parent.postMessage({ type: "dipper:error", message }, "*");
  }
  render() {
    // The host draws the error over the frame, with a copy button and a way to send it to Dipper.
    if (this.state.error) return null;
    return this.props.children;
  }
}

const rootEl = document.getElementById("root");
if (rootEl) {
  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.type !== "dipper:theme") return;
    const html = document.documentElement;
    if (typeof msg.dark === "boolean") {
      html.classList.toggle("dark", msg.dark);
    }
    if (typeof msg.accent === "string" && msg.accent !== "" && msg.accent !== "coral") {
      html.setAttribute("data-accent", msg.accent);
    } else if ("accent" in msg) {
      html.removeAttribute("data-accent");
    }
  });
${KEY_RELAY_SOURCE}  createRoot(rootEl).render(
    <DipperErrorBoundary>
      <App />
    </DipperErrorBoundary>
  );
}
`;
}

function hashInput(input: CustomBundleInput): string {
  const hash = createHash("sha256");
  hash.update(input.entry);
  hash.update("\0");
  hash.update(input.test ?? "");
  hash.update("\0");
  for (const path of Object.keys(input.files).toSorted()) {
    hash.update(path);
    hash.update("\0");
    hash.update(input.files[path] ?? "");
    hash.update("\0");
  }
  return hash.digest("hex");
}

function resolveCurated(source: string): string {
  if (!ALLOWED_PACKAGES.has(source)) {
    throw new CommandError(
      "invalid_input",
      `Import "${source}" isn't in Dipper's curated catalog for custom apps.`,
    );
  }
  try {
    return uiRequire.resolve(source);
  } catch (error) {
    throw new CommandError(
      "invalid_input",
      `Curated package "${source}" isn't installed in this Dipper runtime.`,
      { cause: error },
    );
  }
}

function isInside(realRoot: string, path: string): boolean {
  return path === realRoot || path.startsWith(`${realRoot}/`);
}

const WEB_OR_INLINE = /^\s*['"]?\s*(?:data:|https?:\/\/|#)/iu;

function refuseCss(message: string): never {
  throw new CommandError(
    "invalid_input",
    `Blocked import outside custom app folder: custom app CSS ${message}`,
  );
}

/** The text inside the parentheses that open at `start`, up to the one that closes them. */
function insideParens(css: string, start: number): string {
  let depth = 0;
  for (let index = start; index < css.length; index += 1) {
    const char = css[index];
    depth += char === "(" ? 1 : 0;
    depth -= char === ")" ? 1 : 0;
    if (depth === 0) {
      return css.slice(start + 1, index);
    }
  }
  return css.slice(start + 1);
}

/**
 * Vite reads the file a CSS url(), image-set() or @import names, with a resolver that skips this
 * bundler's plugins, and inlines it into the bundle. An app holds no image or font files, so its
 * CSS may only name data: and web addresses, and imports other CSS from its code instead.
 */
function checkCss(css: string): void {
  if (/@import/iu.test(css)) {
    refuseCss("can't use @import. Import the CSS file from the app's code instead.");
  }
  for (const match of css.matchAll(/url\s*\(/giu)) {
    const after = css.slice(match.index + match[0].length);
    if (!WEB_OR_INLINE.test(after)) {
      refuseCss("url() may only name a data: or https:// address.");
    }
  }
  for (const match of css.matchAll(/image-set\s*\(/giu)) {
    const inside = insideParens(css, match.index + match[0].length - 1);
    const strings = inside.match(/(['"])[^'"]*\1/gu) ?? [];
    if (strings.some((text) => !WEB_OR_INLINE.test(text))) {
      refuseCss("image-set() may only name data: or https:// addresses.");
    }
  }
}

/**
 * Vite turns new URL("<path>", import.meta.url) into the file's contents, and resolves a relative
 * path itself without asking any resolver. The bundle is an IIFE, where import.meta has no
 * meaning, so an app module may not use it. This runs after TypeScript is compiled away, on the
 * same code Vite's asset step reads.
 */
function importMetaGuard(realRoot: string): Plugin {
  return {
    name: "dipper-no-import-meta-url",
    transform(code, id) {
      const [file = ""] = id.split("?");
      if (isInside(realRoot, file) && /\bimport\s*\.\s*meta\s*\.\s*url\b/u.test(code)) {
        throw new CommandError(
          "invalid_input",
          "Blocked import outside custom app folder: custom apps can't use import.meta.url.",
        );
      }
      return null;
    },
  };
}

/** What Dipper itself supplies: the SDK, and in a test page the kit tests are written with. */
function providedModule(source: string, testing: boolean): string | undefined {
  if (source === "@dipper/app-sdk") {
    return SDK_VIRTUAL_ID;
  }
  return testing && source === "@dipper/app-test" ? TEST_KIT : undefined;
}

function allowlistPlugin(realRoot: string, testing: boolean): Plugin {
  return {
    name: "dipper-curated-allowlist",
    enforce: "pre",
    async resolveId(source, importer) {
      const provided = providedModule(source, testing);
      if (provided !== undefined) {
        return provided;
      }
      if (importer === undefined || importer.startsWith("\0")) {
        return null;
      }
      const realImporter = await realpath(importer).catch(() => importer);
      if (!realImporter.startsWith(realRoot)) {
        return null;
      }
      if (source.startsWith(".") || source.startsWith("/")) {
        const target = source.startsWith("/")
          ? resolve(source)
          : resolve(realImporter, "..", source);
        if (target !== realRoot && !target.startsWith(`${realRoot}/`)) {
          throw new CommandError(
            "invalid_input",
            `Blocked import outside custom app folder: "${source}".`,
          );
        }
        return null;
      }
      return resolveCurated(source);
    },
    load(id) {
      if (id !== SDK_VIRTUAL_ID) {
        return null;
      }
      return testing ? TEST_SDK_SOURCE : SDK_SOURCE;
    },
    transform(code, id) {
      const [file = ""] = id.split("?");
      if (isInside(realRoot, file) && file.endsWith(".css")) {
        checkCss(code);
      }
      return null;
    },
  };
}

function extractAssets(result: Awaited<ReturnType<typeof build>>): { code: string; css: string } {
  const outputs = Array.isArray(result) ? result : [result];
  const first = outputs[0];
  if (first === undefined || !("output" in first)) {
    throw new CommandError("upstream", "Custom app bundler produced no output.");
  }
  const chunk = first.output.find((item) => item.type === "chunk");
  if (chunk?.type !== "chunk") {
    throw new CommandError("upstream", "Custom app bundler emitted no JavaScript chunk.");
  }
  const css = first.output
    .filter((item) => item.type === "asset" && item.fileName.endsWith(".css"))
    .map((item) => (item.type === "asset" && typeof item.source === "string" ? item.source : ""))
    .join("\n");
  return { code: chunk.code, css };
}

async function compilePackage(input: CustomBundleInput, hash: string): Promise<CustomBundleOutput> {
  const workDir = await mkdtemp(join(tmpdir(), "dipper-custom-app-"));
  try {
    for (const [rel, content] of Object.entries(input.files)) {
      const target = join(workDir, rel);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
    }
    const entryFile = join(workDir, "__dipper_entry.tsx");
    const source =
      input.test === undefined ? entryWrapperSource(input.entry) : testEntrySource(input.test);
    await writeFile(entryFile, source, "utf8");
    const realRoot = await realpath(workDir);
    const result = await build({
      root: realRoot,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins: [allowlistPlugin(realRoot, input.test !== undefined), importMetaGuard(realRoot)],
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        write: false,
        minify: true,
        cssCodeSplit: false,
        lib: {
          entry: entryFile,
          formats: ["iife"],
          name: "__DipperCustomApp",
          fileName: "app",
          cssFileName: "app",
        },
      },
    });
    const { code, css } = extractAssets(result);
    const tokenCss = await loadDipperTokenCss();
    const combinedCss = css === "" ? tokenCss : `${tokenCss}\n${css}`;
    return { code, css: combinedCss, hash };
  } catch (error) {
    if (error instanceof CommandError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new CommandError("invalid_input", `Custom app failed to compile: ${message}`, {
      cause: error,
    });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** Creates a cached curated-catalog bundler for custom apps on Dipper's web server. */
export function createCustomBundler(): CustomBundler {
  const cache = new Map<string, CustomBundleOutput>();
  return async (input) => {
    const hash = hashInput(input);
    const hit = cache.get(hash);
    if (hit !== undefined) {
      return hit;
    }
    const compiled = await compilePackage(input, hash);
    if (cache.size >= MAX_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
    cache.set(hash, compiled);
    return compiled;
  };
}
