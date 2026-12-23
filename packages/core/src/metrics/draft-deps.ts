// Resolves references in a metric, segment, or dimension draft against open metric and dimension
// drafts, laying their planned files over the live model so interdependent drafts can be created
// and previewed before publishing together.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { findCube, readModel, type Located, type ModelCube } from "../model/model.ts";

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

interface Overlaid {
  readonly model: Located[];
  readonly home: Located;
  readonly reliesOn: DraftRef[];
  readonly beside: DraftFile[];
}

interface Target {
  readonly cubeName: string;
  readonly memberName: string;
}

function hasMember(model: readonly Located[], { cubeName, memberName }: Target): boolean {
  const { measures = [], dimensions = [] } =
    model.find(({ cube }) => cube.name === cubeName)?.cube ?? {};
  return [...measures, ...dimensions].some(({ name }) => name === memberName);
}

/** The member a `{ref}` names, in the home cube unless it says one, and whether home joins that. */
export function targetIn(home: ModelCube, ref: string): Target & { readonly joined: boolean } {
  const [first = "", second] = ref.split(".");
  const cubeName = second === undefined ? home.name : first;
  return {
    cubeName,
    memberName: second ?? first,
    joined: cubeName === home.name || (home.joins ?? []).some((join) => join.name === cubeName),
  };
}

function targetsOf(home: ModelCube, refs: readonly string[], copyOf: string | undefined): Target[] {
  const [cubeName = "", memberName = ""] = copyOf?.split(".") ?? [];
  return [
    ...refs.map((ref) => targetIn(home, ref)).filter(({ joined }) => joined),
    ...(cubeName !== "" && memberName !== "" ? [{ cubeName, memberName }] : []),
  ];
}

function pushUnique(list: DraftRef[], ref: DraftRef): void {
  if (!list.some((each) => each.kind === ref.kind && each.name === ref.name)) {
    list.push(ref);
  }
}

/** The open draft of the member, planned. Throws when the member is already being planned. */
async function openDraftOf(
  name: string,
  state: PlanState,
  resolveDraft?: DraftResolver,
): Promise<ResolvedDraft | undefined> {
  if (state.visiting.has(name)) {
    throw new CommandError("invalid_input", `Drafts form a cycle through ${name}.`);
  }
  return resolveDraft?.(name, state);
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
  const {
    edits = new Map<string, string>(),
    visiting = new Set<string>(),
    resolveDraft,
  } = options ?? {};
  let model = await readModel(context.repoDir, edits);
  let home = findCube(model, cubeName);
  const reliesOn: DraftRef[] = [];
  const targets = resolveDraft === undefined ? [] : targetsOf(home.cube, refs, copyOf);

  visiting.add(self);
  try {
    for (const target of targets) {
      const name = `${target.cubeName}.${target.memberName}`;
      if (name === self || hasMember(model, target)) {
        continue;
      }
      const resolved = await openDraftOf(name, { edits, visiting }, resolveDraft);
      if (resolved === undefined) {
        continue;
      }
      edits.set(resolved.file, resolved.text);
      for (const dep of [...resolved.reliesOn, { kind: resolved.kind, name }]) {
        pushUnique(reliesOn, dep);
      }
      model = await readModel(context.repoDir, edits);
      home = findCube(model, cubeName);
    }
  } finally {
    visiting.delete(self);
  }

  const beside = [...edits]
    .filter(([file]) => file !== home.file)
    .map(([file, text]) => ({ file, text }));
  return { model, home, reliesOn, beside };
}
