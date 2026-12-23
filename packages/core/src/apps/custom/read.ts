// Capability-gated governed reads for custom apps (concept/custom-apps.md):
// grants only the intersection of platform allowlist, app.yaml capabilities, and viewer access.
import { filterLeaves, membersRead, type App, type DatasetResult } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import type { QueryInput, QueryResult } from "../../cube/schema.ts";
import { CommandError } from "../../errors.ts";
import { afterCoverage, coverageOf } from "../../query/coverage.ts";
import { runQuery } from "../../query/run.ts";
import { runDataset } from "../run.ts";
import { findDataset } from "../run-find.ts";
import { readCustomPackage } from "./draft.ts";

async function loadCustomApp(context: Context, id: string, draft = false): Promise<App> {
  const pkg = await readCustomPackage(context, id, draft, []);
  if (pkg.app.custom === undefined) {
    throw new CommandError("invalid_input", `${pkg.app.title} is not a custom app.`);
  }
  return pkg.app;
}

/** Runs a dataset declared in app.custom.capabilities.datasets with the viewer's permissions. */
export async function runCustomAppDataset(
  context: Context,
  input: {
    readonly app: string;
    readonly dataset: string;
    readonly inputs?: Readonly<Record<string, unknown>> | undefined;
    readonly draft?: boolean | undefined;
  },
): Promise<{ readonly result: DatasetResult; readonly asOf: string | null }> {
  const app = await loadCustomApp(context, input.app, input.draft === true);
  const allowed = app.custom?.capabilities.datasets ?? [];
  if (!allowed.includes(input.dataset)) {
    throw new CommandError(
      "forbidden",
      `Dataset ${input.dataset} isn't declared in ${app.title}'s capabilities.`,
    );
  }
  findDataset(app, input.dataset);
  const asOf = await coverageOf(context, membersRead(app.datasets ?? {}, input.dataset));
  const read = afterCoverage(context, asOf);
  const result = await runDataset(read.context, {
    app,
    dataset: input.dataset,
    inputs: input.inputs ?? {},
  });
  return { result, asOf: read.asOf };
}

function baseMember(member: string): string {
  const [cube, field] = member.split(".");
  return cube !== undefined && field !== undefined ? `${cube}.${field}` : member;
}

function queryMembers(query: QueryInput): string[] {
  const members = [
    ...(query.measures ?? []),
    ...(query.dimensions ?? []),
    ...(query.segments ?? []),
    ...(query.timeDimensions ?? []).map(({ dimension }) => dimension),
    ...filterLeaves(query.filters).map(({ member }) => member),
    ...(query.order ?? []).map(([member]) => baseMember(member)),
  ];
  return [...new Set(members)];
}

/** Runs an ad-hoc Cube query restricted to app.custom.capabilities.queries and viewer access. */
export async function runCustomAppQuery(
  context: Context,
  input: {
    readonly app: string;
    readonly query: QueryInput;
    readonly draft?: boolean | undefined;
  },
): Promise<{ readonly result: QueryResult; readonly asOf?: string | null }> {
  const app = await loadCustomApp(context, input.app, input.draft === true);
  const allowed = new Set(app.custom?.capabilities.queries ?? []);
  const denied = queryMembers(input.query).filter((member) => !allowed.has(member));
  if (denied.length > 0) {
    throw new CommandError(
      "forbidden",
      `Query member(s) ${denied.join(", ")} aren't declared in ${app.title}'s capabilities.queries.`,
    );
  }
  return runQuery(input.query, context);
}
