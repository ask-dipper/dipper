// Resolves references in a metric, segment, or dimension draft against open metric and dimension
// drafts, laying their planned files over the live model so interdependent drafts can be created
// and previewed before publishing together.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { findCube, readModel, type Located } from "../model/model.ts";

export const DraftRef = Type.Object({
  kind: Type.Enum(["metric", "dimension"]),
  name: Type.String(),
});
export type DraftRef = Static<typeof DraftRef>;

export interface PlanState {
  readonly edits: Map<string, string>;
  readonly visiting: Set<string>;
}

interface ResolvedDraft {
  readonly kind: "metric" | "dimension";
  readonly file: string;
  readonly text: string;
  readonly reliesOn: readonly DraftRef[];
}

export type DraftResolver = (
  memberName: string,
  state: PlanState,
) => Promise<ResolvedDraft | undefined>;

export interface PlanOptions {
  readonly edits?: Map<string, string>;
  readonly visiting?: Set<string>;
  readonly resolveDraft?: DraftResolver;
}

interface OverlayInput {
  readonly context: Context;
  readonly cubeName: string;
  readonly self: string;
  readonly refs: readonly string[];
  readonly copyOf?: string | undefined;
  readonly options?: PlanOptions | undefined;
}

export interface Overlaid {
  readonly model: Located[];
  readonly home: Located;
  readonly reliesOn: DraftRef[];
  readonly beside: DraftFile[];
}

function hasMember(model: readonly Located[], cubeName: string, memberName: string): boolean {
  const found = model.find(({ cube }) => cube.name === cubeName);
  if (found === undefined) {
    return false;
  }
  return [...(found.cube.measures ?? []), ...(found.cube.dimensions ?? [])].some(
    (member) => member.name === memberName,
  );
}

function refTargets(
  home: Located,
  refs: readonly string[],
  copyOf: string | undefined,
): { cubeName: string; memberName: string }[] {
  const joined = new Set([home.cube.name, ...(home.cube.joins ?? []).map((join) => join.name)]);
  const targets = refs.flatMap((ref) => {
    const [first = "", second] = ref.split(".");
    const cubeName = second === undefined ? home.cube.name : first;
    const memberName = second ?? first;
    return joined.has(cubeName) ? [{ cubeName, memberName }] : [];
  });
  if (copyOf !== undefined) {
    const [cubeName = "", memberName = ""] = copyOf.split(".");
    if (cubeName !== "" && memberName !== "") {
      targets.push({ cubeName, memberName });
    }
  }
  return targets;
}

function pushUnique(list: DraftRef[], ref: DraftRef): void {
  if (!list.some((each) => each.kind === ref.kind && each.name === ref.name)) {
    list.push(ref);
  }
}

async function resolveMissingTargets(
  context: Context,
  cubeName: string,
  self: string,
  targets: readonly { cubeName: string; memberName: string }[],
  state: PlanState,
  resolveDraft: DraftResolver,
  initial: { model: Located[]; home: Located },
): Promise<{ model: Located[]; home: Located; reliesOn: DraftRef[] }> {
  let { model, home } = initial;
  const reliesOn: DraftRef[] = [];
  for (const target of targets) {
    const fullName = `${target.cubeName}.${target.memberName}`;
    if (fullName === self || hasMember(model, target.cubeName, target.memberName)) {
      continue;
    }
    if (state.visiting.has(fullName)) {
      throw new CommandError("invalid_input", `Drafts form a cycle through ${fullName}.`);
    }
    const resolved = await resolveDraft(fullName, state);
    if (resolved === undefined) {
      continue;
    }
    state.edits.set(resolved.file, resolved.text);
    for (const dep of resolved.reliesOn) {
      pushUnique(reliesOn, dep);
    }
    pushUnique(reliesOn, { kind: resolved.kind, name: fullName });
    model = await readModel(context.repoDir, state.edits);
    home = findCube(model, cubeName);
  }
  return { model, home, reliesOn };
}

/**
 * Reads the live model with any existing `edits` applied, then resolves any referenced member
 * missing from the model against open drafts via `resolveDraft`.
 */
export async function overlayModel({
  context,
  cubeName,
  self,
  refs,
  copyOf,
  options,
}: OverlayInput): Promise<Overlaid> {
  const edits = options?.edits ?? new Map<string, string>();
  const visiting = options?.visiting ?? new Set<string>();
  let model = await readModel(context.repoDir, edits);
  let home = findCube(model, cubeName);
  let reliesOn: DraftRef[] = [];

  if (options?.resolveDraft !== undefined) {
    visiting.add(self);
    try {
      const resolved = await resolveMissingTargets(
        context,
        cubeName,
        self,
        refTargets(home, refs, copyOf),
        { edits, visiting },
        options.resolveDraft,
        { model, home },
      );
      ({ model, home, reliesOn } = resolved);
    } finally {
      visiting.delete(self);
    }
  }

  const beside = [...edits.entries()]
    .filter(([file]) => file !== home.file)
    .map(([file, text]) => ({ file, text }));

  return { model, home, reliesOn, beside };
}
