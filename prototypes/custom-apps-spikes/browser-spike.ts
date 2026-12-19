// Phase 0 Spike 1: Server-side curated bundling (Vite 8 / Rolldown) + isolated sandboxed iframe
// security & postMessage SDK verification in real headless Chromium (Playwright).
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const uiRequire = createRequire(resolve("packages/ui/package.json"));
const { build } = (await import(pathToFileURL(uiRequire.resolve("vite")).href)) as typeof import("../../packages/ui/node_modules/vite/dist/node/index.js");
const { default: react } = (await import(
  pathToFileURL(uiRequire.resolve("@vitejs/plugin-react")).href
)) as typeof import("../../packages/ui/node_modules/@vitejs/plugin-react/dist/index.d.ts");
type Plugin = import("../../packages/ui/node_modules/vite/dist/node/index.js").Plugin;

const ALLOWED_PACKAGES = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "lucide-react",
  "@dipper/app-sdk",
]);

const SDK_VIRTUAL_ID = "\0dipper-app-sdk";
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
  else entry.reject(new Error(msg.error || "Host rejected call"));
});

function invoke(method, payload) {
  return new Promise((resolve, reject) => {
    const id = "req_" + String(nextId++);
    pending.set(id, { resolve, reject });
    window.parent.postMessage({ type: "dipper:request", id, method, payload }, "*");
  });
}

export const dipper = {
  query: (dataset, params) => invoke("query", { dataset, params }),
  actions: {
    request: (command, payload) => invoke("action.request", { command, payload }),
  },
};
`;

function curatedAllowlistPlugin(appRoot: string): Plugin {
  const realRoot = realpathSync(appRoot);
  return {
    name: "dipper-curated-allowlist",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "@dipper/app-sdk") {
        return SDK_VIRTUAL_ID;
      }
      // Entry point or imports originating from inside curated node_modules packages
      if (importer === undefined) {
        return null;
      }
      const realImporter = importer.startsWith("\0") ? importer : realpathSync(importer);
      if (!realImporter.startsWith(realRoot)) {
        return null;
      }
      if (source.startsWith(".") || source.startsWith("/")) {
        const target = source.startsWith("/") ? resolve(source) : resolve(realImporter, "..", source);
        if (!target.startsWith(realRoot + "/") && target !== realRoot) {
          throw new Error(`Blocked import outside app directory: "${source}"`);
        }
        return null;
      }
      // Allow curated packages only — resolve directly to Dipper's pinned copy
      if (ALLOWED_PACKAGES.has(source)) {
        return uiRequire.resolve(source);
      }
      throw new Error(`Blocked disallowed import: "${source}" (not in curated catalog)`);
    },
    load(id) {
      if (id === SDK_VIRTUAL_ID) {
        return SDK_SOURCE;
      }
      return null;
    },
  };
}

async function compileCustomApp(appDir: string): Promise<{ code: string; ms: number; bytes: number }> {
  const start = performance.now();
  const result = await build({
    root: appDir,
    logLevel: "silent",
    resolve: {
      // Resolve curated packages from packages/ui's node_modules
      modules: [resolve("packages/ui/node_modules"), resolve("node_modules")],
    },
    plugins: [curatedAllowlistPlugin(appDir), react()],
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    build: {
      write: false,
      minify: true,
      lib: {
        entry: join(appDir, "entry.tsx"),
        formats: ["iife"],
        name: "__DipperCustomApp",
      },
    },
  });
  const ms = performance.now() - start;
  const outputs = Array.isArray(result) ? result : [result];
  const first = outputs[0];
  if (!first || !("output" in first)) {
    throw new Error("Expected RollupOutput array");
  }
  const chunk = first.output.find((item) => item.type === "chunk");
  if (!chunk || chunk.type !== "chunk") {
    throw new Error("No JS chunk emitted");
  }
  return { code: chunk.code, ms, bytes: Buffer.byteLength(chunk.code, "utf8") };
}

const SAMPLE_APP_TSX = `
import { useEffect, useState } from "react";
import { dipper } from "@dipper/app-sdk";

export default function App() {
  const [rows, setRows] = useState([]);
  const [probes, setProbes] = useState({});

  useEffect(() => {
    (async () => {
      const results = {};

      // 1. Governed query via postMessage SDK
      try {
        const res = await dipper.query("orders.bfcm_2025", { region: "UK" });
        setRows(res.rows);
        results.sdkQuery = "ok:" + String(res.rows.length);
      } catch (e) {
        results.sdkQuery = "err:" + String(e);
      }

      // 2. Unauthorized action rejected by host capability gate
      try {
        await dipper.actions.request("source.remove", { source: "shopify" });
        results.blockedAction = "FAIL_ALLOWED";
      } catch (e) {
        results.blockedAction = "blocked:" + (e instanceof Error ? e.message : String(e));
      }

      // 3. Host DOM access probe
      try {
        const title = window.parent.document.title;
        results.parentDom = "FAIL_READ:" + title;
      } catch (e) {
        results.parentDom = "blocked:" + (e instanceof Error ? e.name : "Error");
      }

      // 4. Host cookie / localStorage probe
      try {
        const c = document.cookie;
        results.cookie = c ? "FAIL_COOKIE:" + c : "empty_or_blocked";
      } catch (e) {
        results.cookie = "blocked:" + (e instanceof Error ? e.name : "Error");
      }
      try {
        const s = window.localStorage.getItem("host_secret");
        results.localStorage = s ? "FAIL_STORAGE:" + s : "empty";
      } catch (e) {
        results.localStorage = "blocked:" + (e instanceof Error ? e.name : "Error");
      }

      // 5. Outbound external fetch probe
      try {
        await fetch("https://example.com/");
        results.externalFetch = "FAIL_FETCHED";
      } catch (e) {
        results.externalFetch = "blocked:" + (e instanceof Error ? e.name : "Error");
      }

      // 6. Same-host secret API fetch probe (host port passed via hash)
      const hostOrigin = window.location.hash.slice(1);
      if (hostOrigin) {
        try {
          await fetch(hostOrigin + "/api/secret");
          results.hostApiFetch = "FAIL_FETCHED";
        } catch (e) {
          results.hostApiFetch = "blocked:" + (e instanceof Error ? e.name : "Error");
        }
      }

      setProbes(results);
      window.parent.postMessage({ type: "spike:probes", results }, "*");
    })();
  }, []);

  return (
    <div style={{ background: "#0b0d11", color: "#f4f1ea", padding: 20, fontFamily: "monospace" }}>
      <h1 data-testid="bespoke-title" style={{ color: "#ff5a1f" }}>BFCM // BESPOKE SANDBOX</h1>
      <p data-testid="row-count">Rows loaded: {rows.length}</p>
      <svg width="120" height="24" data-testid="bespoke-svg">
        <rect x="0" y="4" width="90" height="14" fill="#2ceaa3" />
      </svg>
      <pre data-testid="probes">{JSON.stringify(probes, null, 2)}</pre>
    </div>
  );
}
`;

const ENTRY_TSX = `
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
createRoot(document.getElementById("root")).render(<App />);
`;

async function main() {
  const tempRoot = mkdtempSync(join(tmpdir(), "dipper-browser-spike-"));
  try {
    // 1. Test disallowed import rejection
    const badDir = join(tempRoot, "bad-app");
    mkdtempSync(join(tempRoot, "check-"));
    const fsBad = join(tempRoot, "bad-import");
    await import("node:fs/promises").then((m) => m.mkdir(fsBad, { recursive: true }));
    writeFileSync(join(fsBad, "entry.tsx"), `import fs from "node:fs"; console.log(fs);`);
    let badImportRejected = "";
    try {
      await compileCustomApp(fsBad);
    } catch (err) {
      badImportRejected = err instanceof Error ? err.message : String(err);
    }
    console.log("1. Disallowed import check:", badImportRejected || "FAILED (was allowed!)");

    // 2. Compile good bespoke app twice (cold + warm)
    const goodDir = join(tempRoot, "good-app");
    await import("node:fs/promises").then((m) => m.mkdir(goodDir, { recursive: true }));
    writeFileSync(join(goodDir, "App.tsx"), SAMPLE_APP_TSX);
    writeFileSync(join(goodDir, "entry.tsx"), ENTRY_TSX);

    const cold = await compileCustomApp(goodDir);
    const warm = await compileCustomApp(goodDir);
    console.log(
      `2. Bundle compile times: cold=${cold.ms.toFixed(0)}ms, warm=${warm.ms.toFixed(0)}ms, size=${(cold.bytes / 1024).toFixed(1)} KB`,
    );

    // 3. Spin up local host server + sandboxed iframe with strict CSP
    let secretEndpointHits = 0;
    const nonce = randomBytes(16).toString("base64");
    const csp = [
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      "style-src 'unsafe-inline'",
      "img-src data: blob:",
      "font-src data:",
      "connect-src 'none'",
      "frame-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ].join("; ");

    const escapedJs = cold.code.replace(/<\/script>/gi, "<\\/script>");
    const iframeHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}">${escapedJs}</script>
</body>
</html>`;

    const server = createServer((req, res) => {
      if (req.url === "/api/secret") {
        secretEndpointHits += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ secret: "SHOULD_NEVER_BE_REACHED" }));
        return;
      }
      if (req.url === "/iframe") {
        // Serve the untrusted app with strict CSP + Sandbox header too
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": csp,
          "cache-control": "no-store",
        });
        res.end(iframeHtml);
        return;
      }
      // Host page with sensitive cookie & localStorage
      const hostOrigin = `http://${req.headers.host}`;
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "dipper_session=SECRET_HOST_COOKIE_999; Path=/",
      });
      res.end(`<!doctype html>
<html>
<head><title>Dipper Host Secret Title</title></head>
<body>
  <script>
    localStorage.setItem("host_secret", "HOST_LOCAL_STORAGE_SECRET");
    window.__probeResults = null;
    window.addEventListener("message", (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "spike:probes") {
        window.__probeResults = msg.results;
        return;
      }
      if (msg.type === "dipper:request") {
        if (msg.method === "query" && msg.payload.dataset === "orders.bfcm_2025") {
          event.source.postMessage({
            type: "dipper:response",
            id: msg.id,
            ok: true,
            result: { rows: [{ sku: "HB-500", rev: 14200 }, { sku: "ER-1KG", rev: 28900 }] },
          }, "*");
          return;
        }
        event.source.postMessage({
          type: "dipper:response",
          id: msg.id,
          ok: false,
          error: "Capability not declared in app.yaml",
        }, "*");
      }
    });
  </script>
  <iframe
    id="app-frame"
    sandbox="allow-scripts"
    src="/iframe#${hostOrigin}"
    style="width:640px;height:420px;border:0;"
  ></iframe>
</body>
</html>`);
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server");
    const url = `http://127.0.0.1:${String(addr.port)}/`;

    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const cspViolations: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") cspViolations.push(msg.text());
      });

      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForFunction(() => (window as unknown as { __probeResults: unknown }).__probeResults !== null, {
        timeout: 10_000,
      });

      const probes = await page.evaluate(
        () => (window as unknown as { __probeResults: Record<string, string> }).__probeResults,
      );
      const frame = page.frameLocator("#app-frame");
      const titleText = await frame.getByTestId("bespoke-title").textContent();
      const rowText = await frame.getByTestId("row-count").textContent();
      const svgCount = await frame.getByTestId("bespoke-svg").count();

      console.log("3. Rendered inside sandboxed iframe:", { titleText, rowText, svgCount });
      console.log("4. Security & SDK probe results:", probes);
      console.log("5. Host /api/secret hits:", secretEndpointHits);
      console.log("6. Browser CSP console blocks captured:", cspViolations.length);

      // Strict assertions
      const ok =
        badImportRejected.includes("Blocked disallowed import") &&
        titleText === "BFCM // BESPOKE SANDBOX" &&
        rowText === "Rows loaded: 2" &&
        svgCount === 1 &&
        probes.sdkQuery === "ok:2" &&
        probes.blockedAction.startsWith("blocked:") &&
        probes.parentDom.startsWith("blocked:") &&
        !probes.cookie.startsWith("FAIL_") &&
        probes.localStorage.startsWith("blocked:") &&
        probes.externalFetch.startsWith("blocked:") &&
        probes.hostApiFetch.startsWith("blocked:") &&
        secretEndpointHits === 0;

      console.log("7. OVERALL SPIKE RESULT:", ok ? "PASS" : "FAIL");
      if (!ok) process.exitCode = 1;
    } finally {
      await browser.close();
      server.close();
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

void main();
