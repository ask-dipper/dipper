// Serves the browser app: Vite in middleware mode while developing, or the built files.
import type { Server } from "node:http";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express, type RequestHandler } from "express";
import { reportError } from "./telemetry/log.ts";

/** The browser app's package, a sibling of this one in every checkout. */
const UI_DIR = fileURLToPath(new URL("../../ui/", import.meta.url));
const DIST_DIR = fileURLToPath(new URL("../../ui/dist", import.meta.url));

/**
 * With a developer's server, Vite serves the app and sends its reloads through that server, so
 * two of them on one machine don't compete for Vite's own reload port.
 */
export async function mountClient(app: Express, devServer?: Server): Promise<void> {
  if (devServer !== undefined) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      root: UI_DIR,
      appType: "spa",
      server: { middlewareMode: true, hmr: { server: devServer } },
    });
    app.use(vite.middlewares);
    devServer.once("close", () => {
      void vite.close().catch((error: unknown) => {
        reportError("vite_close_failed", error);
      });
    });
    return;
  }
  mountBuild(app, DIST_DIR);
}

/** A file from Vite's output, or its precompressed copy under .br/ or .gzip/. */
function builtFiles(root: string, encoding?: "br" | "gzip"): RequestHandler {
  // Vite puts a content hash in these filenames. The HTML must still pick up the next build.
  const assets = resolve(root, "assets");
  return express.static(root, {
    setHeaders(response, file) {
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
export function mountBuild(app: Express, dist: string): void {
  const encoded = {
    br: builtFiles(resolve(dist, ".br"), "br"),
    gzip: builtFiles(resolve(dist, ".gzip"), "gzip"),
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
  app.use(builtFiles(dist));
  // Every page is the same single-page app, which reads the path itself.
  app.get("/{*path}", (_request, response) => {
    response.sendFile("index.html", { root: dist });
  });
}
