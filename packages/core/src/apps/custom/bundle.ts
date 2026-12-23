// Custom app bundling port and strict-CSP sandbox HTML wrapper (concept/custom-apps.md).
import { randomBytes } from "node:crypto";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import type { CustomBundleOutput } from "./bundler.ts";
import { readCustomPackage } from "./draft.ts";
import type { CustomBundleResult } from "./schema.ts";

/** The CSP inside the page's <meta http-equiv="Content-Security-Policy">. */
const metaCsp = (nonce: string): string =>
  [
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

/**
 * Strict HTTP Content-Security-Policy header for /api/custom-apps/:id/frame. Browsers ignore
 * `sandbox` and `frame-ancestors` in a <meta> tag, so only the header sets them.
 */
export const sandboxFrameCsp = (nonce: string): string =>
  ["sandbox allow-scripts", metaCsp(nonce), "frame-ancestors 'self'"].join("; ");

/** Wraps compiled JS + optional CSS in a self-contained HTML document with a strict no-network CSP. */
function renderSandboxHtml(
  { code, css }: Pick<CustomBundleOutput, "code" | "css">,
  nonce: string,
): string {
  const csp = metaCsp(nonce);
  const safeJs = code.replace(/<\/script>/gi, "<\\/script>");
  const safeCss =
    css === undefined || css === ""
      ? ""
      : `<style>${css.replace(/<\/style>/gi, "<\\/style>")}</style>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <style>html,body,#root{margin:0;padding:0;min-height:100%;box-sizing:border-box;}</style>
  ${safeCss}
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}">${safeJs}</script>
</body>
</html>`;
}

/** Validates, compiles, and wraps a custom app (published or draft) for an isolated iframe. */
export async function bundleCustomPackage(
  context: Context,
  id: string,
  draft = false,
): Promise<CustomBundleResult> {
  const bundler = context.bundleCustomApp;
  if (bundler === undefined) {
    throw new CommandError(
      "not_set_up",
      "Custom app bundling isn't configured on this surface. Open the app in Dipper's web server.",
    );
  }
  const pkg = await readCustomPackage(context, id, draft);
  if (pkg.app.custom === undefined) {
    throw new CommandError("invalid_input", `${pkg.app.title} is not a custom app.`);
  }
  if (pkg.problems.length > 0) {
    throw new CommandError(
      "invalid_input",
      `Can't render ${pkg.app.title} until its checks pass: ${pkg.problems.join(" ")}`,
    );
  }
  const compiled = await bundler({
    id: pkg.id,
    entry: pkg.app.custom.entry,
    files: pkg.files,
  });
  const nonce = randomBytes(16).toString("base64");
  return {
    id: pkg.id,
    draft: pkg.draft,
    runtime: pkg.app.custom.runtime,
    hash: compiled.hash,
    nonce,
    html: renderSandboxHtml(compiled, nonce),
  };
}
