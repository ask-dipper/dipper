// Type-checks a custom component's code against the packages Dipper supplies, for the notes
// app.check gives its author (concept/custom-components.md#editing-and-publishing).
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  APP_PACKAGES,
  CommandError,
  importsOf,
  packageOf,
  toolEnv,
  type CodeChecker,
} from "@dipper/core";
import { writeCode } from "./custom-files.ts";
import { besideOf, sdkFile, SUPPLIED } from "./custom-packages.ts";

const require = createRequire(import.meta.url);
const TSC = join(dirname(require.resolve("tsgo/package.json")), "bin/tsc");
const TIME_LIMIT_MS = 30_000;
/** The most errors an author reads at once. */
const MOST_ERRORS = 12;

const DIPPER = ["@dipper/component-sdk", "@dipper/kit"];

const config = {
  compilerOptions: {
    target: "es2024",
    lib: ["es2024", "dom", "dom.iterable"],
    module: "esnext",
    moduleResolution: "bundler",
    jsx: "react-jsx",
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowJs: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    types: [],
    paths: Object.fromEntries(DIPPER.map((name) => [name, [sdkFile(name)]])),
  },
  include: ["."],
};

/** Types for d3-scale and the like, which are installed beside the package they come with. */
async function linkMembers(folder: string, imports: readonly string[]): Promise<void> {
  const wanted = new Set(imports.map(packageOf));
  const members = APP_PACKAGES.flatMap(({ name, members: own = [] }) =>
    own.filter((member) => wanted.has(member)).map((member) => ({ name, member })),
  );
  for (const { name, member } of members) {
    const link = join(folder, "node_modules", member);
    await mkdir(dirname(link), { recursive: true });
    await symlink(join(besideOf(name), member), link);
    if (name === "d3") {
      const types = join(folder, "node_modules/@types", member);
      await mkdir(dirname(types), { recursive: true });
      await symlink(join(besideOf("@types/d3"), "@types", member), types);
    }
  }
}

/** The most lines of reasons kept for one error. The last ones name the actual mistake. */
const MOST_REASONS = 3;

/** Each error with its file, line, and column, and the indented lines under it that say why. */
function errorsOf(output: string): string[] {
  const errors: { readonly error: string; readonly why: string[] }[] = [];
  for (const line of output.split("\n")) {
    if (/^[\w./-]+\(\d+,\d+\): error /u.test(line)) {
      errors.push({ error: line, why: [] });
    } else if (/^\s+\S/u.test(line)) {
      errors.at(-1)?.why.push(line.trim());
    }
  }
  return errors.map(({ error, why }) => [error, ...why.slice(-MOST_REASONS)].join(" "));
}

/** The type errors the compiler finds, without the folder it ran in. */
async function errorsIn(folder: string): Promise<string[]> {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      process.execPath,
      [TSC, "-p", folder, "--pretty", "false"],
      { cwd: folder, timeout: TIME_LIMIT_MS, maxBuffer: 4_000_000, env: toolEnv("chromium") },
      (error, stdout) => {
        // It exits with 1 or 2 when it finds errors, which it has written out.
        if (error !== null && stdout === "") {
          reject(new Error("The type checker didn't run.", { cause: error }));
        } else {
          resolve(stdout);
        }
      },
    );
  });
  return errorsOf(output);
}

/** The type errors in the code, each with its file, line, and column. */
export const checkCustomTypes: CodeChecker = async (files) => {
  const root = await mkdtemp(join(tmpdir(), "dipper-custom-types-"));
  const folder = join(root, "code");
  try {
    await mkdir(folder);
    await writeCode(folder, files);
    await symlink(SUPPLIED, join(root, "node_modules"));
    await linkMembers(folder, Object.values(files).flatMap(importsOf));
    await writeFile(join(folder, "tsconfig.json"), JSON.stringify(config));
    await writeFile(join(folder, "css.d.ts"), 'declare module "*.css";\n');
    const errors = await errorsIn(folder);
    const rest = errors.length - MOST_ERRORS;
    return rest > 0 ? [...errors.slice(0, MOST_ERRORS), `And ${String(rest)} more.`] : errors;
  } catch (error) {
    // A file it can't write is one more note, and compiling refuses it too.
    if (error instanceof CommandError) {
      return [error.message];
    }
    throw error;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};
