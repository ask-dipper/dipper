// The numbers a cube's draft moves (concept/metrics.md#changing-the-model): what the draft changes
// or reaches (edit-moves.ts), as the live model has it and as the draft makes it, over the same
// periods. Cube runs both with the person's own groups, so a preview shows nobody data their
// groups can't query. What has no numbers is said, with why.
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers, type CubeConnection, type Members } from "../cube/client.ts";
import { CommandError } from "../errors.ts";
import { previewNumbers, type Numbers } from "../metrics/preview.ts";
import { withSavedDraft } from "../model/cube-draft.ts";
import type { Move } from "./edit-moves.ts";
import type { CubeEditPlan } from "./edit-plan.ts";
import type { ChangedNumbers, CubeEditPreviewResult } from "./edit-told.ts";

/** The model as published, or as the draft makes it: how it is asked, and what the person may query. */
interface Version {
  readonly side: "before" | "after";
  readonly words: string;
  readonly cube: CubeConnection;
  readonly visible: Members;
}

type Ran = Partial<Pick<Numbers, "days" | "months">> & {
  readonly shown: ChangedNumbers["before"];
  readonly why?: string;
};

/** The numbers in this version of the model, or why Cube has none. */
async function run(context: Context, move: Move, { side, words, cube }: Version): Promise<Ran> {
  const { metrics, segment, dates } = move;
  try {
    const { total, byMonth, ...periods } = await previewNumbers(
      context,
      cube,
      { metrics, ...(segment === undefined ? {} : { segments: [segment] }) },
      dates[side],
    );
    return { ...periods, shown: total && { total, byMonth } };
  } catch (error) {
    if (error instanceof CommandError) {
      const what = [...(segment === undefined ? [] : [segment]), ...metrics].join(", ");
      return { shown: null, why: `Cube couldn't run ${what} ${words}. ${error.message}` };
    }
    throw error;
  }
}

/** The versions of the model a move is in: a new metric isn't in the published one. */
function versionsOf({ change }: Move, now: Version, drafted: Version): Version[] {
  if (change === "added") {
    return [drafted];
  }
  return change === "removed" ? [now] : [drafted, now];
}

/** Say exactly which version the viewer cannot query. */
function unavailable(names: readonly string[], versions: readonly Version[]): string[] {
  return versions.flatMap(({ visible, words }) => {
    const hidden = names.filter((name) => !visible.has(name));
    return hidden.length === 0 ? [] : [`You can't query ${hidden.join(", ")} ${words}.`];
  });
}

/** The move with only the metrics the person can query in each version, and why any is left out. */
function seenOf(move: Move, versions: readonly Version[]): { seen?: Move; without: string[] } {
  const { metrics, segment, cube } = move;
  const where = versions.map(({ words }) => words).join(" and ");
  const open = metrics.filter((name) => versions.every(({ visible }) => visible.has(name)));
  if (segment === undefined) {
    return {
      ...(open.length === 0 ? {} : { seen: { ...move, metrics: open } }),
      without: unavailable(metrics, versions),
    };
  }
  const hidden = unavailable([segment], versions);
  if (hidden.length > 0) {
    return { without: hidden };
  }
  const [first] = open;
  return first === undefined
    ? { without: [`No metric on ${cube} is available ${where} to show the effect of ${segment}.`] }
    : { seen: { ...move, metrics: [first] }, without: [] };
}

const NOTHING_MOVES =
  "No metric or segment calculation changed, so there are no numbers to compare.";

/** One move as the preview tells it, or only why it has no numbers. */
async function toldOf(
  context: Context,
  move: Move,
  versions: readonly Version[],
): Promise<{ told?: ChangedNumbers; without: string[] }> {
  const { seen, without } = seenOf(move, versions);
  if (seen === undefined) {
    return { without };
  }
  const shown: Pick<ChangedNumbers, "before" | "after"> = { before: null, after: null };
  let periods: Pick<ChangedNumbers, "days" | "months"> = {};
  for (const version of versions) {
    const { shown: result, why, ...span } = await run(context, seen, version);
    if (why !== undefined) {
      without.push(why);
    }
    if (result !== null) {
      shown[version.side] = result;
      periods = span;
    }
  }
  if (shown.before === null && shown.after === null) {
    return { without };
  }
  const { dates: _dates, ...named } = seen;
  return { told: { ...named, ...periods, ...shown }, without };
}

/** What Cube has for each move, one after another, so it is asked for one cube's numbers at a time. */
async function ranMoves(
  context: Context,
  plan: CubeEditPlan,
  moves: readonly Move[],
): Promise<{ numbers: ChangedNumbers[]; without: string[] }> {
  if (moves.length === 0) {
    return { numbers: [], without: [] };
  }
  const groups = policyNamesOf(context.person);
  const versionOf = async (
    side: Version["side"],
    cube: CubeConnection,
    words: string,
  ): Promise<Version> => ({ side, cube, words, visible: await loadMembers(cube, groups) });
  const now = await versionOf("before", context.cube, "as published");
  return withSavedDraft(context, [plan], async (cube) => {
    const drafted = await versionOf("after", cube, "as drafted");
    const numbers: ChangedNumbers[] = [];
    const without: string[] = [];
    for (const move of moves) {
      const ran = await toldOf(context, move, versionsOf(move, now, drafted));
      if (ran.told !== undefined) {
        numbers.push(ran.told);
      }
      without.push(...ran.without);
    }
    return { numbers, without };
  });
}

/** What the draft moves before and after, and why the rest of what it changes has no numbers. */
export async function editNumbers(
  context: Context,
  plan: CubeEditPlan,
): Promise<Pick<CubeEditPreviewResult, "numbers" | "noNumbers">> {
  const preview = plan.previewMoves();
  const { numbers, without } = await ranMoves(context, plan, preview.moves);
  const noNumbers = [...without, ...preview.without];
  return {
    numbers,
    noNumbers: numbers.length + noNumbers.length === 0 ? [NOTHING_MOVES] : noNumbers,
  };
}
