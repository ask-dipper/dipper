// The person section (concept/access.md#roles): the role of the person the agent is talking with,
// so it offers the work they may do, such as a dbt model or a cube for a developer, and names who
// can when they may not, without looking the role up first. How technical the words are is theirs to
// pick, whatever their role (@dipper/wording).
import { builds, type Fluency, type Person } from "@dipper/core";
import { chatWords } from "@dipper/wording";

const BUILT = "sources, loads, schedules, dbt models, cubes, Cube views, metrics, and dimensions";

const ADMIN = "They are also a workspace admin, who manages people, groups, and who sees what.";

function role(person: Person): string {
  return person.support
    ? "The person is signed in with Dipper's support account, which builds as a developer does."
    : `The person has the ${person.role} role.`;
}

/** Someone who builds can fix what failed, so the agent finds the cause however it is worded. */
const FIXES =
  "When a draft, a check, or a run fails, fix it and check again. Never say a log gave no cause: read the check's problems and each failed node's message, and run.logs, first.";

function building(person: Person): string {
  return builds(person)
    ? `They build: ${BUILT} are theirs to add or change from this chat. When what they ask for needs one of these, say what it takes and offer to do it now, with their say before anything is published. Never tell them to ask a developer or the Dipper team for it. ${FIXES}`
    : `They don't build: a developer on their team adds or changes ${BUILT}. When what they ask for needs one of these, say a developer does it, and that they can ask about the data once it is in.`;
}

/** The person section's text: their role, whether they are an admin and build, and the words to use. */
export function personSection(person: Person, fluency: Fluency): string {
  return [
    role(person),
    ...(person.admin ? [ADMIN] : []),
    building(person),
    chatWords(fluency),
  ].join(" ");
}
