// Checks for the exact package being reviewed or published (concept/custom-apps.md).
import type { App, CustomSavedChecks } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { appCubeProblems } from "../validate.ts";
import { savedChecks, withSavedProblems } from "./saved-checks.ts";
import type { CustomCheckResult } from "./schema.ts";

interface Package {
  /** Absent when the manifest itself failed validation. */
  readonly app?: App;
  readonly files: Readonly<Record<string, string>>;
  readonly problems: readonly string[];
}

type Compilation = Pick<CustomCheckResult, "compiled" | "notCompiled">;
interface PackageChecks extends Compilation {
  readonly problems: string[];
  readonly saved: CustomSavedChecks | undefined;
}

/** Compiles the app where this process can, as rendering it does, or says why it didn't. */
async function compile(
  context: Context,
  { app, files }: Package,
  problems: readonly string[],
): Promise<Compilation & { readonly errors: string[] }> {
  const { bundleCustomApp } = context;
  if (problems.length > 0 || app?.custom === undefined) {
    const notCompiled = "Fix the problems first. Dipper compiles the code once they are gone.";
    return { compiled: false, notCompiled, errors: [] };
  }
  if (bundleCustomApp === undefined) {
    const notCompiled =
      "Dipper's web server compiles custom apps, and this check ran without it, so an error in the code can remain. Check again with the web server running.";
    return { compiled: false, notCompiled, errors: [] };
  }
  try {
    await bundleCustomApp({
      kind: "app",
      id: app.id,
      entry: app.custom.entry,
      files,
      ...(app.custom.fonts === undefined ? {} : { fonts: app.custom.fonts }),
    });
    return { compiled: true, errors: [] };
  } catch (error) {
    if (!(error instanceof CommandError)) {
      throw error;
    }
    return { compiled: false, errors: [error.message] };
  }
}

/** A publish must use the same checks as app.custom.check without reopening a newer draft. */
export async function packageChecks(
  context: Context,
  pkg: Package,
  draft: boolean,
): Promise<PackageChecks> {
  const cube = pkg.app === undefined ? [] : await appCubeProblems(context, pkg.app);
  const found = [...pkg.problems, ...cube];
  const { errors, ...compiled } = await compile(context, pkg, found);
  const saved =
    draft && pkg.app !== undefined ? await savedChecks(context, pkg.app, pkg.files) : undefined;
  return { ...compiled, saved, problems: withSavedProblems([...found, ...errors], saved) };
}
