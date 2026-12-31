// Every kind of subject by its reference, each looked up through the folder that owns it, as the
// caller may see it now, even for an old reference.
import type { App } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { currentAccount, type CurrentAccount } from "../access/subjects.ts";
import type { Context } from "../command.ts";
import { eventSubjects } from "../events/subjects.ts";
import { memberSubjects } from "../model/subjects.ts";
import { sourceSubjects } from "../pipes/subjects.ts";
import { isGitRoot } from "../repo/git.ts";
import {
  subjectIndex,
  SubjectRef,
  type SubjectIndex,
  type SubjectKind,
  type SubjectLookup,
} from "../repo/subject.ts";
import { strict } from "../strict.ts";
import { appsWithSubjects } from "./subjects.ts";

export const ResolvedSubject = Type.Object(
  {
    ...SubjectRef.properties,
    name: Type.String(),
    revision: Type.Optional(Type.String()),
    archived: Type.Optional(Type.Boolean()),
    history: Type.Enum(["current", "app.history"], {
      description:
        "Only the current definition, or the command that lists available published versions.",
    }),
  },
  strict,
);

type ResolvedSubject = Static<typeof ResolvedSubject>;
export type SubjectResolver = (lookup: SubjectLookup) => Promise<ResolvedSubject | undefined>;

/**
 * Resolves many references against one reading of today's access and definitions. Keep it only for
 * the call it was made for: a later one could answer from access the person has since lost.
 */
export async function subjectResolver(context: Context): Promise<SubjectResolver> {
  return subjectsFor(await currentAccount(context)).resolve;
}

/** For a command that has just checked the caller and needs their identity too. */
export function subjectsFor({ viewer, access }: CurrentAccount): {
  readonly resolve: SubjectResolver;
  readonly preload: (kind: SubjectKind) => Promise<true>;
  readonly apps: () => Promise<App[]>;
} {
  let visibleApps: App[] = [];
  async function identities() {
    const { entries, visible } = await appsWithSubjects(viewer);
    visibleApps = visible;
    return entries;
  }
  const owners = {
    person: access,
    group: access,
    workspace: access,
    app: identities,
    analysis: identities,
    member: memberSubjects,
    source: sourceSubjects,
    event: eventSubjects,
  };
  const indexes = new Map<(typeof owners)[SubjectKind], Promise<SubjectIndex>>();
  async function indexOf(kind: SubjectKind) {
    const owner = owners[kind];
    const index = indexes.get(owner) ?? Promise.resolve(owner(viewer)).then(subjectIndex);
    indexes.set(owner, index);
    return index;
  }
  let git: Promise<boolean> | undefined;
  const resolve: SubjectResolver = async (lookup) => {
    const find = await indexOf(lookup.kind);
    const resolved = find(lookup);
    if (!resolved) {
      return undefined;
    }
    const versioned = lookup.kind === "app" || lookup.kind === "analysis";
    const hasVersions = versioned && (await (git ??= isGitRoot(viewer.repoDir)));
    return { ...resolved, history: hasVersions ? "app.history" : "current" };
  };
  return {
    resolve,
    apps: async () => {
      await indexOf("app");
      return visibleApps;
    },
    preload: async (kind) => {
      await indexOf(kind);
      return true;
    },
  };
}
