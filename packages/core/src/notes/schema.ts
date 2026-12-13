import Type, { type Static } from "typebox";
import { Audience } from "../discover/share-schema.ts";
import { strict } from "../strict.ts";

export const noteTypes = [
  "Preference",
  "Convention",
  "Observation",
  "Decision",
  "Reference",
  "Instruction",
  "Checklist",
  "Note",
] as const;
export const noteStates = ["Unverified", "Verified", "Stale", "Disputed"] as const;
export const NoteType = Type.Enum([...noteTypes]);
export type NoteType = Static<typeof NoteType>;
const Status = Type.Enum([...noteStates]);
const Text = Type.String({ pattern: "\\S", maxLength: 100000 });
export const NoteId = Type.String({ pattern: "^note:[0-9a-f-]{36}$" });
const Version = Type.Integer({ minimum: 1 });
export const NoteTarget = { id: NoteId, version: Version };
export const Days = Type.Integer({ minimum: 1, maximum: 180 });
export const NoteHome = Type.String({
  minLength: 1,
  maxLength: 320,
  description: "personal, standalone or an editable object’s stable ID.",
});
const Inclusion = Type.Enum(["Reference", "Always include"] as const);

export const NoteInput = Type.Object(
  {
    title: Type.String({ pattern: "\\S", maxLength: 220 }),
    body: Text,
    type: NoteType,
    home: NoteHome,
    inclusion: Inclusion,
    days: Days,
    onChange: Type.Boolean(),
  },
  strict,
);
export type NoteInput = Static<typeof NoteInput>;
export const SaveNote = Type.Object(
  {
    ...NoteInput.properties,
    id: Type.Optional(NoteId),
    version: Type.Optional(Version),
    confirmMove: Type.Optional(
      Type.Boolean({ description: "Only after reviewing the new home and audience." }),
    ),
  },
  strict,
);
export type SaveNote = Static<typeof SaveNote>;
export const CheckNote = Type.Object(
  {
    ...NoteTarget,
    evidence: Type.String({ pattern: "\\S", maxLength: 4000 }),
    days: Type.Optional(Days),
  },
  strict,
);
export type CheckNote = Static<typeof CheckNote>;

export const NoteCheck = Type.Object(
  {
    kind: Type.Enum(["Verified", "Disputed"] as const),
    evidence: Type.String(),
    at: Type.String(),
    by: Type.String(),
    expiresAt: Type.Optional(Type.String()),
    invalidatedAt: Type.Optional(Type.String()),
    fingerprint: Type.Optional(Type.String()),
  },
  strict,
);
export type NoteCheck = Static<typeof NoteCheck>;
export const Revision = Type.Object(
  {
    ...NoteInput.properties,
    revision: Version,
    approvedBy: Type.String(),
    at: Type.String(),
    checks: Type.Array(NoteCheck),
  },
  strict,
);
export type Revision = Static<typeof Revision>;
const AppAccess = Type.Object(
  {
    workspace: Type.Boolean(),
    groups: Type.Array(Type.String()),
    owner: Type.Optional(Type.String()),
    locked: Type.Boolean(),
  },
  strict,
);
// A surviving reference retains the old audience as a ceiling. Recheck group membership
// and lock restrictions too, so leaving the old group still takes effect after removal.
export const Retained = Type.Object(
  {
    home: NoteHome,
    audience: Type.String(),
    private: Type.Optional(Type.Boolean()),
    readers: Type.Array(Type.String()),
    requires: Type.Optional(Type.Array(Type.String())),
    sharing: Type.Optional(Type.Object({ owner: Type.String(), audience: Audience }, strict)),
    editors: Type.Array(Type.String()),
    app: Type.Optional(AppAccess),
    tabs: Type.Optional(Type.Array(AppAccess)),
    skill: Type.Optional(
      Type.Object(
        {
          groups: Type.Optional(Type.Array(Type.String())),
          managerOnly: Type.Boolean(),
        },
        strict,
      ),
    ),
  },
  strict,
);
export type Retained = Static<typeof Retained>;
// A past home can be deleted and its ID reused after a move. Only the
// storage schema carries that revision's original access restrictions.
const StoredRevision = Type.Object(
  { ...Revision.properties, priorAccess: Type.Optional(Retained) },
  strict,
);
export const NoteRecord = Type.Object(
  {
    ...NoteTarget,
    createdBy: Type.String(),
    createdAt: Type.String(),
    current: Revision,
    history: Type.Array(StoredRevision),
    retained: Type.Optional(Retained),
    reviewReason: Type.Optional(Type.String()),
  },
  strict,
);
export type NoteRecord = Static<typeof NoteRecord>;

export const NoteView = Type.Object(
  {
    ...NoteTarget,
    ...Revision.properties,
    createdBy: Type.String(),
    createdAt: Type.String(),
    status: Status,
    audience: Type.String(),
    private: Type.Optional(Type.Boolean()),
    canEdit: Type.Boolean(),
    homeTitle: Type.String(),
    reviewReason: Type.Optional(Type.String()),
    preserved: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type NoteView = Static<typeof NoteView>;
export const NoteDetail = Type.Object(
  { ...NoteView.properties, history: Type.Array(Revision) },
  strict,
);
export type NoteDetail = Static<typeof NoteDetail>;
export const NoteFilter = Type.Object(
  {
    text: Type.Optional(Type.String()),
    type: Type.Optional(NoteType),
    status: Type.Optional(Status),
    home: Type.Optional(NoteHome),
    visibility: Type.Optional(Type.Enum(["Personal", "Shared"] as const)),
  },
  strict,
);
export type NoteFilter = Static<typeof NoteFilter>;
export const NoteList = Type.Object(
  { notes: Type.Array(NoteView), canShare: Type.Boolean() },
  strict,
);
export const NoteDownload = Type.Object({ markdown: Type.String(), name: Type.String() }, strict);
export const RemovedNote = Type.Object({ id: NoteId }, strict);

export function matchesNote(note: NoteView, filter: NoteFilter): boolean {
  for (const key of ["type", "status", "home"] as const) {
    if (filter[key] !== undefined && filter[key] !== note[key]) {
      return false;
    }
  }
  const visibility = note.private === true || note.home === "personal" ? "Personal" : "Shared";
  if (filter.visibility !== undefined && filter.visibility !== visibility) {
    return false;
  }
  return [note.title, note.body]
    .join(" ")
    .toLowerCase()
    .includes(filter.text?.trim().toLowerCase() ?? "");
}
