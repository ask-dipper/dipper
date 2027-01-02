// A copy starts as a private draft under the new owner's name. A deck's is saved live (live-deck.ts).
import { stringify } from "yaml";
import type { Context } from "../../command.ts";
import { openApp } from "../files.ts";
import { mustReadCode } from "../permissions.ts";
import { requireDashboard } from "../workbook.ts";
import { appCodeIn, filesIn, folderIn } from "../components/code.ts";
import { readCode } from "../components/files.ts";
import { createAppDraft, entriesOf } from "./draft.ts";
import type { DraftEntry } from "./schema.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";

interface Copy {
  readonly from: string;
  readonly app: string;
  readonly title: string;
}

/** Copies the published definition, leaving sharing, ownership, and archive state behind. */
export async function copyAppDraft(
  context: Context,
  { from, app: id, title }: Copy,
): Promise<void> {
  await createAppDraft(
    context,
    id,
    async () => {
      const source = await openApp(context, from);
      requireDashboard(source);
      mustReadCode(source, context.person);
      const {
        access: _access,
        owner: _owner,
        locked: _locked,
        archived: _archived,
        ...content
      } = source;
      return stringify(
        { ...content, id, title, owner: context.person.email },
        { ...WRITTEN_OUT, lineWidth: 100 },
      );
    },
    async () => copiedCode(context, from),
  );
}

/** The code of the app's components, as the first changes of its copy. */
async function copiedCode(context: Context, from: string): Promise<DraftEntry[]> {
  const files = await readCode(context.repoDir, from);
  const folders = new Set(
    Object.keys(files).flatMap((path) => (path.startsWith("components/") ? folderIn(path) : [])),
  );
  const shared = appCodeIn(files);
  return entriesOf(context, [
    ...[...folders].map((name) => ({
      op: "component.code" as const,
      name,
      files: filesIn(files, name),
    })),
    ...(Object.keys(shared).length === 0 ? [] : [{ op: "app.code" as const, files: shared }]),
  ]);
}
