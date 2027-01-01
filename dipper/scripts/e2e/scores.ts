// A function's result as a table (concept/functions.md#writing-a-result), from Cube and back: score
// each pet in Python, write the scores to the warehouse, model them in dbt, read them through Cube,
// then write new scores and see the number change with no more than that.
import { catalog } from "./config.ts";
import { entryWith, listAt, numberAt, textAt } from "./read.ts";
import { cubeSteps, finished, modelSteps } from "./shared.ts";
import { need, StepFailed, type Kit, type Step } from "./steps.ts";

const FUNCTION = "workspace.pet_scores";
const TABLE = "pet_scores";
const LOAD = "function_results_load";
const STAGED = "stg_functions__pet_scores";
const MODEL = "fct_e2e_pet_scores";
const METRIC = "e2e_pet_scores.total_score";
/** The petstore path's two pets. */
const PETS = 2;

const SOURCE = `"""Scores each pet."""
import pandas as pd

def run(data: pd.DataFrame, who: str, weight: float):
    return pd.DataFrame({"pet": data[who], "score": weight, "scored_at": pd.Timestamp("2026-01-02")})
`;

/** Writes the scores as a person or a routine does, and waits for the load. */
async function writeScores(kit: Kit, weight: number): Promise<string> {
  const query = { measures: ["e2e_pets.count"], dimensions: ["e2e_pets.pet_name"] };
  const input = {
    name: FUNCTION,
    tables: { data: { query } },
    params: { who: "e2e_pets.pet_name", weight },
    table: TABLE,
  };
  const wrote = await kit.ok({ command: "function.write", input });
  const rows = numberAt(wrote, "rows");
  if (rows !== PETS) {
    throw new StepFailed(`function.write wrote ${String(rows)} rows, expected ${String(PETS)}.`);
  }
  const id = need(textAt(wrote, "run", "id"), `a run of ${LOAD}`);
  await finished(kit, LOAD, id);
  return `Run ${id} of ${LOAD} replaced ${textAt(wrote, "table") ?? "?"} with ${String(rows)} rows.`;
}

const PET_SCORE_COLUMNS = [
  {
    name: "pet",
    description: "The pet's name.",
    type: "varchar",
    pii: false,
    unique: true,
    notNull: true,
    identity: { kind: "analytical", meaning: "The pet, by the name the Petstore gives it." },
  },
  { name: "score", description: "The pet's score.", type: "double", pii: false },
];

/** The models and the cube over the scores, as for any raw table. */
function shapeSteps(): Step[] {
  return [
    ...modelSteps({
      model: STAGED,
      folder: "staging/functions",
      description: "One row is one pet's score.",
      sql: `select pet, score from {{ source('functions', '${TABLE}') }}`,
      key: ["pet"],
      columns: PET_SCORE_COLUMNS,
    }),
    ...modelSteps({
      model: MODEL,
      description: "One row is one pet's score.",
      sql: `select pet, score from {{ ref('${STAGED}') }}`,
      key: ["pet"],
      columns: PET_SCORE_COLUMNS,
    }),
    ...cubeSteps({
      metric: METRIC,
      expected: PETS,
      draft: {
        mart: MODEL,
        name: "e2e_pet_scores",
        title: "Pet scores",
        description: "One row is one pet's score.",
        primary_key: "pet",
        dimensions: [],
        metrics: [
          {
            name: "total_score",
            title: "Total score",
            description: "The pets' scores added up.",
            type: "sum",
            column: "score",
            format: "number",
            better: "higher",
          },
        ],
        groups: ["everyone"],
      },
    }),
  ];
}

/** Every step, which starts from the petstore path's cube. */
export function scoreSteps(): Step[] {
  return [
    {
      name: "Draft and publish a function that scores each pet",
      run: async (kit) => {
        const drafted = await kit.ok({
          command: "function.draft",
          input: { name: FUNCTION, source: SOURCE },
        });
        const input = { kind: "function", name: FUNCTION, version: numberAt(drafted, "version") };
        await kit.ok({ command: "draft.publish", input });
        return `${FUNCTION} is published.`;
      },
    },
    {
      name: "Write its scores to the warehouse",
      run: async (kit) => {
        const wrote = await writeScores(kit, 1);
        const sql = `select count(*) as pets, sum(score) as total from "${catalog()}"."raw_functions"."${TABLE}"`;
        const read = await kit.ok({ command: "warehouse.query", input: { sql } });
        const [row] = listAt(read, "rows");
        if (Number(textAt(row, "total") ?? numberAt(row, "total")) !== PETS) {
          throw new StepFailed(`The warehouse holds ${JSON.stringify(row)}.`);
        }
        return wrote;
      },
    },
    {
      name: "Declare the scores for dbt",
      run: async (kit) => {
        const input = { load: LOAD, pii: { [TABLE]: [] } };
        const declared = await kit.ok({ command: "source.declare", input });
        const table = entryWith(listAt(declared, "tables"), "name", TABLE);
        return `A model reads them with ${need(textAt(table, "read"), "the declared table")}.`;
      },
    },
    ...shapeSteps(),
    {
      name: "Write new scores and see the metric change by itself",
      run: async (kit) => {
        const wrote = await writeScores(kit, 3);
        // The build that follows each load makes the models again.
        await kit.until(`${METRIC} to show the new scores`, async () => {
          const input = { measures: [METRIC] };
          const reply = await kit.call({ command: "query.run", input });
          const total = reply.ok ? numberAt(listAt(reply.result, "rows")[0], METRIC) : undefined;
          return total === 3 * PETS ? total : undefined;
        });
        return `${wrote} ${METRIC} is now ${String(3 * PETS)}.`;
      },
    },
  ];
}
