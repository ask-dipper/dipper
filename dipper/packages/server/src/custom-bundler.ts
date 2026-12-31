// Compiles the code of custom apps and custom components (concept/custom-code.md) with Vite, against
// the packages Dipper supplies, and injects @dipper/app-sdk or @dipper/component-sdk.
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";
import {
  CommandError,
  importProblem,
  type CodeKind,
  type CustomBundleInput,
  type CustomBundleOutput,
  type CustomBundler,
} from "@dipper/core";
import type { build, InlineConfig, Plugin } from "vite";
import { buildError, ENTRY, WORK_FOLDER } from "./custom-build-errors.ts";
import { writeCode } from "./custom-files.ts";
import type { loopGuards as LoopGuards } from "./custom-loops.ts";
import { LOOP_GUARD, PLOTLY, resolvesFrom, sdkFile } from "./custom-packages.ts";
import { baseStyles, utilityStyles } from "./custom-styles.ts";

const SDK_VIRTUAL_ID = "\0dipper-app-sdk";
const TEST_KIT = fileURLToPath(new URL("custom-test-kit.ts", import.meta.url));
const MAX_CACHE = 48;
// An app with a chart library can have five million characters of JavaScript alone.
// Budget up to two bytes per character, around 32 MiB across all finished bundles.
const MAX_CHARACTERS = 16 * 1024 * 1024;
const IDLE_MS = 10 * 60_000;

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
  function: (name, params) => invoke("function", { name, params }),
  user: {
    current: () => invoke("user.current", {}),
  },
  navigate: (path) => invoke("navigate", { path }),
  download: (file) => invoke("download", file),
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
    page: (table, filter, options) =>
      invoke("tables.page", {
        table,
        ...(filter === undefined ? {} : { filter }),
        ...(options?.limit === undefined ? {} : { limit: options.limit }),
        ...(options?.offset === undefined ? {} : { offset: options.offset }),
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

/** A component's own frame lives in packages/app-kit, which passes the code its props. */
const componentEntrySource = (entry: string): string => `
import { mount } from "@dipper/app-kit/mount";
import Body from "./${entry}";
mount(Body);
`;

function entrySource({ kind, entry, test }: CustomBundleInput): string {
  if (test !== undefined) {
    return testEntrySource(test);
  }
  return kind === "app" ? entryWrapperSource(entry) : componentEntrySource(entry);
}

function keyOf(input: CustomBundleInput): string {
  const hash = createHash("sha256");
  hash.update(input.kind);
  hash.update("\0");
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

function isInside(realRoot: string, path: string): boolean {
  return path === realRoot || path.startsWith(`${realRoot}/`);
}

const WEB_OR_INLINE = /^\s*['"]?\s*(?:data:|https?:\/\/|#)/iu;

function refuseOutside(detail: string): never {
  throw new CommandError("invalid_input", `Blocked import outside custom app folder: ${detail}`);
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

/** What Vite reads as CSS. It goes by the whole name, so "rows.json?a=.css" is CSS too. */
const CSS_NAME = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/u;

/**
 * Vite reads the file a CSS url(), image-set() or @import names, with a resolver that skips this
 * bundler's plugins, and inlines it into the bundle. An app holds no image or font files, so its
 * CSS may only name data: and web addresses, and imports other CSS from its code instead.
 */
function checkCss(css: string): void {
  if (/@import/iu.test(css)) {
    refuseOutside(
      "custom app CSS can't use @import. Import the CSS file from the app's code instead.",
    );
  }
  for (const match of css.matchAll(/url\s*\(/giu)) {
    const after = css.slice(match.index + match[0].length);
    if (!WEB_OR_INLINE.test(after)) {
      refuseOutside("custom app CSS url() may only name a data: or https:// address.");
    }
  }
  for (const match of css.matchAll(/image-set\s*\(/giu)) {
    const inside = insideParens(css, match.index + match[0].length - 1);
    const strings = inside.match(/(['"])[^'"]*\1/gu) ?? [];
    if (strings.some((text) => !WEB_OR_INLINE.test(text))) {
      refuseOutside("custom app CSS image-set() may only name data: or https:// addresses.");
    }
  }
}

/** What JavaScript allows between two words: spaces, line breaks and comments. */
const SPACE = String.raw`\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/.*[\n\r\u2028\u2029]`;
const GAP = `(?:${SPACE})*`;
/** Every import.meta except import.meta.env, however it is spelled. */
const IMPORT_META = new RegExp(
  String.raw`\bimport${GAP}\.${GAP}meta\b(?!${GAP}\??\.${GAP}env\b)`,
  "u",
);
/** An import() of a template with a gap in it, such as import(`./${name}.js`). */
const IMPORT_PATTERN = new RegExp(
  `\\bimport${GAP}\\((?:${SPACE}|\\()*\`(?:[^\`\\\\]|\\\\[^])*?\\$\\{`,
  "u",
);

/**
 * Vite turns new URL("<path>", import.meta.url) into the file's contents and import.meta.glob, or an
 * import() of a template, into a list of the files that match. It finds them all itself without
 * asking any resolver. The bundle is an IIFE, where neither works, so an app module may not use
 * them. This runs after TypeScript is compiled away, on the same code Vite's own steps read.
 */
function fileLookupGuard(realRoot: string): Plugin {
  return {
    name: "dipper-no-file-lookup",
    transform(code, id) {
      const [file = ""] = id.split("?");
      if (!isInside(realRoot, file)) {
        return null;
      }
      if (IMPORT_META.test(code)) {
        refuseOutside("custom code can't use import.meta.url, import.meta.glob or the like.");
      }
      if (IMPORT_PATTERN.test(code)) {
        refuseOutside("import() needs the file's whole name, without ${} in it.");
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
function requireOwn(realRoot: string, importer: string, source: string): void {
  if (!isInside(realRoot, resolve(importer, "..", source))) {
    refuseOutside(`"${source}".`);
  }
}

const WORKER = /[?&](?:worker|sharedworker)(?:[&=#]|$)/u;

/** The frame runs no workers, and Vite builds one as a bundle of its own. */
function refuseWorker(source: string): void {
  if (WORKER.test(source)) {
    throw new CommandError(
      "invalid_input",
      `Can't import "${source}": web workers don't run in custom code. Import the file without it.`,
    );
  }
}

/** What only a test page has: the kit tests are written with. */
const testFile = (source: string, testing: boolean): string | undefined =>
  testing && source === "@dipper/app-test" ? TEST_KIT : undefined;

const suppliedFile = (source: string): string | undefined =>
  source === "@dipper/app-sdk" ? SDK_VIRTUAL_ID : sdkFile(source);

function refuseMissing(source: string): never {
  throw new CommandError(
    "invalid_input",
    `Can't import "${source}": the package has no such file.`,
  );
}

function requireAllowed(source: string, kind: CodeKind): void {
  const problem = importProblem(source, kind);
  if (problem !== undefined) {
    throw new CommandError("invalid_input", `Can't import ${problem}`);
  }
}

/** What code may import by its kind, and where each package comes from. */
function allowlistPlugin(realRoot: string, kind: CodeKind, testing: boolean): Plugin {
  const own = join(realRoot, ENTRY);
  return {
    name: "dipper-supplied-packages",
    enforce: "pre",
    async resolveId(source, importer) {
      if (source === LOOP_GUARD) {
        return sdkFile(source);
      }
      if (source === PLOTLY) {
        return this.resolve("plotly.js", resolvesFrom("plotly.js"), { skipSelf: true });
      }
      const realImporter = await ownFile(realRoot, importer);
      if (realImporter === undefined) {
        return null;
      }
      refuseWorker(source);
      if (source.startsWith(".") || source.startsWith("/")) {
        requireOwn(realRoot, realImporter, source);
        return null;
      }
      const kit = testFile(source, testing);
      if (kit !== undefined) {
        return kit;
      }
      if (importer !== own) {
        requireAllowed(source, kind);
      }
      return (
        suppliedFile(source) ??
        (await this.resolve(source, resolvesFrom(source), { skipSelf: true }).catch(() => null)) ??
        refuseMissing(source)
      );
    },
    load(id) {
      if (id !== SDK_VIRTUAL_ID) {
        return null;
      }
      return testing ? TEST_SDK_SOURCE : SDK_SOURCE;
    },
    transform(code, id) {
      const [file = ""] = id.split("?");
      if (isInside(realRoot, file) && CSS_NAME.test(id)) {
        checkCss(code);
      }
      return null;
    },
  };
}

/** What keeps the code to its own files and the supplied packages. Every bundle needs all of it. */
const fileGuards = (realRoot: string, kind: CodeKind, testing: boolean): Plugin[] => [
  allowlistPlugin(realRoot, kind, testing),
  fileLookupGuard(realRoot),
];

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

/** The file's path as its author knows it, or undefined for Dipper's files and a package's. */
function authorPath(realRoot: string, id: string): string | undefined {
  const [file = ""] = id.split("?");
  return isInside(realRoot, file) && file !== join(realRoot, ENTRY)
    ? relative(realRoot, file)
    : undefined;
}

/** How Vite builds the code in this folder. Exported so a test can try the worker's guards alone. */
export function buildOptions(
  realRoot: string,
  input: CustomBundleInput,
  loopGuards: typeof LoopGuards,
): InlineConfig {
  const { kind } = input;
  const guards = () => fileGuards(realRoot, kind, input.test !== undefined);
  return {
    root: realRoot,
    configFile: false,
    mode: "production",
    logLevel: "silent",
    plugins: [
      // First, so it reads the author's own text, with its lines.
      ...(kind === "component" ? [loopGuards((id) => authorPath(realRoot, id))] : []),
      ...guards(),
    ],
    // Vite builds a worker as a bundle of its own, which the plugins above never see.
    worker: { plugins: guards },
    // Named here, so Vite doesn't look for a PostCSS config, which is code it runs on this server.
    // A CSS module could read any file here through "composes", so there are none.
    css: { postcss: {}, modules: false },
    resolve: { dedupe: ["react", "react-dom"] },
    oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production"), global: "globalThis" },
    build: {
      write: false,
      minify: true,
      cssCodeSplit: false,
      lib: {
        entry: join(realRoot, ENTRY),
        formats: ["iife"],
        name: "__DipperCustomApp",
        fileName: "app",
        cssFileName: "app",
      },
    },
  };
}

async function compilePackage(input: CustomBundleInput): Promise<CustomBundleOutput> {
  // Vite is slow to load, and a server that starts may never compile an app.
  const [vite, { loopGuards }] = await Promise.all([import("vite"), import("./custom-loops.ts")]);
  const workDir = await mkdtemp(join(tmpdir(), WORK_FOLDER));
  try {
    await writeCode(workDir, input.files);
    const realRoot = await realpath(workDir);
    const entryFile = join(realRoot, ENTRY);
    await writeFile(entryFile, entrySource(input), "utf8");
    const result = await vite.build(buildOptions(realRoot, input, loopGuards));
    const { code, css } = extractAssets(result);
    const parts = [await baseStyles(input.kind), await utilityStyles(input.kind, input.files), css];
    const styles = parts.filter((each) => each !== "").join("\n");
    // Of what the frame gets, so it changes with Dipper's own runtime, styles, and packages too.
    const hash = createHash("sha256").update(code).update("\0").update(styles).digest("hex");
    return { code, css: styles, hash };
  } catch (error) {
    throw buildError(error, input.entry);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

const characters = ({ code, css }: CustomBundleOutput) => code.length + (css?.length ?? 0);

/** Keep the most recently used bundles until the server goes ten minutes without using one. */
function finishedBundles() {
  const kept = new Map<string, CustomBundleOutput>();
  let used = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  function touch() {
    idle ??= setTimeout(() => {
      kept.clear();
      used = 0;
      idle = undefined;
    }, IDLE_MS).unref();
    idle.refresh();
  }
  return {
    get(key: string) {
      const bundle = kept.get(key);
      if (bundle !== undefined) {
        kept.delete(key);
        kept.set(key, bundle);
        touch();
      }
      return bundle;
    },
    add(key: string, bundle: CustomBundleOutput) {
      const size = characters(bundle);
      if (size > MAX_CHARACTERS) {
        return;
      }
      kept.set(key, bundle);
      used += size;
      touch();
      for (const [oldest, value] of kept) {
        if (kept.size <= MAX_CACHE && used <= MAX_CHARACTERS) {
          break;
        }
        kept.delete(oldest);
        used -= characters(value);
      }
    },
  };
}

/** Cards that ask for the same code share one compile, even as finished bundles expire. */
export function createCustomBundler(compile: CustomBundler = compilePackage): CustomBundler {
  const cache = finishedBundles();
  const running = new Map<string, Promise<CustomBundleOutput>>();
  return async (input) => {
    const key = keyOf(input);
    const hit = cache.get(key) ?? running.get(key);
    if (hit !== undefined) {
      return hit;
    }
    const compiling = compile(input);
    running.set(key, compiling);
    try {
      const bundle = await compiling;
      cache.add(key, bundle);
      return bundle;
    } finally {
      running.delete(key);
    }
  };
}
