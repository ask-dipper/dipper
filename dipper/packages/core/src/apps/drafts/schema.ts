// What an app's draft holds (concept/edit-lifecycle.md#app-drafts), and what the app draft
// commands return. Browser code reads these, so nothing here reaches a Node built-in module.
import Type, { type Static } from "typebox";
import type { Store } from "../../drafts/store.ts";
import {
  Workbook,
  WorkbookReview,
  CustomFilePath,
  CustomReview,
  SheetId,
  Title,
  SHEET_ROWS,
  SHEET_COLUMNS,
  OutputInfo,
  AppOp,
  App,
  AppCan,
  ComponentCode,
  CardFilePath,
  AppId,
  AppSummary,
  Name,
  TableCount,
} from "@dipper/contracts";

const strict = { additionalProperties: false } as const;

const Instant = Type.String({ description: "An ISO 8601 instant, such as 2026-11-18T14:00:00Z." });
const Email = Type.String({ minLength: 3 });

export const AppTitle = Type.String({
  ...Title,
  description: "The app's title, on one line, with no space at either end.",
});

/** Who made a change, when, and its id, which app.draft.undo takes. */
const Made = { id: Type.String({ minLength: 1 }), by: Email, at: Instant };

const ComponentFiles = Type.Record(CardFilePath, Type.String(), {
  ...strict,
  description: "The code of the app's custom components, with the functions and tables they use.",
});

/**
 * A component.code op with any file names, as drafts kept them before Dipper checked the names.
 * Replaying it refuses a bad name, so the draft still opens and says which change to undo.
 */
const KeptCode = Type.Object(
  {
    ...ComponentCode.properties,
    files: Type.Optional(
      Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]), { minProperties: 1 }),
    ),
  },
  strict,
);

/** One change in a draft: an op, or an earlier version put back (app.restore_version). */
export const DraftEntry = Type.Union([
  Type.Object(
    {
      ...Made,
      kind: Type.Literal("op"),
      op: Type.Union([AppOp, KeptCode]),
      fixedSections: Type.Optional(Type.Literal(true)),
    },
    strict,
  ),
  Type.Object(
    {
      ...Made,
      kind: Type.Literal("restore"),
      commit: Type.String({ description: "The commit the version comes from." }),
      text: Type.String({ description: "The app file as it was at that commit." }),
      files: Type.Optional(ComponentFiles),
    },
    strict,
  ),
]);
export type DraftEntry = Static<typeof DraftEntry>;

/**
 * What a publish notes on an app's draft before it commits, so a draft it couldn't clear
 * afterwards is told from one still to publish.
 */
const Sent = Type.Object(
  {
    hash: Type.String(),
    entries: Type.Array(Type.String()),
    code: Type.Optional(
      Type.String({ description: "The hash of the components' code it wrote, when it had any." }),
    ),
    copyRecords: Type.Optional(
      Type.Array(Name, {
        description: "The custom app tables whose draft records go to the live app.",
      }),
    ),
  },
  {
    ...strict,
    description:
      "The manifest hash and change ids of the last publish. If the files and changes still match, an editor can finish clearing the draft.",
  },
);

// A sheet edit can replace thousands of cells. Keep a single working definition instead
// of retaining a copy of each paste. The receipts still name every change and its author.
// Each draft row or column maps to a published index. Newly inserted lines have no counterpart.
const positions = (count: number) =>
  Type.Array(Type.Integer({ minimum: -1, maximum: count - 1 }), {
    minItems: count,
    maxItems: count,
  });
const SheetPositions = Type.Object(
  { row: Type.Optional(positions(SHEET_ROWS)), column: Type.Optional(positions(SHEET_COLUMNS)) },
  strict,
);
export type SheetPositions = Static<typeof SheetPositions>;
const WorkingCopy = Type.Object(
  {
    hash: Type.String(),
    book: Workbook,
    positions: Type.Optional(Type.Record(SheetId, SheetPositions)),
  },
  strict,
);
const SheetDraft = Type.Object(
  {
    current: WorkingCopy,
    // If a save commits to the repo, this copy includes the independent edits too.
    saved: Type.Optional(WorkingCopy),
    changes: Type.Array(Type.Object({ ...Made, summary: Type.String() }, strict)),
  },
  strict,
);

const CustomFileChange = Type.Object(
  {
    ...Made,
    summary: Type.String(),
    files: Type.Array(CustomFilePath),
    commit: Type.Optional(Type.String()),
  },
  strict,
);

const CustomDraft = Type.Object(
  {
    appYaml: Type.String({ description: "Working app.yaml text for the custom app draft." }),
    files: Type.Record(CustomFilePath, Type.String(), strict),
    baseFilesHash: Type.Union([Type.String(), Type.Null()], {
      description: "Hash of published package files when the draft began, or null if unpublished.",
    }),
    changes: Type.Array(CustomFileChange),
  },
  strict,
);
export type CustomDraft = Static<typeof CustomDraft>;

/** A draft without its version, which the store keeps. */
export const DraftBody = Type.Object(
  {
    app: AppId,
    base: Type.Object(
      {
        text: Type.String({ description: "The app file the draft started from." }),
        hash: Type.Union([Type.String(), Type.Null()], {
          description: "The hash of that file as published, or null for an app never published.",
        }),
      },
      strict,
    ),
    entries: Type.Array(DraftEntry),
    workbook: Type.Optional(SheetDraft),
    custom: Type.Optional(CustomDraft),
    resolutions: Type.Optional(
      Type.Array(Type.Unknown(), {
        description: "Left by drafts from before publish replaced a changed app file. Ignored.",
      }),
    ),
    sent: Type.Optional(Sent),
    createdAt: Instant,
    createdBy: Email,
    updatedAt: Instant,
  },
  strict,
);
export type DraftBody = Static<typeof DraftBody>;

export const Draft = Type.Object({ ...DraftBody.properties, version: Type.Integer() }, strict);
export type Draft = Static<typeof Draft>;

/** The store apps' drafts live in. */
export type AppDraftStore = Store<DraftBody>;

/** One change as Review lists it. */
export const DraftChange = Type.Object(
  {
    id: Type.String(),
    by: Email,
    at: Instant,
    summary: Type.String({ description: "What the change did, such as: resize Revenue trend." }),
    op: Type.Optional(AppOp),
    commit: Type.Optional(Type.String({ description: "For a restore, the version's commit." })),
  },
  strict,
);
export type DraftChange = Static<typeof DraftChange>;

/** An open Cube draft at the version that was read. */
const CubeDraftRead = Type.Object(
  { kind: Type.String(), name: Type.String(), version: Type.Integer() },
  strict,
);

/** The unpublished Cube changes a dashboard draft's preview reads, of those the person may see. */
export const CubeDraftsRead = Type.Object(
  {
    drafts: Type.Array(CubeDraftRead),
    warnings: Type.Array(Type.String(), {
      description: "Each open draft left out of the preview, and why.",
    }),
    needed: Type.Optional(
      Type.Array(CubeDraftRead, {
        description:
          "Set when only these unpublished drafts keep the app from publishing. Publish them and the app in one commit with draft.publish: drafts holds each of these and the app as { kind: app, name: its id, version: the draft's }.",
      }),
    ),
  },
  {
    ...strict,
    description:
      "Unpublished cube changes used in this preview. app.publish checks the published model, so an app that needs one is published together with it.",
  },
);
export type CubeDraftsRead = Static<typeof CubeDraftsRead>;

/** The records entered in a custom app's draft, and what a discard does with them. */
const DiscardRecords = Type.Object(
  {
    tables: Type.Array(TableCount),
    says: Type.String({
      description:
        "Custom apps only: the counts and what discarding the draft does with the records, to tell the person before app.discard.",
    }),
  },
  strict,
);
export type DiscardRecords = Static<typeof DiscardRecords>;

/** What app.draft.get and every draft change return. */
export const DraftView = Type.Object(
  {
    id: AppId,
    version: Type.Integer(),
    published: Type.Boolean({ description: "False for an app that was never published." }),
    app: Type.Union([App, Type.Null()], {
      description: "The app as the draft would publish it, or null when it doesn't check.",
    }),
    can: AppCan,
    createdAt: Instant,
    createdBy: Email,
    updatedAt: Instant,
    changes: Type.Array(DraftChange),
    review: Type.Optional(WorkbookReview),
    customReview: Type.Optional(CustomReview),
    outputs: Type.Optional(Type.Array(OutputInfo)),
    changed: Type.Array(Name, {
      description:
        "The components the draft changed, for highlighting: those defined differently from the published app, and those it moved or resized. One that only made room for another isn't listed.",
    }),
    code: Type.Optional(
      Type.Array(
        Type.Object(
          {
            path: Type.String(),
            before: Type.Union([Type.String(), Type.Null()]),
            after: Type.Union([Type.String(), Type.Null()]),
          },
          strict,
        ),
        {
          description:
            "Each file of a custom component's code the draft changes, and of the functions and tables it uses, as published and as the draft has it. Null for a file that isn't there.",
        },
      ),
    ),
    drift: Type.Boolean({
      description:
        "Whether the published file changed since the draft began, besides its settings. Publishing replaces those changes with the draft.",
    }),
    problems: Type.Array(Type.String(), { description: "Why the draft can't be published yet." }),
    draws: Type.Optional(
      Type.Literal(true, {
        description:
          "Set when the problems only stop a publish, such as who can see the data: the draft itself still draws.",
      }),
    ),
    unchecked: Type.Optional(
      Type.String({
        description:
          "Says that Cube didn't answer in time, so problems may lack what a publish would refuse. Read the draft again to check.",
      }),
    ),
    discard: Type.Optional(DiscardRecords),
    cubeDrafts: Type.Optional(CubeDraftsRead),
    driverTrees: Type.Optional(
      Type.Array(
        Type.Object(
          {
            component: Name,
            depth: Type.Integer(),
            maxDepth: Type.Integer(),
            levelsRemaining: Type.Integer(),
          },
          strict,
        ),
        {
          description:
            "Depth summary for each driver_tree component in the draft, including how many levels remain under its deepest node.",
        },
      ),
    ),
  },
  strict,
);
export type DraftView = Static<typeof DraftView>;

export const AddedAnswer = Type.Object({ draft: DraftView, component: Name }, strict);
export type AddedAnswer = Static<typeof AddedAnswer>;

const DiscardedRecords = Type.Object(
  {
    kept: Type.Array(TableCount, {
      description:
        "The records the draft held, which stay until keptUntil. Read them with app.table.find and kept: true, and restore them with app.table.restore.",
    }),
    keptUntil: Instant,
    says: Type.String({
      description: "The counts, how long they stay and who can restore them, to tell the person.",
    }),
  },
  strict,
);
export type DiscardedRecords = Static<typeof DiscardedRecords>;

/** What app.discard returns. */
export const DiscardedApp = Type.Object(
  { app: AppId, records: Type.Optional(DiscardedRecords) },
  strict,
);

/** Where people review an app's draft in the web app. */
const DraftLink = {
  path: Type.String({
    description: "The app's address in the web app, where editors review its draft.",
  }),
  url: Type.Optional(
    Type.String({ description: "The full link, when Dipper knows its web address." }),
  ),
};

/**
 * What app.create returns: the new app's draft, where people review it in the web app, and the
 * command that reads it again.
 */
export const CreatedApp = Type.Object(
  {
    ...DraftView.properties,
    ...DraftLink,
    next: Type.Object(
      {
        command: Type.Literal("app.draft.get", {
          description:
            "The command that reads the new app. app.get reads only published apps, so it doesn't find this one until app.publish.",
        }),
        input: Type.Object({ app: AppId }, strict),
      },
      { ...strict, description: "How to read the new app's draft." },
    ),
  },
  strict,
);
export type CreatedApp = Static<typeof CreatedApp>;

/** What app.edit returns: the app's draft, and where people review it in the web app. */
export const EditedApp = Type.Object(
  {
    ...DraftView.properties,
    ...DraftLink,
  },
  strict,
);
export type EditedApp = Static<typeof EditedApp>;

/** Where a publish put the records entered in a custom app's draft. */
const PublishedRecords = Type.Object(
  {
    copied: Type.Array(TableCount, { description: "Now in the live app." }),
    kept: Type.Array(TableCount, {
      description:
        "Not in the live app. Read them with app.table.find and kept: true, or add them to the live app with app.table.restore, until keptUntil.",
    }),
    keptUntil: Type.Optional(Instant),
  },
  strict,
);
export type PublishedRecords = Static<typeof PublishedRecords>;

/** What app.publish returns: the app as published, and the commit message made from the changes. */
export const Published = Type.Object(
  {
    app: AppSummary,
    message: Type.String({ description: "The commit message publish wrote." }),
    note: Type.Optional(
      Type.String({
        description:
          "Additional note about the published app, such as when it is still private to the owner and admins.",
      }),
    ),
    warning: Type.Optional(
      Type.String({
        description:
          "Set when the app was published but its draft couldn't be cleared. It clears itself the next time it opens.",
      }),
    ),
    records: Type.Optional(PublishedRecords),
  },
  strict,
);
export type Published = Static<typeof Published>;

/** One published version, as app.history and hub.history list it. */
export const PublishedVersion = Type.Object(
  {
    commit: Type.String(),
    at: Type.String({ description: "When it was published." }),
    by: Type.String({ description: "The email of who published it." }),
    message: Type.String(),
  },
  strict,
);
export type PublishedVersion = Static<typeof PublishedVersion>;

/** The version of the draft whose changes a call throws away. */
export const SeenVersion = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version you read, from app.get or app.draft.get. If the draft changed since, the call is refused as a conflict, so no change you didn't read is thrown away. The in-app agent must send it. Leave it out to take the draft as it is now.",
  }),
);
