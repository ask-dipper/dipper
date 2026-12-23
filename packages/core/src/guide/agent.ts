// Task instructions shipped with Dipper, separate from the public articles and client skills.
import { readdir, readFile } from "node:fs/promises";
import Type, { type Static } from "typebox";
import { hasRole } from "../access/access.ts";
import type { Context, Surface } from "../command.ts";
import { MARKDOWN_PARTS, parseYaml } from "../parse.ts";
import { connectionOf, credentialAllowsWrite, offersLoads } from "../surface.ts";
import { builds } from "./pages.ts";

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

async function readGuide(file: string): Promise<AgentGuide> {
  const text = await readFile(new URL(file, FOLDER), "utf8");
  const [, yaml = "", body = ""] = MARKDOWN_PARTS.exec(text) ?? [];
  const header = parseYaml(Header, yaml, file);
  return { name: file.slice(0, -3), ...header, instructions: body.trim() };
}

let catalog: Promise<AgentGuide[]> | undefined;

type Reader = Pick<Context, "person" | "surface" | "loads" | "dbtChecks"> & {
  readonly workspaceDagster?: boolean;
};

/** The analyst profile can edit apps, but not schedules, access or a custom app's code. Setting
 * up a pipeline also needs the secure key form, which neither external profile can present. */
function onConnection(guide: AgentGuide, surface: Surface): boolean {
  if (surface.name !== "mcp") {
    return true;
  }
  if (surface.profile === "developer") {
    return guide.name !== "build-a-pipeline";
  }
  return guide.for === "editors" && guide.name !== "build-a-custom-app";
}

function buildsAvailable(guide: AgentGuide, context: Reader): boolean {
  if (guide.name === "build-a-mart") {
    return context.workspaceDagster ?? context.dbtChecks !== undefined;
  }
  return true;
}

/** Analysis and personal settings are useful on read-only connections. Other tasks need writes. */
function available(guide: AgentGuide, context: Reader): boolean {
  const { person } = context;
  const connection = connectionOf(context.surface);
  if (guide.for === "everyone") {
    return true;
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
  catalog ??= readdir(FOLDER).then(async (files) =>
    Promise.all(
      files
        .filter((file) => file.endsWith(".md"))
        .toSorted()
        .map(readGuide),
    ),
  );
  return (await catalog).filter((guide) => available(guide, context));
}
