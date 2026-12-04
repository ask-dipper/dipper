// The person section (concept/access.md#roles): the role of the person the agent is talking with,
// so it offers the work they may do, such as a dbt model or a cube for a developer, and names who
// can when they may not, without looking the role up first.
import { builds, plainWordLines, type Person } from "@dipper/core";

const BUILT = "sources, loads, schedules, dbt models, cubes, Cube views, metrics, and dimensions";

const ADMIN = "They are also a workspace admin, who manages people, groups, and who sees what.";

function role(person: Person): string {
  return person.support
    ? "The person is signed in with Dipper's support account, which builds as a developer does."
    : `The person has the ${person.role} role.`;
}

/**
 * What someone who builds gets on top of the plain words: the working words, since they read and
 * fix what Dipper builds, and a paraphrased error hides what to change.
 */
const WORKING_WORDS =
  "Plain words still come first with them, and on top you may use the working words of what you build: dbt, models, YAML, file paths, column names, Dagster, and run ids. When a draft, a check, or a run fails, quote the error as dbt or the check said it, name the model, column, and file it is about, say what you change, then fix it and check again. Never say a log gave no cause: read the check's problems and each failed node's message, and run.logs, first.";

/**
 * How the agent speaks with someone who doesn't build: never in the names of what sits underneath,
 * and with core's list of words, so a load, a cube, or a publish is explained one way.
 */
const PLAIN_WORDS = `Write for someone who has never built a data pipeline. Never name what sits underneath unless they ask how it works or used the name first: no Dagster, dlt, dbt, YAML, commit, branch, code location, file names such as client.yaml, dataset names such as check_petstore, or run IDs. Give the technical reason a step failed only when they ask. The first time one of the words below comes up in a conversation, say what it means in a few words, or use the plain words in its place, and keep to the same word afterward.
${plainWordLines()}`;

function building(person: Person): string {
  return builds(person)
    ? `They build: ${BUILT} are theirs to add or change from this chat. When what they ask for needs one of these, say what it takes and offer to do it now, with their say before anything is published. Never tell them to ask a developer or the Dipper team for it. ${WORKING_WORDS}`
    : `They don't build: a developer on their team adds or changes ${BUILT}. When what they ask for needs one of these, say a developer does it, and that they can ask about the data once it is in. ${PLAIN_WORDS}`;
}

/** The person section's text: their role, whether they are an admin, and whether they build. */
export function personSection(person: Person): string {
  return [role(person), ...(person.admin ? [ADMIN] : []), building(person)].join(" ");
}
