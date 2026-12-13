// A copy starts as a private draft under the new owner's name.
import { stringify } from "yaml";
import type { Context } from "../../command.ts";
import { openApp } from "../files.ts";
import { requireDashboard } from "../workbook.ts";
import { createAppDraft } from "./draft.ts";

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
  await createAppDraft(context, id, async () => {
    const source = await openApp(context, from);
    requireDashboard(source);
    const {
      access: _access,
      owner: _owner,
      locked: _locked,
      archived: _archived,
      ...content
    } = source;
    return stringify({ ...content, id, title, owner: context.person.email }, { lineWidth: 100 });
  });
}
