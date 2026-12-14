import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import express from "express";
import { expect, it } from "bun:test";
import { call, portOf } from "../test/http-harness.ts";
import { mountBuild, mountDocs } from "./client.ts";

it("negotiates the built scripts and styles, including HEAD, identity and byte ranges", async () => {
  await using dist = await mkdtempDisposable(join(tmpdir(), "dipper-client-"));
  const js = "assets/app-8z_b-4Xg.js";
  const css = "assets/index-Dm09NvgV.css";
  const content = "/* Dipper */\n".repeat(200);
  const br = brotliCompressSync(content);
  const gzip = gzipSync(content);
  for (const [folder, body] of [
    ["", content],
    [".br", br],
    [".gzip", gzip],
  ] as const) {
    await mkdir(join(dist.path, folder, "assets"), { recursive: true });
    for (const file of [js, css]) {
      await writeFile(join(dist.path, folder, file), body);
    }
  }
  const app = express();
  mountBuild(app, dist.path);
  await using server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = portOf(server);
  for (const [path, accepts, coding, mime, bytes] of [
    [js, "br, gzip", "br", "javascript", br.length],
    [css, "br;q=0.2, gzip", "gzip", "text/css", gzip.length],
    [js, "br;q=0, gzip;q=0", undefined, "javascript", content.length],
  ] as const) {
    const headers = { "accept-encoding": accepts };
    const reply = await call(port, `/${path}?v=1`, { headers });
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toContain(mime);
    expect(reply.headers["content-encoding"]).toBe(coding);
    expect(reply.headers["content-length"]).toBe(String(bytes));
    expect(reply.headers["vary"]).toContain("Accept-Encoding");
    expect(reply.headers["cache-control"]).toContain("immutable");
    const head = await call(port, `/${path}`, { method: "HEAD", headers });
    expect(head.headers["content-encoding"]).toBe(coding);
    expect(head.headers["content-length"]).toBe(String(bytes));
  }
  const ranged = await call(port, `/${js}`, {
    headers: { "accept-encoding": "br", range: "bytes=0-4" },
  });
  expect(ranged.status).toBe(206);
  expect(ranged.headers["content-encoding"]).toBeUndefined();
  expect(ranged.body).toBe(content.slice(0, 5));
});

it("reuses fingerprinted build files but revalidates pages, plain files and replies with cookies", async () => {
  await using dist = await mkdtempDisposable(join(tmpdir(), "dipper-client-"));
  await mkdir(join(dist.path, "assets"));
  const built = [
    "assets/app-8z_b-4Xg.js",
    "assets/index-Dm09NvgV.css",
    "assets/font-f0Dc81as.woff2",
  ];
  const plain = ["index.html", "view.html", "assets/plain.js", "other-8z_b-4Xg.js"];
  for (const path of [...built, ...plain]) {
    await writeFile(join(dist.path, path), path);
  }
  const app = express();
  app.use((request, response, next) => {
    if (request.query["as"] !== undefined) {
      response.cookie("picker", "sam");
    }
    next();
  });
  mountBuild(app, dist.path);
  await using server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const get = async (path: string) => call(portOf(server), `/${path}`);
  for (const file of built) {
    const reply = await get(file);
    expect(reply.body).toBe(file);
    expect(reply.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
    const fallback = await call(portOf(server), `/${file}`, {
      headers: { "accept-encoding": "br, gzip" },
    });
    expect(fallback.headers["content-encoding"]).toBeUndefined();
    expect(fallback.body).toBe(file);
  }
  for (const page of [...plain, "apps/sales", "assets/app-8z_b-4Xg.js?as=sam"]) {
    const reply = await get(page);
    expect(reply.status).toBe(200);
    expect(reply.headers["cache-control"]).toContain("max-age=0");
  }
});

it("allows only the shipped scripts and same-origin connections on every route into the app", async () => {
  await using dist = await mkdtempDisposable(join(tmpdir(), "dipper-client-"));
  const script = "\n  initTheme();\n";
  const hash = createHash("sha256").update(script).digest("base64");
  await writeFile(
    join(dist.path, "index.html"),
    `<script>${script.replaceAll("\n", "\r\n")}</script><script type="module" src="/app.js"></script>`,
  );
  const app = express();
  mountBuild(app, dist.path);
  await using server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  for (const path of ["/", "/index.html", "/sign-in", "/apps/weekly-sales?filter=example"]) {
    const reply = await call(portOf(server), path);
    expect(reply.status).toBe(200);
    const header = reply.headers["content-security-policy"];
    const policy = typeof header === "string" ? header.split("; ") : [];
    expect(policy).toContain(`script-src 'self' 'sha256-${hash}'`);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("font-src 'self' data:");
    expect(policy).toContain("img-src 'self' https: data: blob:");
  }
});

it("serves the docs site at /docs without scripts from elsewhere, and never the app in its place", async () => {
  await using dist = await mkdtempDisposable(join(tmpdir(), "dipper-client-"));
  await using docs = await mkdtempDisposable(join(tmpdir(), "dipper-docs-"));
  await writeFile(join(dist.path, "index.html"), "the app");
  await writeFile(join(docs.path, "index.html"), "welcome");
  await writeFile(join(docs.path, "access.html"), "access");
  const app = express();
  mountDocs(app, docs.path);
  mountBuild(app, dist.path);
  await using server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const pages = { "/docs/": "welcome", "/docs/access.html": "access" };
  for (const [path, body] of Object.entries(pages)) {
    const reply = await call(portOf(server), path);
    expect(reply.status).toBe(200);
    expect(reply.body).toBe(body);
    expect(reply.headers["content-security-policy"]).toContain("script-src 'self';");
  }
  expect((await call(portOf(server), "/docs")).status).toBe(301);
  expect((await call(portOf(server), "/docs/missing.html")).status).toBe(404);
  expect((await call(portOf(server), "/apps")).body).toBe("the app");
});
