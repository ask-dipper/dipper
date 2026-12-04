// `pnpm check:types`: the type check of the repo's own files and of each package, with TypeScript 7,
// the native compiler, which the devDependency `tsgo` installs. It checks types as TypeScript 6 does,
// several times faster. The clones check and other tools still read TypeScript 6's API, which 7 doesn't
// have, so the `typescript` devDependency stays. Projects run in parallel, one thread each, so they
// finish quickly without oversubscribing the machine when other checks run beside them.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "./files.ts";

/** The folders whose tsconfig.json is checked: the repo's root, then each package that has one. */
export function typeProjects(
  packages: readonly string[],
  hasConfig: (folder: string) => boolean,
): string[] {
  return [".", ...packages.map((name) => `packages/${name}`).filter(hasConfig)];
}

async function checkProject(tsc: string, project: string): Promise<number> {
  return new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, [tsc, "-p", project, "--singleThreaded"], {
      cwd: ROOT,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolveExit(code ?? 1);
    });
  });
}

if (import.meta.main) {
  const tsc = fileURLToPath(new URL("bin/tsc", import.meta.resolve("tsgo/package.json")));
  const packages = readdirSync(resolve(ROOT, "packages")).toSorted();
  const hasConfig = (folder: string) => existsSync(resolve(ROOT, folder, "tsconfig.json"));
  const codes = await Promise.all(
    typeProjects(packages, hasConfig).map(async (project) => checkProject(tsc, project)),
  );
  if (codes.some((code) => code !== 0)) {
    process.exitCode = 1;
  }
}
