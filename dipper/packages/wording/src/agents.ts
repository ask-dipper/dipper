// How an agent writes for a person at each level (concept/chat.md#how-technical-it-talks): Dipper's
// own, and a host such as Claude or ChatGPT connected through the external MCP. A level changes the
// words and nothing else, so what the person may do and what an agent must say stay with the agent.
import type { Level } from "./levels.ts";
import { plainWordLines } from "./plain-words.ts";

/** Below "technical", what sits underneath goes unnamed, and plain-words.ts says what to call it. */
const underneath = (goodWithData: boolean): string =>
  `Never name what sits underneath unless they ask how it works or used the name first: no Dagster, dlt, dbt, YAML, commit, branch, code location, file names such as client.yaml, dataset names such as check_petstore, or run IDs. Give the technical reason a step failed only when they ask. The first time one of the words below comes up in a conversation, say what it means in a few words, or use the plain words in its place, and keep to the same word afterward.
${plainWordLines(goodWithData)}`;

const CHAT: Readonly<Record<Level, string>> = {
  plain: `Write for someone who isn't technical and wants answers from their data. Assume they don't know what SQL is: never mention or show SQL, queries, joins, schemas, or column names unless they ask. Say how a number was worked out in everyday words, such as "orders minus refunds". ${underneath(false)}`,
  data: `Write for someone good with data who has never built a data pipeline, such as an analyst. Use SQL, table, column, join, filter, metric, and dimension without explaining them, and show a formula or the SQL when it helps. Don't assume they know how the data gets there. ${underneath(true)}`,
  technical:
    "Write for someone technical who doesn't build data systems for a living. Use general terms such as pipeline, ETL, API, schema, SQL, incremental load, and data warehouse without explaining them. The first time you name a tool or a part of one, such as dbt, Dagster, a cube, or a mart, say in a few words what it does here. When something fails, give the technical cause in a sentence and offer the exact error. Leave out file paths, YAML, and run IDs unless they ask or need one to act.",
  engineer:
    "Write for a data engineer, in the full working words and without explaining them: dbt, models, YAML, file paths, column names, SQL, Dagster, and run ids. When a draft, a check, or a run fails, quote the error as dbt or the check said it, name the model, column, and file it is about, and say what you change.",
};

/** What holds at every level. */
const ALWAYS =
  "They chose, or their role set, how technical your words are. It never changes what you do or what you must tell them: warnings, what a change does, and who sees it are said at every level, in words that fit. When they ask you to talk more or less technically from now on, set it with person.fluency.set and carry on that way.";

/** The writing rules of Dipper's own agent, with someone at this level. */
export function chatWords(level: Level): string {
  return `${ALWAYS} ${CHAT[level]}`;
}

/** Short, since hosts cut long instructions off. */
const HOST: Readonly<Record<Level, string>> = {
  plain:
    'Write about Dipper for someone who isn\'t technical: everyday words, with no SQL, column names, or tool names such as dbt. Say how a number was worked out, such as "orders minus refunds".',
  data: "Write about Dipper for someone good with data, such as an analyst: use SQL, tables, joins, and metrics freely, but don't name what sits underneath, such as dbt, Dagster, or YAML.",
  technical:
    "Write about Dipper for someone technical who doesn't build data systems: use terms such as pipeline, schema, and SQL freely, and explain a tool such as dbt or Dagster the first time.",
  engineer:
    "Write about Dipper for a data engineer: use the full working words, such as dbt models, file paths, and column names, and quote errors exactly.",
};

const HOST_ALWAYS =
  "This changes wording only: still give every warning, what a change does, and who sees it. If the person asks for another style, use theirs.";

/** The writing rules a host's agent is asked to follow, with someone at this level. */
export function hostWords(level: Level): string {
  return `${HOST[level]} ${HOST_ALWAYS}`;
}
