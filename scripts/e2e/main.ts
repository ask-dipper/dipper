// `pnpm e2e`: the end-to-end check (docs/end-to-end-check.md). stack/e2e.sh starts a scratch
// client's local stacks, then drives Dipper's commands: the synthetic Petstore from source to
// Cube, and the Shopify catalog entry without credentials.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { readConfig } from "@dipper/core";
import { verifyBucket } from "./bucket.ts";
import { isLocalRun } from "./config.ts";
import { dipper } from "./dipper.ts";
import { historyTrimPath } from "./history-trim.ts";
import { petstorePath } from "./petstore.ts";
import { allPassed, markdown, stepLine, summary } from "./report.ts";
import { shopifyPath } from "./shopify.ts";
import { kitFor, runPath, type PathReport, type Step } from "./steps.ts";

const PATHS: Readonly<Record<string, { readonly title: string; readonly steps: () => Step[] }>> = {
  petstore: { title: "Custom pipe (synthetic Petstore)", steps: petstorePath },
  shopify: { title: "Source library (Shopify orders, catalog only)", steps: shopifyPath },
  "history-trim": { title: "Shopify history trim (synthetic orders)", steps: historyTrimPath },
};

const USAGE = `Usage: node scripts/e2e/main.ts [--path petstore|shopify|history-trim]...
  [--admin <email>] [--developer <email>] [--report <file.md>] [--timeout-minutes <minutes>]
Run it through \`pnpm e2e\`, which starts the scratch client's stacks first.`;

interface Options {
  readonly paths: readonly string[];
  readonly admin: string;
  readonly developer: string;
  readonly report: string | undefined;
  readonly timeoutMinutes: number;
}

/** The options, or what is wrong with the arguments. */
export function optionsOf(args: readonly string[]): Options | string {
  const { values } = parseArgs({
    args: [...args],
    options: {
      path: { type: "string", multiple: true },
      admin: { type: "string", default: "admin@e2e.test" },
      developer: { type: "string", default: "dev@e2e.test" },
      report: { type: "string" },
      "timeout-minutes": { type: "string", default: "30" },
    },
  });
  const paths = values.path ?? Object.keys(PATHS);
  const unknown = paths.find((each) => !Object.hasOwn(PATHS, each));
  if (unknown !== undefined) {
    return `There is no path named ${unknown}: pick from ${Object.keys(PATHS).join(", ")}.`;
  }
  const timeoutMinutes = Number(values["timeout-minutes"]);
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
    return "--timeout-minutes takes a number of minutes above zero.";
  }
  const { admin, developer, report } = values;
  return { paths, admin, developer, report, timeoutMinutes };
}

async function run(options: Options): Promise<PathReport[]> {
  const kit = kitFor(dipper, {
    people: { admin: options.admin, developer: options.developer },
    marts: "lake.development_marts",
    patience: { timeoutMs: options.timeoutMinutes * 60_000, everyMs: 5000 },
  });
  const reports: PathReport[] = [];
  // One path at a time: Pipelines runs one job at a time, and both paths commit to one repo.
  for (const name of options.paths) {
    const path = PATHS[name];
    if (path === undefined) {
      continue;
    }
    console.log(`\n${path.title}`);
    const tell = (step: Parameters<typeof stepLine>[0]) => {
      console.log(stepLine(step));
    };
    reports.push(await runPath(path.title, path.steps(), { kit, tell }));
  }
  return reports;
}

async function main(args: readonly string[]): Promise<number> {
  if (args.length === 1 && args[0] === "--bucket") {
    if (!isLocalRun(readConfig(), "bucket")) {
      throw new Error("Start the disposable stack with pnpm e2e --bucket.");
    }
    await verifyBucket();
    return 0;
  }
  const options = optionsOf(args);
  if (typeof options === "string") {
    console.error(`${options}\n\n${USAGE}`);
    return 2;
  }
  if (!isLocalRun(readConfig())) {
    console.error("Run pnpm e2e to start the disposable DuckLake stack. No client commands ran.");
    return 2;
  }
  const reports = await run(options);
  console.log(`\n${summary(reports)}`);
  if (options.report !== undefined) {
    await mkdir(dirname(options.report), { recursive: true });
    await writeFile(options.report, markdown(reports, new Date()));
    console.log(`Report: ${options.report}`);
  }
  return allPassed(reports) ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
