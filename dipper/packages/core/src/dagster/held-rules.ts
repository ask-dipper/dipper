// Reads which refresh rules the running stack holds models to, from the metadata Dipper Connectors
// puts on dbt_build when it reads client.yaml. client.yaml says only what someone asked for.
import Type from "typebox";
import { CommandError } from "../errors.ts";
import { isRecord, parsedJson } from "../json.ts";
import { DBT_BUILD_JOB } from "../toolkit/connector-jobs.ts";
import type { Ask } from "./ask.ts";
import { HELD_RULES } from "./model-results.ts";
import { ENTRY, Entry } from "./run-events.ts";

const HELD = `query HeldRules {
  repositoriesOrError {
    __typename
    ... on RepositoryConnection {
      nodes { pipelines { name metadataEntries { ...Entry } } }
    }
  }
}
${ENTRY}`;

const Held = Type.Object({
  repositoriesOrError: Type.Object({
    __typename: Type.String(),
    nodes: Type.Optional(
      Type.Array(
        Type.Object({
          pipelines: Type.Array(
            Type.Object({ name: Type.String(), metadataEntries: Type.Array(Entry) }),
          ),
        }),
      ),
    ),
  }),
});

/** The rules by model, or undefined when dbt_build isn't there or says nothing of them. */
export async function heldRules(
  ask: Ask,
  signal: AbortSignal | undefined,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  const { repositoriesOrError: listed } = await ask({ query: HELD, signal }, Held);
  if (listed.nodes === undefined) {
    throw new CommandError("upstream", `Dagster couldn't list its jobs (${listed.__typename}).`);
  }
  const text = listed.nodes
    .flatMap(({ pipelines }) => pipelines)
    .find(({ name }) => name === DBT_BUILD_JOB)
    ?.metadataEntries.find(({ label }) => label === HELD_RULES)?.jsonString;
  const rules = text === undefined ? undefined : parsedJson(text);
  return isRecord(rules) ? rules : undefined;
}
