// The wording the Cube model gives a measure or dimension, as Cube's /meta reports it
// (concept/metrics.md). discover and metric.list both read definitions through here.
import Type from "typebox";
import { Compile } from "typebox/compile";
import type { Meta } from "./client.ts";
import { Better } from "./schema.ts";
import { isIconName } from "@dipper/contracts";

/** A measure or dimension in Cube's /meta. */
export type MetaMember = Meta["cubes"][number]["dimensions"][number];

/** The wording in a member's meta. People write it by hand, so a part with a typo is skipped. */
export interface Wording {
  /** Other words people use for it. */
  readonly aliases?: string[];
  /** A Lucide icon's name, such as circle-dollar-sign. */
  readonly icon?: string;
  readonly better?: Better;
  /** One line a cube adds under the definition. */
  readonly nuance?: string;
  /** The metric this measure is a target for, such as sales.net_revenue. */
  readonly targetFor?: string;
  /** Hidden by default from browsing and discovery, while still queryable by apps and queries. */
  readonly unlisted?: true;
  /** The metric this measure holds the same number as, such as sales.net_revenue. */
  readonly copyOf?: string;
}

// The catalog checks these fields on every measure and dimension. Check them independently
// so a typo in one doesn't hide the others.
const validFields = Compile(Type.Record(Type.String(), Type.Unknown()));
const validAliases = Compile(Type.Array(Type.String()));
const validDirection = Compile(Better);

/** The member's own title, as the app screens show it, not the one Cube prefixes with the cube's. */
export function titleOf(member: MetaMember): string {
  const { name, title = name, shortTitle = title } = member;
  return shortTitle;
}

/** The member's named format, such as percent or currency. */
export const formatOf = ({ format }: MetaMember): string | undefined =>
  typeof format === "string" ? format : undefined;

/** The member as a list names it. */
export function titledMember(member: MetaMember): {
  name: string;
  title: string;
  description?: string;
} {
  const { name, description } = member;
  return { name, title: titleOf(member), ...(description === undefined ? {} : { description }) };
}

/** Reads the wording in a member's meta. Never the agent's note, which only the agent reads. */
export function wordingOf(meta: unknown): Wording {
  const fields = validFields.Check(meta) ? meta : {};
  const { aliases, better } = fields;
  const icon = textOf(fields["icon"]);
  const nuance = textOf(fields["nuance"]);
  const targetFor = textOf(fields["target_for"]);
  const unlisted = fields["unlisted"] === true;
  const copyOf = textOf(fields["copy_of"]);
  return {
    ...(validAliases.Check(aliases) ? { aliases } : {}),
    ...(icon !== undefined && isIconName(icon) ? { icon } : {}),
    ...(validDirection.Check(better) ? { better } : {}),
    ...(nuance === undefined ? {} : { nuance }),
    ...(targetFor === undefined ? {} : { targetFor }),
    ...(unlisted ? { unlisted: true } : {}),
    ...(copyOf === undefined ? {} : { copyOf }),
  };
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}
