// Resolve only through the owning domain, using today's access even for an old reference.
// A lookup never writes, and a missing ID never falls back to a name.
import Type from "typebox";
import { builds } from "../access/access.ts";
import { currentViewer, prepareAccessSubjects } from "../access/subjects.ts";
import { appSubjects, prepareAppSubjects, storedAppIds, subjectFile } from "../apps/subjects.ts";
import {
  ResolvedSubject,
  subjectResolver,
  subjectsFor,
  type SubjectResolver,
} from "../apps/subject-directory.ts";
import { type Context, defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { withRepoChange } from "../model/change-repo.ts";
import { readableModel } from "../model/model.ts";
import { prepareMemberSubjects, storedMemberIds } from "../model/subjects.ts";
import { SubjectKind, SubjectRef, type SubjectLookup } from "../repo/subject.ts";
import { prepareSourceSubjects } from "../pipes/subjects.ts";
import { refuseDamagedIds } from "../repo/subject-check.ts";
import { storedSourceIds } from "../sources/subjects.ts";
import { NOTHING, strict } from "../strict.ts";

export { ResolvedSubject, subjectResolver, subjectsFor, type SubjectResolver };

/** A stored link is always a SubjectRef. Only the initial acquisition can use a name. */
export async function resolveSubject(
  context: Context,
  lookup: SubjectLookup,
): Promise<Awaited<ReturnType<SubjectResolver>>> {
  return (await subjectResolver(context))(lookup);
}

export const SubjectName = Type.Object(
  { kind: SubjectKind, name: Type.String({ minLength: 1, maxLength: 320 }) },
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
