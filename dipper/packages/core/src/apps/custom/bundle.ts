// Custom app bundling port and strict-CSP sandbox HTML wrapper (concept/custom-apps.md).
import { createHash } from "node:crypto";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { needsWebServer } from "../../kept.ts";
import type { CustomBundleOutput } from "./bundler.ts";
import { readCustomPackage } from "./draft.ts";
import type { CustomBundleResult } from "./schema.ts";

/** What a frame may do. Every other source is closed, so the code has no network. */
const LIMITS = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
];

/**
 * Only the page's own script runs, named by its hash. A nonce would let the code load a script or
 * import() from any address, with the data in it. The second policy refuses every script that has
 * an address: under the first alone, a script tag whose integrity repeats the hash is still fetched.
 */
const policies = (scriptHash: string): [string, string] => [
  [...LIMITS, `script-src '${scriptHash}'`].join("; "),
  "script-src 'unsafe-inline'",
];

/**
 * The headers a frame is sent with. No policy covers prerender links, WebRTC, or looking up an
 * address, which Connection-Allowlist does in browsers that have it.
 */
export function sandboxHeaders(scriptHash: string): Readonly<Record<string, string>> {
  const [limits, inline] = policies(scriptHash);
  return {
    "content-security-policy": `sandbox allow-scripts; frame-ancestors 'self'; ${limits}, ${inline}`,
    "connection-allowlist": "()",
  };
}

/**
 * Runs before the code, in the same script, so no child page can run one without the other. No
 * policy stops WebRTC's connections. Workers can't start here, and a library that finds none does
 * its work without.
 */
const SETUP = `for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "Worker", "SharedWorker"]) delete globalThis[name];
`;

/**
 * The script as the browser reads it from the page, which is what it hashes: line endings and null
 * characters it would replace are gone, and nothing in it can end the script early or hide where
 * it ends.
 */
function inlineScript(code: string): string {
  const script = `${SETUP}${code}`
    .replace(/\r\n?/gu, "\n")
    .replaceAll("\0", "\\x00")
    .replace(/<\/(script)/giu, "<\\/$1");
  // Only a comment's start with a script tag after it can hide the end, so other code stays as it
  // is. An escaped one, as in the pattern /\<!--/, loses its backslash.
  return /<script/iu.test(script)
    ? script.replace(/(\\*)<!--/gu, (_, slashes: string) =>
        slashes.slice(slashes.length % 2).concat("\\x3C!--"),
      )
    : script;
}

export interface SandboxPage {
  /** The hash of the page's one script, for its headers. */
  readonly scriptHash: string;
  readonly html: string;
}

/** Wraps compiled code and its CSS in a page of its own that has no network. */
export function sandboxPage({ code, css }: Pick<CustomBundleOutput, "code" | "css">): SandboxPage {
  const script = inlineScript(code);
  const scriptHash = `sha256-${createHash("sha256").update(script).digest("base64")}`;
  const metas = policies(scriptHash).map(
    (policy) => `<meta http-equiv="Content-Security-Policy" content="${policy}" />`,
  );
  const safeCss =
    css === undefined || css === ""
      ? ""
      : `<style>${css.replace(/<\/(style)/gi, "<\\/$1")}</style>`;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${metas.join("\n  ")}
  <style>html,body,#root{margin:0;padding:0;min-height:100%;box-sizing:border-box;}</style>
  ${safeCss}
</head>
<body>
  <div id="root"></div>
  <script>${script}</script>
</body>
</html>`;
  return { scriptHash, html };
}

/** Validates, compiles, and wraps a custom app (published or draft) for an isolated iframe. */
export async function bundleCustomPackage(
  context: Context,
  id: string,
  draft = false,
  test?: string,
): Promise<CustomBundleResult> {
  const bundler = context.bundleCustomApp;
  if (bundler === undefined) {
    throw needsWebServer(
      context,
      "Compiling a custom app",
      "This web server has nothing to compile custom apps with.",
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
  if (test !== undefined && pkg.files[test] === undefined) {
    throw new CommandError("not_found", `No check named ${test} in this app.`);
  }
  const compiled = await bundler({
    kind: "app",
    id: pkg.id,
    entry: pkg.app.custom.entry,
    files: pkg.files,
    ...(pkg.app.custom.fonts === undefined ? {} : { fonts: pkg.app.custom.fonts }),
    ...(test === undefined ? {} : { test }),
  });
  return {
    id: pkg.id,
    draft: pkg.draft,
    runtime: pkg.app.custom.runtime,
    hash: compiled.hash,
    ...sandboxPage(compiled),
  };
}
