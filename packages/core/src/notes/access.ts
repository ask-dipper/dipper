// Access is derived for this command. A note's identifier is never a grant.
import type { Context } from "../command.ts";
import { included } from "../discover/audience.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import type { NoteRecord, NoteView, NoteDetail, Revision } from "./schema.ts";
import { notes } from "./records.ts";
import type { NoteContext } from "./objects.ts";
import type { Retained } from "./schema.ts";
import { canEdit, canSee, type Shared } from "../apps/permissions.ts";

export interface NoteAccess {
  homeTitle: string;
  audience: string;
  canEdit: boolean;
  private?: boolean;
}

export function mayShare(ctx: Context): boolean {
  return ctx.person.admin || ctx.person.role === "developer";
}

function retainsAccess(ctx: Context, rule: Retained, me: string) {
  const shared = rule.sharing;
  return (
    rule.readers.includes(me) &&
    (rule.requires ?? []).every((name) => ctx.person.groups.includes(name)) &&
    (!shared || me === shared.owner || included(ctx.person, shared.audience))
  );
}
function formerAccess(ctx: Context, rule: Retained): NoteAccess | undefined {
  const me = personOf(ctx);
  if (!retainsAccess(ctx, rule, me)) {
    return undefined;
  }
  const app = rule.app;
  const shared: Shared | undefined =
    app === undefined
      ? undefined
      : {
          ...(app.owner === undefined ? {} : { owner: app.owner }),
          locked: app.locked,
          access: { visibility: app.workspace ? "workspace" : "restricted", groups: app.groups },
        };
  if (shared && !canSee(shared, ctx.person)) {
    return undefined;
  }
  return {
    homeTitle: "Standalone",
    audience: rule.audience,
    ...(rule.private === true ? { private: true } : {}),
    canEdit: rule.editors.includes(me) && (!shared || canEdit(shared, ctx.person)),
  };
}

export function noteAccess(
  ctx: NoteContext,
  home: string,
  creator: string,
  retained?: Retained,
): NoteAccess | undefined {
  if (retained && (home === "standalone" || home === retained.home)) {
    return formerAccess(ctx, retained);
  }
  if (home === "personal") {
    return personOf(ctx) === creator
      ? { homeTitle: "Personal", audience: "Only you", canEdit: true, private: true }
      : undefined;
  }
  if (home === "standalone") {
    return { homeTitle: "Standalone", audience: "Workspace", canEdit: mayShare(ctx) };
  }
  const object = ctx.objects.get(home)?.object;
  return object === undefined
    ? undefined
    : {
        homeTitle: object.title,
        canEdit: object.canEdit,
        audience: object.audience,
        ...(object.private === true ? { private: true } : {}),
      };
}

export function unavailable(): CommandError {
  return new CommandError("not_found", "This note is unavailable.");
}

export function allowEdit(access: NoteAccess | undefined): void {
  if (access === undefined) {
    throw unavailable();
  }
  if (!access.canEdit) {
    throw new CommandError(
      "forbidden",
      "You can read this note but can’t change it. Choose Personal for a private note.",
    );
  }
}

function statusOf(ctx: NoteContext, revision: Revision): NoteView["status"] {
  const check = revision.checks.at(-1);
  if (check === undefined) {
    return "Unverified";
  }
  if (check.kind === "Disputed") {
    return "Disputed";
  }
  const changed =
    revision.onChange &&
    check.fingerprint !== undefined &&
    check.fingerprint !== ctx.objects.get(revision.home)?.fingerprint;
  if (check.invalidatedAt !== undefined || changed) {
    return "Stale";
  }
  return check.expiresAt !== undefined && Date.parse(check.expiresAt) > ctx.now().getTime()
    ? "Verified"
    : "Stale";
}

export function view(ctx: NoteContext, note: NoteRecord): NoteView | undefined {
  const { id, version, current, createdBy, createdAt } = note;
  if (id === ctx.withoutNote) {
    return undefined;
  }
  const rights = noteAccess(ctx, current.home, createdBy, note.retained);
  if (!rights) {
    return undefined;
  }
  return {
    id,
    version,
    ...current,
    createdBy,
    createdAt,
    ...rights,
    status: statusOf(ctx, current),
    ...(note.reviewReason === undefined ? {} : { reviewReason: note.reviewReason }),
    ...(note.retained === undefined ? {} : { preserved: true }),
  };
}

export function noteDetail(ctx: NoteContext, note: NoteRecord | undefined): NoteDetail {
  const shown = note === undefined ? undefined : view(ctx, note);
  if (!shown || !note) {
    throw unavailable();
  }
  const history = note.history.flatMap(({ priorAccess, ...revision }) =>
    noteAccess(ctx, revision.home, note.createdBy, priorAccess ?? note.retained) ? [revision] : [],
  );
  return { ...shown, history };
}

export function visibleNotes(ctx: NoteContext): NoteView[] {
  return notes
    .list(ctx)
    .flatMap((note) => view(ctx, note) ?? [])
    .toSorted((a, b) => b.at.localeCompare(a.at));
}
