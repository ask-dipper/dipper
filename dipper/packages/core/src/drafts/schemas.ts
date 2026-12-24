// Browser-safe schemas for versioned drafts (concept/interface.md#drafts-in-the-app): what the
// app and commands read of draft.list, draft.summary, draft.publish, draft.discard, and
// draft.check. Reaches no Node built-ins so browser.ts can re-export them.
import Type, {
  type Static,
  type TBoolean,
  type TInteger,
  type TObject,
  type TOptional,
  type TProperties,
  type TSchema,
  type TString,
} from "typebox";
import { LoadRun } from "../loads/run.ts";

/** A stored draft: its definition and who last changed it. */
export function draftBody<D extends TSchema>(
  definition: D,
): TObject<{
  name: TString;
  definition: D;
  by: TString;
  at: TString;
}> {
  return Type.Object({
    name: Type.String({ description: "The name the draft is kept by." }),
    definition,
    by: Type.String({ description: "The email of whoever last changed the draft." }),
    at: Type.String({ description: "When they did, as an ISO time." }),
  });
}

export const Version = Type.Integer({
  description: "The draft's version, which counts up with each change. Name it when you publish.",
});

/** The version of a draft the caller read. */
export const ReadVersion = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version as you last read it, from the draft command or its get. Refused if the draft changed since, so nobody acts on a draft they haven't seen. Left out, the draft is taken as it is now.",
  }),
);

/** The version an edit names, which an open draft needs: each edit builds on the last. */
export const EditVersion = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version as you last read it, from the last edit or the command that reads it. Needed once a draft is open, and refused if the draft changed since, so nobody changes a draft they haven't seen. Leave it out, or give 0, to start a draft.",
  }),
);

/** One row of draft.list, as every kind lists it. A kind's own fields beside these are kept. */
export const ListedDraft = Type.Object({
  kind: Type.String(),
  name: Type.String(),
  title: Type.Optional(Type.String()),
  by: Type.String({ description: "The email of whoever last changed the draft." }),
  at: Type.String({ description: "When they did, as an ISO time." }),
  version: Type.Integer(),
});
export type ListedDraft = Static<typeof ListedDraft>;

/** What draft.summary returns. */
export const DraftSummary = Type.Object({
  summary: Type.Union([Type.String(), Type.Null()], {
    description:
      "What publishing the draft would do, in Dipper's own words. Null when its kind says nothing of it, or the draft is no longer at the version read.",
  }),
});
export type DraftSummary = Static<typeof DraftSummary>;

/** What the app reads of what draft.publish and draft.discard return: the name it was kept by. */
export const DraftNamed = Type.Object({ name: Type.String() });

/** What starting a check returns: the run, the commit it reads, and the draft's version. */
export const Started = Type.Object({
  run: LoadRun,
  commit: Type.String({ description: "The commit the check reads." }),
  version: Version,
});
export type Started = Static<typeof Started>;

/** What draft.check.get returns, around the kind's own check. */
export function CheckedNow<P extends TProperties>(
  check: TObject<P>,
): TObject<{ version: TInteger; check: TOptional<TObject<P & { current: TBoolean }>> }> {
  return Type.Object({
    version: Type.Integer({ description: "The draft's version now." }),
    check: Type.Optional(
      Type.Object({
        ...check.properties,
        current: Type.Boolean({ description: "True when the check read the draft's version now." }),
      }),
    ),
  });
}

/** A file's open draft, as cube.get and cube.view.get show it beside the published text. */
export const OpenFileDraft = Type.Optional(
  Type.Object({ text: Type.String(), version: Version, by: Type.String(), at: Type.String() }),
);

/** What a draft of one model file stores beside the name it is kept by. */
export const FILE_DRAFT = {
  title: Type.String({ description: "Its title when the draft started." }),
  file: Type.String({ description: "Its file in the client repo." }),
  text: Type.String({ description: "The file's whole text as the draft has it." }),
  base: Type.String({ description: "A hash of the published file the draft started from." }),
};
