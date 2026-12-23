// Custom app bundling port and strict-CSP sandbox HTML wrapper (concept/custom-apps.md).
import { createHash } from "node:crypto";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import type { CustomBundleOutput } from "./bundler.ts";
import { readCustomPackage } from "./draft.ts";
import type { CustomBundleResult } from "./schema.ts";

/**
 * Strict HTTP Content-Security-Policy header for /api/custom-apps/:id/frame. It allows only the
 * one script Dipper wrote, by its hash. A nonce won't do: the app's code can read it, and import()
 * carries it along, so either would load a script from any address and take data out in its URL.
 */
export const sandboxFrameCsp = (scriptHash: string): string =>
  [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src '${scriptHash}'`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join("; ");

/** Meta CSP subset allowed inside <meta http-equiv="Content-Security-Policy">. */
const metaCsp = (scriptHash: string): string =>
  [
    "default-src 'none'",
    `script-src '${scriptHash}'`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");

/**
 * Wraps compiled JS + optional CSS in a self-contained HTML document with a strict no-network CSP.
 * `scriptHash` is what the frame's CSP header allows.
 */
export function sandboxDocument({ code, css }: Pick<CustomBundleOutput, "code" | "css">): {
  html: string;
  scriptHash: string;
} {
  const script = NO_PEERS + inlineScript(code);
  const scriptHash = `sha256-${createHash("sha256").update(script).digest("base64")}`;
  const safeCss =
    css === undefined || css === ""
      ? ""
      : `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="${metaCsp(scriptHash)}" />
  <style>html,body,#root{margin:0;padding:0;min-height:100%;box-sizing:border-box;}</style>
  ${safeCss}
</head>
<body>
  <div id="root"></div>
  <script>${script}</script>
</body>
</html>`;
  return { html, scriptHash };
}

/**
 * No policy a browser follows stops a peer connection, which sends data without a request, so the
 * frame loses the means to make one before the app's code runs. Frames the code adds are of
 * another origin, so it can't take theirs.
 */
const NO_PEERS =
  "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete globalThis[name];\n";

/**
 * The code as the browser will read it back from the page, since the CSP hashes that text: line
 * endings and null characters it would replace are gone, and nothing in it can end the script
 * early or hide where it ends.
 */
const inlineScript = (code: string): string =>
  code
    .replace(/\r\n?/gu, "\n")
    .replaceAll("\0", "\\x00")
    .replace(/<\/script/giu, "<\\/script")
    .replaceAll("<!--", "\\x3C!--");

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
  return {
    id: pkg.id,
    draft: pkg.draft,
    runtime: pkg.app.custom.runtime,
    hash: compiled.hash,
    ...sandboxDocument(compiled),
  };
}
