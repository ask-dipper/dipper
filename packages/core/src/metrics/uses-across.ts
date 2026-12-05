// What reads both sides of a join together (concept/metrics.md#joining-cubes): one query that
// names a member of a cube on each side, in an app, a hub, a draft, or an alert, and a metric
// whose SQL names the other side in braces. Two queries that each stay on one side don't count.
import { parse } from "yaml";
import type { Context } from "../command.ts";
import { membersOf, type Located } from "../model/model.ts";
import { CommandError } from "../errors.ts";
import { filesNaming } from "./uses.ts";

/** The keys a query holds its members under. */
const QUERY_KEYS = ["measures", "dimensions", "segments"];

/** Whether the value holds one query that the test passes. */
function holds(value: unknown, both: RegExp): boolean {
  if (Array.isArray(value)) {
    return value.some((each) => holds(each, both));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const isQuery = QUERY_KEYS.some((key) => key in value);
  return (
    (isQuery && both.test(JSON.stringify(value))) ||
    Object.values(value).some((each: unknown) => holds(each, both))
  );
}

/** A file's YAML, or its text where it doesn't read as YAML, so it is searched whole. */
function read(text: string): unknown {
  try {
    const value: unknown = parse(text);
    return value;
  } catch (error) {
    if (error instanceof Error) {
      return { measures: text };
    }
    throw error;
  }
}

/** "the app sales" for apps/sales/app.yaml, and "the hub team" for hubs/team.yaml. */
function named(file: string): string | undefined {
  const [folder, id = ""] = file.split("/");
  const noun = folder === "apps" ? "app" : folder === "hubs" ? "hub" : undefined;
  return noun === undefined ? undefined : `the ${noun} ${id.replace(/\.ya?ml$/, "")}`;
}

/** What Dipper keeps outside the repo that holds such a query: drafts and alerts. */
async function inStores(context: Context, both: RegExp): Promise<string[]> {
  const apps = (await context.drafts?.list()) ?? [];
  const alerts = (await context.alerts?.list()) ?? [];
  return [
    ...apps.filter((each) => holds(each, both)).map(({ app }) => `the draft of the app ${app}`),
    ...alerts
      .filter((each) => holds(each, both))
      .map(({ name, owner }) => `${owner}'s alert "${name}"`),
  ];
}

/** The cubes that reach the cube through joins, or that the cube reaches, itself among them. */
export function reach(model: readonly Located[], from: string, way: "to" | "from"): string[] {
  const seen = new Set([from]);
  for (const name of seen) {
    for (const { cube } of model) {
      const joins = (cube.joins ?? []).map((join) => join.name);
      if (way === "from" && cube.name === name) {
        joins.forEach((joined) => seen.add(joined));
      }
      if (way === "to" && joins.includes(name)) {
        seen.add(cube.name);
      }
    }
  }
  return [...seen];
}

export async function refuseUsedJoin(
  context: Context,
  model: readonly Located[],
  name: string,
  to: string,
): Promise<void> {
  const uses = await usesOfBoth(context, model, {
    left: reach(model, name, "to"),
    right: reach(model, to, "from"),
  });
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `The join from ${name} to ${to} is used by ${uses.join(", ")}, which read both sides of it together. A join can be removed only while nothing does, so nothing that reads it breaks. Take it out of those first.`,
    );
  }
}

/** Everything that reads a member of a cube on each side at once, in words a person can act on. */
export async function usesOfBoth(
  context: Context,
  model: readonly Located[],
  sides: { readonly left: readonly string[]; readonly right: readonly string[] },
): Promise<string[]> {
  const { left, right } = sides;
  const any = (cubes: readonly string[]): string =>
    String.raw`(?<![\w.])(?:${cubes.join("|")})\.[a-z]`;
  const both = new RegExp(String.raw`^(?=[\s\S]*${any(left)})(?=[\s\S]*${any(right)})`);
  const reaches = new RegExp(String.raw`\{(?:${right.join("|")})[.}]`);
  const rightPattern = new RegExp(any(right));
  const files = await filesNaming(context.repoDir, (text) => rightPattern.test(text));
  const inRepo = files.flatMap(({ file, text }) => {
    const name = named(file);
    return name !== undefined && holds(read(text), both) ? [name] : [];
  });
  const built = model.flatMap(({ cube }) =>
    left.includes(cube.name)
      ? membersOf(cube)
          .filter(({ sql = "", filters = [] }) =>
            [sql, ...filters.map((filter) => filter.sql)].some((text) => reaches.test(text)),
          )
          .map((member) => `${cube.name}.${member.name}`)
      : [],
  );
  return [...new Set(inRepo), ...built, ...(await inStores(context, both))];
}
