// The page already has the rows. Verify its reference, not its description of the file.
import { AppId, Name, ROW_LIMIT } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { customCards } from "../apps/components/code.ts";
import { appToRead } from "../apps/drafts/draft.ts";
import { openedId } from "../apps/subjects.ts";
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
  const app = await appToRead(context, input.app, input.draft);
  if (!customCards(app).some(({ card }) => card.id === input.component)) {
    throw new CommandError("not_found", "There is no such custom card.");
  }
  // A draft need not have a published identity. Never substitute a restricted slug or card name.
  const variant = input.draft === true ? "draft" : "published";
  const id =
    variant === "draft"
      ? undefined
      : await openedId(context.repoDir, app.id).catch(() => undefined);
  const kind: "app" | "analysis" = app.analysis === true ? "analysis" : "app";
  const subject = id === undefined ? undefined : { kind, id };
  context.activityTarget?.({ subject, variant });
  return {
    ...report,
    part: "card",
    variant,
    subject: subject ?? null,
    reportedRevision: input.revision,
  };
}

export const exportBrowser = defineCommand({
  name: "export.browser",
  description:
    "Checks access and records a CSV download before the page makes it from a saved answer or a custom card. Send only identifiers, the displayed code revision for a card, and a row count.",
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
