// Serves the browser app: Vite in middleware mode while developing, or the built files.
import { createHash } from "node:crypto";
import { addAbortListener } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type RequestHandler } from "express";
import { reportError } from "./telemetry/log.ts";

/** The browser app's package, a sibling of this one in every checkout. */
const UI_DIR = fileURLToPath(new URL("../../ui/", import.meta.url));
const DIST_DIR = fileURLToPath(new URL("../../ui/dist", import.meta.url));
const DOCS_DIR = fileURLToPath(new URL("../../ui/docs/dist", import.meta.url));

/** A developer's server, and what says it is about to stop. */
interface DevServer {
  readonly server: Server;
  readonly shutdown?: AbortSignal | undefined;
}

/**
 * With a developer's server, Vite serves the app and sends its reloads through that server, so
 * two of them on one machine don't compete for Vite's own reload port.
 */
export async function mountClient(app: Express, dev?: DevServer): Promise<void> {
  mountDocs(app, DOCS_DIR);
  if (dev !== undefined) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      root: UI_DIR,
      appType: "spa",
      server: { middlewareMode: true, hmr: { server: dev.server } },
    });
    app.use(vite.middlewares);
    const stop = () => {
      void vite.close().catch((error: unknown) => {
        reportError("vite_close_failed", error);
      });
    };
    dev.server.once("close", stop);
    // An open page holds Vite's reload socket, and the server closes only once that has ended.
    if (dev.shutdown !== undefined) {
      addAbortListener(dev.shutdown, stop);
    }
    return;
  }
  mountBuild(app, DIST_DIR);
}

/**
 * Only the built entry page has the short, inline theme initializer. Hash its exact contents
 * once per build, with the line endings a browser sees. Client state never contributes markup.
 * Vite development and the standalone document served to MCP hosts have separate runtimes.
 */
function pagePolicy(index: string): string {
  const html = existsSync(index) ? readFileSync(index, "utf8").replace(/\r\n?/gu, "\n") : "";
  const scripts = ["script-src 'self'"];
  for (const match of html.matchAll(/<script>(.*?)<\/script>/gsu)) {
    scripts.push(
      `'sha256-${createHash("sha256")
        .update(match[1] ?? "")
        .digest("base64")}'`,
    );
  }
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "frame-src 'self'",
    "form-action 'self'",
    scripts.join(" "),
    "connect-src 'self'",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    // Tables may load HTTPS product images. Chat embeds images and the tab icon uses a data URL.
    "img-src 'self' https: data: blob:",
  ].join("; ");
}

/**
 * The docs site built with this version, at /docs, so its articles describe the Dipper this
 * client runs. The pages hold no client data, so reading them needs no sign-in. An address
 * the site doesn't have is not found, instead of opening the app.
 */
function mountDocs(app: Express, dist: string): void {
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "script-src 'self'",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
  ].join("; ");
  app.use("/docs", (_request, response, next) => {
    response.setHeader("content-security-policy", policy);
    next();
  });
  app.use("/docs", express.static(dist));
  app.use("/docs", (_request, response) => {
    response.status(404).type("text").send("Dipper has no docs page at this address.");
  });
}

/** A file from Vite's output, or its precompressed copy under .br/ or .gzip/. */
function builtFiles(
  root: string,
  { encoding, policy }: { encoding?: "br" | "gzip"; policy?: string } = {},
): RequestHandler {
  // Vite puts a content hash in these filenames. The HTML must still pick up the next build.
  const assets = resolve(root, "assets");
  return express.static(root, {
    setHeaders(response, file) {
      if (policy !== undefined && file === resolve(root, "index.html")) {
        response.setHeader("content-security-policy", policy);
      }
      if (encoding !== undefined) {
        response.setHeader("content-encoding", encoding);
      }
      if (
        dirname(file) === assets &&
        /-[\w-]{8}\.(?:js|css|woff2)$/u.test(basename(file)) &&
        !response.hasHeader("set-cookie") &&
        !response.hasHeader("cache-control")
      ) {
        response.setHeader("cache-control", "private, max-age=31536000, immutable");
      }
    },
  });
}

/** The released web build, including pages reached by following a link directly. */
function mountBuild(app: Express, dist: string): void {
  const encoded = {
    br: builtFiles(resolve(dist, ".br"), { encoding: "br" }),
    gzip: builtFiles(resolve(dist, ".gzip"), { encoding: "gzip" }),
  };
  app.get(/^\/assets\/[\w.-]+\.(?:js|css)$/u, (request, response, next) => {
    response.vary("Accept-Encoding");
    const coding = request.acceptsEncodings("br", "gzip", "identity");
    if (request.headers.range === undefined && (coding === "br" || coding === "gzip")) {
      encoded[coding](request, response, next);
    } else {
      next();
    }
  });
  // Older builds, small scripts and range requests use the original file.
  const policy = pagePolicy(resolve(dist, "index.html"));
  app.use(builtFiles(dist, { policy }));
  // Every page is the same single-page app, which reads the path itself.
  app.get("/{*path}", (_request, response) => {
    response.setHeader("content-security-policy", policy);
    response.sendFile("index.html", { root: dist });
  });
}
