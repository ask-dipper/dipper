// Resolve only through the owning domain, using today's access even for an old reference.
// A lookup never writes, and a missing ID never falls back to a name.
import type { App } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { builds } from "../access/access.ts";
import { isGitRoot } from "../repo/git.ts";
import {
  currentAccount,
  currentViewer,
  prepareAccessSubjects,
  type CurrentAccount,
} from "../access/subjects.ts";
import {
  appSubjects,
  appsWithSubjects,
  prepareAppSubjects,
  storedAppIds,
  subjectFile,
} from "../apps/subjects.ts";
import { eventSubjects } from "../events/subjects.ts";
import { type Context, defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { withRepoChange } from "../model/change-repo.ts";
import { readableModel } from "../model/model.ts";
import { memberSubjects, prepareMemberSubjects, storedMemberIds } from "../model/subjects.ts";
import {
  subjectIndex,
  SubjectKind,
  SubjectRef,
  type SubjectIndex,
  type SubjectLookup,
} from "../repo/subject.ts";
import { prepareSourceSubjects, sourceSubjects } from "../pipes/subjects.ts";
import { refuseDamagedIds } from "../repo/subject-check.ts";
import { storedSourceIds } from "../sources/subjects.ts";
import { NOTHING, strict } from "../strict.ts";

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

/** A stored link is always a SubjectRef. Only the initial acquisition can use a name. */
export async function resolveSubject(
  context: Context,
  lookup: SubjectLookup,
): Promise<ResolvedSubject | undefined> {
  return (await subjectResolver(context))(lookup);
}

export const SubjectName = Type.Object(
  { kind: SubjectKind, name: Type.String({ minLength: 1, maxLength: 320 }) },
  strict,
);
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

export const subjectResolve = defineCommand({
  name: "subject.resolve",
  description:
    "Finds a stable reference by current name, or follows a reference by ID after a rename. Give kind and either name or id. A notebook has the kind analysis. Use the app or notebook slug, full Cube member name, configured source (such as klaviyo, bigquery.vendor or pipe.helpdesk), email, group name, or workspace for the workspace. A missing, uninitialized, ambiguous or inaccessible subject is not found.",
  example: { kind: "app", name: "weekly-sales" },
  input: Type.Union([SubjectRef, SubjectName]),
  output: ResolvedSubject,
  effects: "read",
  role: "viewer",
  mcp: "analyst",
  run: async (lookup, context) => {
    const result = await resolveSubject(context, lookup);
    if (result === undefined) {
      throw new CommandError("not_found", "No accessible subject has that reference.");
    }
    context.activityTarget?.({
      subject: { kind: result.kind, id: result.id },
      revision: result.revision,
    });
    return { result };
  },
});

export const subjectInitialize = defineCommand({
  name: "subject.initialize",
  description:
    "Assigns missing stable IDs to existing workspace objects in one change, for admins. Run once when upgrading a workspace. Keeps existing IDs and never links earlier activity by name. A damaged ID stops it before anything changes, and it never chooses between two.",
  input: NOTHING,
  output: Type.Object({ changed: Type.Boolean() }, strict),
  effects: "write",
  role: "viewer",
  admin: true,
  agent: false,
  mcp: false,
  webSession: true,
  run: async (_input, context) =>
    withRepoChange(context, async (change) => {
      const viewer = await currentViewer(context);
      if (!viewer.person.admin) {
        throw new CommandError("forbidden", "Only an admin can initialize workspace identities.");
      }
      const [apps, { model, unreadable }, clientYaml, entries] = await Promise.all([
        storedAppIds(viewer.repoDir),
        readableModel(viewer.repoDir),
        readClientYaml(viewer),
        appSubjects(viewer),
      ]);
      const validates = builds(viewer.person);
      const open = new Set(
        entries.filter(({ visible }) => visible).map(({ name }) => subjectFile(name)),
      );
      refuseDamagedIds(
        [...apps, ...storedMemberIds(model), ...storedSourceIds(clientYaml ?? "")],
        unreadable,
        { sees: (file) => validates || open.has(file), validates },
      );
      const changes = await Promise.all([
        prepareAccessSubjects(viewer),
        prepareAppSubjects(viewer),
        prepareMemberSubjects(viewer),
        prepareSourceSubjects(viewer),
      ]);
      const [first, ...also] = changes.flat();
      if (!first) {
        return { result: { changed: false } };
      }
      return change(first.file, () => ({
        text: first.text,
        also,
        requireClean: true,
        preserveMemberIds: true,
        message: "Assign stable subject IDs",
        result: { result: { changed: true } },
      }));
    }),
});
