// Task instructions shipped with Dipper, separate from the public articles and client skills.
import Type, { type Static } from "typebox";
import { hasRole } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { connectionOf, credentialAllowsWrite, offersLoads } from "../surface.ts";
import { builds, markdownPages } from "./pages.ts";

const FOLDER = new URL("agents/", import.meta.url);
const Header = Type.Object(
  {
    description: Type.String({ minLength: 1, maxLength: 160 }),
    for: Type.Enum(["everyone", "editors", "developers", "managers", "schedulers"]),
    commands: Type.Array(Type.String(), { minItems: 1, uniqueItems: true }),
  },
  { additionalProperties: false },
);

interface AgentGuide extends Static<typeof Header> {
  readonly name: string;
  readonly instructions: string;
}

let catalog: Promise<AgentGuide[]> | undefined;

type Reader = Pick<Context, "person" | "surface" | "loads" | "dbtChecks"> & {
  readonly workspaceDagster?: boolean;
};

/** The analyst profile can edit apps, but not schedules, access, workflows or a custom app's code. Setting
 * up a pipeline also needs the secure key form, which neither external profile can present. */
function onConnection(guide: AgentGuide, surface: Surface): boolean {
  if (surface.name !== "mcp") {
    return true;
  }
  if (surface.profile === "developer") {
    return guide.name !== "build-a-pipeline";
  }
  const developers = ["build-a-custom-app", "build-a-workflow"];
  return guide.for === "editors" && !developers.includes(guide.name);
}

function buildsAvailable(guide: AgentGuide, context: Reader): boolean {
  if (guide.name === "build-a-mart") {
    return context.workspaceDagster ?? context.dbtChecks !== undefined;
  }
  return true;
}

/** Everyone reads these, but no external profile offers the commands that change Home. */
function openTo(guide: AgentGuide, connection: Surface): boolean {
  return (
    guide.name !== "arrange-home" ||
    (connection.name !== "mcp" && credentialAllowsWrite(connection))
  );
}

/** Analysis and personal settings are useful on read-only connections. Other tasks need writes. */
function available(guide: AgentGuide, context: Reader): boolean {
  const { person } = context;
  const connection = connectionOf(context.surface);
  if (guide.for === "everyone") {
    return openTo(guide, connection);
  }
  if (!credentialAllowsWrite(connection) || !onConnection(guide, connection)) {
    return false;
  }
  if (guide.for === "editors") {
    return hasRole(person, "editor");
  }
  if (guide.for === "managers") {
    return person.admin || hasRole(person, "developer");
  }
  if (guide.for === "schedulers") {
    return hasRole(person, "developer") && offersLoads(context);
  }
  return buildsAvailable(guide, context) && builds(person);
}

export async function agentGuidesFor(context: Reader): Promise<AgentGuide[]> {
  catalog ??= markdownPages(FOLDER, Header).then((pages) =>
    pages.map(({ name, header, text }) => ({ name, ...header, instructions: text })),
  );
  return (await catalog).filter((guide) => available(guide, context));
}
