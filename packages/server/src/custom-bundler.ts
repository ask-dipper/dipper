// Compiles the code of custom apps and custom components (concept/custom-code.md) with Vite, against
// the packages Dipper supplies, and injects @dipper/app-sdk or @dipper/component-sdk.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  CommandError,
  importProblem,
  type CodeKind,
  type CustomBundleInput,
  type CustomBundleOutput,
  type CustomBundler,
} from "@dipper/core";
import { build, type Plugin } from "vite";
import { PLOTLY, resolvesFrom, sdkFile } from "./custom-packages.ts";
import { baseStyles, utilityStyles } from "./custom-styles.ts";

const SDK_VIRTUAL_ID = "\0dipper-app-sdk";
const MAX_CACHE = 48;
const ENTRY = "__dipper_entry.tsx";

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

/** A component's own frame lives in packages/app-kit, which passes the code its props. */
const componentEntrySource = (entry: string): string => `
import { mount } from "@dipper/app-kit/mount";
import Body from "./${entry}";
mount(Body);
`;

function hashInput(input: CustomBundleInput): string {
  const hash = createHash("sha256");
  hash.update(input.kind);
  hash.update("\0");
  hash.update(input.entry);
  hash.update("\0");
  for (const path of Object.keys(input.files).toSorted()) {
    hash.update(path);
    hash.update("\0");
    hash.update(input.files[path] ?? "");
    hash.update("\0");
  }
  return hash.digest("hex");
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

/** The importing file's real path when it is one of the code's own, not a package's. */
async function ownFile(realRoot: string, importer?: string): Promise<string | undefined> {
  if (importer === undefined || importer.startsWith("\0")) {
    return undefined;
  }
  const real = await realpath(importer).catch(() => importer);
  return real.startsWith(realRoot) ? real : undefined;
}

/** A file import may name only the code's own files. */
function refuseOutside(realRoot: string, importer: string, source: string): void {
  const target = source.startsWith("/") ? resolve(source) : resolve(importer, "..", source);
  if (target !== realRoot && !target.startsWith(`${realRoot}/`)) {
    throw new CommandError(
      "invalid_input",
      `Blocked import outside custom app folder: "${source}".`,
    );
  }
}

const suppliedFile = (source: string): string | undefined =>
  source === "@dipper/app-sdk" ? SDK_VIRTUAL_ID : sdkFile(source);

function refuseMissing(source: string): never {
  throw new CommandError(
    "invalid_input",
    `Can't import "${source}": the package has no such file.`,
  );
}

/** What code may import by its kind, and where each package comes from. */
function allowlistPlugin(realRoot: string, kind: CodeKind): Plugin {
  const own = join(realRoot, ENTRY);
  return {
    name: "dipper-supplied-packages",
    enforce: "pre",
    async resolveId(source, importer) {
      if (source === PLOTLY) {
        return this.resolve("plotly.js", resolvesFrom("plotly.js"), { skipSelf: true });
      }
      const realImporter = await ownFile(realRoot, importer);
      if (realImporter === undefined) {
        return null;
      }
      if (source.startsWith(".") || source.startsWith("/")) {
        refuseOutside(realRoot, realImporter, source);
        return null;
      }
      const problem = importer === own ? undefined : importProblem(source, kind);
      if (problem !== undefined) {
        throw new CommandError("invalid_input", `Can't import ${problem}`);
      }
      return (
        suppliedFile(source) ??
        (await this.resolve(source, resolvesFrom(source), { skipSelf: true })) ??
        refuseMissing(source)
      );
    },
    load(id) {
      return id === SDK_VIRTUAL_ID ? SDK_SOURCE : null;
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
    throw new CommandError("upstream", "The bundler produced no output.");
  }
  const chunk = first.output.find((item) => item.type === "chunk");
  if (chunk?.type !== "chunk") {
    throw new CommandError("upstream", "The bundler emitted no JavaScript chunk.");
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
    const realRoot = await realpath(workDir);
    const entryFile = join(realRoot, ENTRY);
    const { kind, entry } = input;
    const wrapper = kind === "app" ? entryWrapperSource(entry) : componentEntrySource(entry);
    await writeFile(entryFile, wrapper, "utf8");
    const result = await build({
      root: realRoot,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins: [allowlistPlugin(realRoot, kind), importMetaGuard(realRoot)],
      resolve: { dedupe: ["react", "react-dom"] },
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production"), global: "globalThis" },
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
    const styles = [await baseStyles(kind), await utilityStyles(kind, input.files), css];
    return { code, css: styles.filter((each) => each !== "").join("\n"), hash };
  } catch (error) {
    if (error instanceof CommandError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new CommandError("invalid_input", `The code failed to compile: ${message}`, {
      cause: error,
    });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** Creates the compiler for custom apps and components, with a cache, on Dipper's web server. */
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
