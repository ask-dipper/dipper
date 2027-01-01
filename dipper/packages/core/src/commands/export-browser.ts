// The page already has the rows. Verify its reference, not its description of the file.
import { AppId, Name, ROW_LIMIT } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { customCards } from "../apps/components/code.ts";
import { readCustomPackage } from "../apps/custom/draft.ts";
import { appToRead } from "../apps/drafts/draft.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { strict } from "../strict.ts";
import { BundleRevision, type AuditMetadata } from "../usage/audit.ts";
import { shownAnswer } from "./conversation-answers.ts";

const Reference = Type.String({ minLength: 1, maxLength: 200 });
const Report = Type.Union([
  Type.Object(
    {
      conversation: Reference,
      call: Reference,
      rows: Type.Integer({ minimum: 0, maximum: ROW_LIMIT * 2 }),
      revision: Type.Optional(BundleRevision),
    },
    strict,
  ),
  Type.Object(
    {
      app: AppId,
      draft: Type.Optional(Type.Boolean()),
      rows: Type.Integer({ minimum: 0, maximum: 10_000 }),
    },
    strict,
  ),
  Type.Object(
    {
      app: AppId,
      component: Name,
      draft: Type.Optional(Type.Boolean()),
      revision: BundleRevision,
      rows: Type.Integer({ minimum: 0, maximum: 10_000 }),
    },
    strict,
  ),
]);

function reported(rows: number, { surface }: Context) {
  return {
    format: "csv" as const,
    verifiedSession: surface.name === "web" && surface.via === "session",
    reportedRows: rows,
  };
}

type AppFile = Exclude<Static<typeof Report>, { conversation: string }>;

/** Refuses unless the person may open what made the file. */
async function opened(input: AppFile, context: Context): Promise<void> {
  if (!("component" in input)) {
    await readCustomPackage(context, input.app, input.draft, []);
    return;
  }
  const app = await appToRead(context, input.app, input.draft);
  if (!customCards(app).some(({ card }) => card.id === input.component)) {
    throw new CommandError("not_found", "There is no such custom card.");
  }
}

async function checked(input: Static<typeof Report>, context: Context): Promise<AuditMetadata> {
  const report = reported(input.rows, context);
  if ("conversation" in input) {
    await shownAnswer(context, input);
    return {
      ...report,
      part: "answer",
      conversation: input.conversation,
      call: input.call,
      ...(input.revision === undefined ? {} : { reportedRevision: input.revision }),
    };
  }
  await opened(input, context);
  // Never which app or card, since a name could reveal restricted work.
  const file = { ...report, variant: input.draft === true ? "draft" : "published" } as const;
  return "component" in input
    ? { ...file, part: "card", reportedRevision: input.revision }
    : { ...file, part: "app" };
}

export const exportBrowser = defineCommand({
  name: "export.browser",
  description:
    "Checks access and records a CSV download before the page makes it from a saved answer, a custom card or a custom app. Send only identifiers, the displayed code revision for a card, and a row count.",
  input: Report,
  output: Type.Object({ recorded: Type.Literal(true) }, strict),
  effects: "read",
  role: "viewer",
  agent: false,
  mcp: false,
  run: async (input, context) => {
    const reserve = required(context.beforeEffect, "This download needs the audit log.");
    await reserve(await checked(input, context));
    return { result: { recorded: true as const } };
  },
});
