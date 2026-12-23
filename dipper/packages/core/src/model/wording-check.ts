// Check titles and aliases against the whole model, including groups the author can't see.
// A title belongs to one metric or segment of its kind. A shared alias is worth a warning
// (concept/metrics.md#metrics).
import type { Context } from "../command.ts";
import { loadMeta } from "../cube/client.ts";
import { definitionsOf, type Definition } from "../cube/definitions.ts";
import { modelGroups } from "../cube/request.ts";
import { CommandError } from "../errors.ts";
import { namesByPhrase, namesOf, phraseOf, type Named } from "./match-names.ts";

type Worded = Pick<Named, "name" | "title" | "aliases">;
type Kind = "measure" | "segment";

/** Read all groups once even when a new cube has several metrics. */
async function allMembers(context: Context): Promise<Definition[]> {
  const groups = await modelGroups(context.repoDir);
  return definitionsOf(await loadMeta(context.cube, groups, context.signal));
}

/** One warning per proposed name. A change to a member never counts that member against itself. */
function sharedNames(
  byPhrase: ReturnType<typeof namesByPhrase>,
  self: string,
  names: readonly string[],
): string[] {
  return names.flatMap((name) => {
    const others = (byPhrase.get(phraseOf(name)) ?? []).filter((other) => other !== self);
    return others.length === 0
      ? []
      : [
          `"${name}" also names ${others.join(", ")}, so the agent will ask which one a question means.`,
        ];
  });
}

/** Check every proposed title against the published titles, and every name against all aliases too. */
function checkNames(
  model: readonly Definition[],
  members: readonly Worded[],
  kind: Kind,
): string[] {
  const byTitle = Map.groupBy(model, (member) => phraseOf(member.title));
  const byPhrase = namesByPhrase(model);
  return members.flatMap((member) => {
    const same = byTitle
      .get(phraseOf(member.title))
      ?.find((other) => other.kind === kind && other.name !== member.name);
    if (same !== undefined) {
      const one = kind === "measure" ? "metric" : kind;
      throw new CommandError(
        "conflict",
        `${same.name} is already titled "${same.title}". A title names one ${one}. Pick another.`,
      );
    }
    return sharedNames(byPhrase, member.name, namesOf(member));
  });
}

/** Warnings for a draft's metrics or segments, in draft order. */
export async function wordingWarnings(
  context: Context,
  members: readonly Worded[],
  kind: Kind = "measure",
): Promise<string[]> {
  return members.length === 0 ? [] : checkNames(await allMembers(context), members, kind);
}

function checkAliases(
  model: readonly Definition[],
  { name, aliases = [] }: Pick<Worded, "name" | "aliases">,
): string[] {
  return aliases.length === 0 ? [] : sharedNames(namesByPhrase(model), name, aliases);
}

/** Dimensions can share a title across cubes, so only their aliases need checking. */
export async function aliasWarnings(
  context: Context,
  dimension: { readonly name: string; readonly aliases: readonly string[] },
): Promise<string[]> {
  return checkAliases(await allMembers(context), dimension);
}

/** A metric that already shares its title can still be unlisted if the title stays as it was. */
export async function rewordingWarnings(context: Context, metric: Worded): Promise<string[]> {
  const model = await allMembers(context);
  const was = model.find(({ name }) => name === metric.name)?.title;
  return was === metric.title
    ? checkAliases(model, metric)
    : checkNames(model, [metric], "measure");
}
