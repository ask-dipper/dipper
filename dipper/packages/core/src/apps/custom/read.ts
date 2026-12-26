// Capability-gated governed reads for custom apps (concept/custom-apps.md):
// grants only the intersection of platform allowlist, app.yaml capabilities, and viewer access.
import { filterLeaves, membersRead, type DatasetResult } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import type { QueryInput, QueryResult } from "../../cube/schema.ts";
import { CommandError } from "../../errors.ts";
import { afterCoverage, coverageOf } from "../../query/coverage.ts";
import { runFunction } from "../../functions/run.ts";
import type { FunctionResult, FunctionRunInput } from "../../functions/schema.ts";
import { runQuery } from "../../query/run.ts";
import { finder } from "../functions.ts";
import { runDataset } from "../run.ts";
import { findDataset } from "../run-find.ts";
import { readCustomPackage } from "./draft.ts";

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
  const { app } = await readCustomPackage(context, input.app, input.draft, []);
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
    draft: input.draft,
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
  const { app } = await readCustomPackage(context, input.app, input.draft, []);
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

/**
 * Runs one of the app's own functions, as function.run runs any other (concept/functions.md#a-run).
 * The app passes everything it works on, so what it shows can't rest on rows Dipper never saw.
 */
export async function runCustomAppFunction(
  context: Context,
  input: Pick<FunctionRunInput, "name" | "params" | "draft"> & { readonly app: string },
): Promise<{ readonly result: FunctionResult }> {
  const { app, name, params = {}, draft = false } = input;
  const { result } = await runFunction(
    context,
    { name: `apps.${app}.${name}`, params },
    {
      find: finder(context, draft),
      readsFor: async () =>
        Promise.reject(
          new CommandError(
            "invalid_input",
            `${name} reads through Dipper, which an app's own function can't. Run a dataset and pass its rows in.`,
          ),
        ),
    },
  );
  return { result };
}
