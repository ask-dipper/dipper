// The dipper command for a person's own computer (concept/commands.md#the-cli), served to anyone:
// it is Dipper's published code and holds nothing of the client's. /cli/dipper.mjs is packages/cli's
// remote-main.ts and all it uses in one file, built on the first request so it always matches the
// release this server runs. /cli/install.sh puts it in ~/.local/bin.
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { serverAddresses, version, type Config } from "@dipper/core";
import { Router, type Response } from "express";
import type { Plugin } from "vite";
import { reportError } from "./telemetry/log.ts";

const ENTRY = fileURLToPath(new URL("../../cli/src/remote-main.ts", import.meta.url));

/** Core reads its release from a file beside the checkout, which the installed file has none of. */
function releaseInside(): Plugin {
  const module = fileURLToPath(new URL("../../core/src/version.ts", import.meta.url));
  return {
    name: "dipper-cli-version",
    enforce: "pre",
    load: (id) =>
      id === module ? `export const version = ${JSON.stringify(version)};` : undefined,
  };
}

/** What goes into the file from outside this repo. Any other package must turn out to be unused. */
const BUNDLED = /^(?:@dipper|typebox)(?:$|\/)/;

const isOutside = (id: string): boolean =>
  !id.startsWith(".") && !isAbsolute(id) && !BUNDLED.test(id);

/**
 * Bundles the client. What it doesn't use of a module it imports is left out, so nothing a stack
 * needs, such as DuckDB, is reached. A package it does use must be one it carries.
 */
export async function buildCli(): Promise<{ readonly code: string; readonly modules: string[] }> {
  const { build } = await import("vite");
  const result = await build({
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins: [releaseInside()],
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: ENTRY,
      write: false,
      minify: false,
      target: "node24",
      rolldownOptions: {
        external: isOutside,
        treeshake: { moduleSideEffects: (id) => id === ENTRY },
        output: { format: "es", codeSplitting: false, entryFileNames: "dipper.mjs" },
      },
    },
  });
  const [first] = [result].flat();
  if (first === undefined || !("output" in first) || first.output.length !== 1) {
    throw new Error("The CLI didn't bundle into one file.");
  }
  const [chunk] = first.output;
  const missing = chunk.imports.filter((id) => !id.startsWith("node:"));
  if (missing.length > 0) {
    throw new Error(`The CLI needs packages its file doesn't hold: ${missing.join(", ")}.`);
  }
  const used = Object.entries(chunk.modules).filter(([, { renderedLength }]) => renderedLength > 0);
  return { code: chunk.code, modules: used.map(([id]) => id) };
}

/** Quotes text for the shell. */
const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * The installer, which names this Dipper's own address, never one from the request. The whole
 * script is one function called at its end, so a download cut short runs nothing.
 */
export function installScript(address: string): string {
  return `#!/bin/sh
# Installs the dipper command from ${address} into ~/.local/bin.
set -eu

install_dipper() {
  from=${quoted(address)}
  dir="\${DIPPER_INSTALL_DIR:-$HOME/.local/bin}"
  if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 24 || (a === 24 && b >= 11) ? 0 : 1)' 2>/dev/null; then
    echo "dipper needs Node 24.11 or newer. Install it from https://nodejs.org, then run this again." >&2
    exit 1
  fi
  mkdir -p "$dir"
  new=$(mktemp "$dir/.dipper.XXXXXX")
  trap 'rm -f "$new"' EXIT
  curl -fsS "$from/cli/dipper.mjs" -o "$new"
  node --check --input-type=module <"$new"
  chmod 755 "$new"
  mv "$new" "$dir/dipper"
  echo "Installed $dir/dipper."
  case ":$PATH:" in
    *":$dir:"*) ;;
    *)
      line="export PATH=\\"$dir:\\$PATH\\""
      case "\${SHELL:-}" in
        */zsh) add="echo '$line' >> ~/.zshrc && source ~/.zshrc" ;;
        */bash)
          # A Mac's terminal opens login shells, which don't read .bashrc.
          if [ "$(uname)" = Darwin ]; then file=.bash_profile; else file=.bashrc; fi
          add="echo '$line' >> ~/$file && source ~/$file"
          ;;
        */fish) add="fish_add_path '$dir'" ;;
        *) add="echo '$line' >> ~/.profile && . ~/.profile" ;;
      esac
      echo "Your terminal can't find dipper yet. Run this once:"
      echo
      printf '  %s\\n' "$add"
      echo
      ;;
  esac
  echo "Sign in with: dipper login $from"
}

install_dipper
`;
}

function send(response: Response, type: string, text: string): void {
  response.setHeader("cache-control", "no-cache");
  response.type(type).send(text);
}

export function cliDownloadRoutes(config: Config): Router {
  const router = Router();
  let built: ReturnType<typeof buildCli> | undefined;
  router.get("/cli/dipper.mjs", async (_request, response) => {
    built ??= buildCli();
    try {
      send(response, "text/javascript", (await built).code);
    } catch (error) {
      built = undefined;
      reportError("cli_build_failed", error);
      response.status(500).type("text/plain").send("Dipper couldn't build its CLI. Try again.");
    }
  });
  router.get("/cli/install.sh", (_request, response) => {
    const [address] = serverAddresses(config);
    if (address === undefined) {
      response.status(404).end();
      return;
    }
    send(response, "text/x-shellscript", installScript(address));
  });
  return router;
}
