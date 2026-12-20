// Key the optional Node-API library by its sources. Switching branches or upgrading
// without rebuilding can never pick up a reader built for different rules.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

export const crate = resolve(import.meta.dirname, "../../native");
export const target = resolve(import.meta.dirname, "../../../../node_modules/.cache/dipper-cube");

export function nativeFile(): string {
  const hash = createHash("sha256");
  const sources = readdirSync(join(crate, "src"))
    .filter((name) => name.endsWith(".rs"))
    .sort();
  for (const file of [
    "Cargo.toml",
    "Cargo.lock",
    "build.rs",
    ...sources.map((name) => join("src", name)),
  ]) {
    hash.update(readFileSync(join(crate, file)));
  }
  return join(target, `${process.platform}-${process.arch}-${hash.digest("hex")}.node`);
}

/** A cached binary may belong to a different system library, even on the same architecture. */
function loadBinding(file: string): unknown {
  try {
    return createRequire(import.meta.url)(file);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_DLOPEN_FAILED") {
      return undefined;
    }
    throw error;
  }
}

/** Each caller checks the operations it needs before using the optional library. */
export function nativeBinding(): unknown {
  if (!existsSync(target)) {
    return undefined;
  }
  const file = nativeFile();
  return existsSync(file) ? loadBinding(file) : undefined;
}
