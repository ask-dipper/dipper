// The smallest size each kind of component can be drawn at (concept/apps.md#layout): a width in
// columns and a height in rows, which each kind's file in kinds/ gives. An edit that would leave a
// component smaller is refused (ops/apply.ts), and the page's resize handles stop there.
import { KINDS } from "./kinds/index.ts";
import { sparklineSource, TRENDED_KPI } from "./kinds/kpi.ts";
import type { Size } from "./kinds/parts.ts";
import { COLUMNS } from "./placement.ts";
import type { App, Component } from "./schema.ts";

export type { Size } from "./kinds/parts.ts";

type Kind = Component["type"];

const isKind = (name: string): name is Kind => Object.hasOwn(KINDS, name);

/** Every kind of component, in the order kinds/ lists them: the one list of kinds. */
export const COMPONENT_TYPES: readonly Kind[] = Object.keys(KINDS).filter(isKind);

/** The smallest a component of this kind can be drawn. */
export const smallestSize = (type: Kind): Size => KINDS[type].smallest;

/** The size a new component of this kind gets when none is given: a KPI a third of the width. */
const usualSize = (type: Kind): Size => KINDS[type].usual ?? { w: COLUMNS, h: 22 };

/** The size this new component gets when none is given: taller for a KPI with a sparkline. */
export const usualSizeOf = (component: Component): Size =>
  sparklineSource(component) === undefined ? usualSize(component.type) : TRENDED_KPI;

/** One way a component is smaller than it can be drawn at, with the op that fixes it. */
interface SizeProblem {
  readonly id: string;
  readonly type: Kind;
  /** w for the width in columns, h for the height in rows. */
  readonly dimension: "w" | "h";
  /** The size the component has. */
  readonly supplied: number;
  /** The smallest its kind is drawn at. */
  readonly minimum: number;
  /** The op that makes it large enough. */
  readonly fix: {
    readonly op: "layout.resize";
    readonly id: string;
    readonly w?: number;
    readonly h?: number;
  };
}

/** The sentence that says what is too small, and how to fix it. */
function describeSizeProblem({ id, dimension, supplied, minimum }: SizeProblem): string {
  const has = dimension === "w" ? `${String(supplied)} wide` : `${String(supplied)} high`;
  const needs = dimension === "w" ? "a w" : "an h";
  return `${id} is ${has}, and needs ${needs} of at least ${String(minimum)}: set it with { op: layout.resize, id: ${id}, ${dimension}: ${String(minimum)} }.`;
}

/** What the size check reads of a component: its id, its kind, and its size. */
interface Placed {
  readonly id: string;
  readonly type: Kind;
  readonly at?: Size | undefined;
}

/** Every component narrower or shorter than its kind can be drawn at. */
function sizeProblemsOf(layout: App["layout"] | readonly Placed[]): SizeProblem[] {
  const components = Array.isArray(layout) ? layout : [];
  return components.flatMap(({ id, type, at }): SizeProblem[] => {
    if (at === undefined) {
      return [];
    }
    const least = smallestSize(type);
    return (["w", "h"] as const)
      .filter((dimension) => at[dimension] < least[dimension])
      .map((dimension) => ({
        id,
        type,
        dimension,
        supplied: at[dimension],
        minimum: least[dimension],
        fix:
          dimension === "w"
            ? { op: "layout.resize", id, w: least.w }
            : { op: "layout.resize", id, h: least.h },
      }));
  });
}

/**
 * What a change left too small that wasn't before, or made smaller still. An app that was
 * already too small somewhere can still be edited, and made larger a step at a time.
 */
export function shrunkTooFar(before: App["layout"], after: App["layout"]): string[] {
  const key = ({ id, dimension }: SizeProblem): string => `${dimension} ${id}`;
  const had = new Map(sizeProblemsOf(before).map((problem) => [key(problem), problem.supplied]));
  return sizeProblemsOf(after)
    .filter((problem) => problem.supplied < (had.get(key(problem)) ?? Infinity))
    .map(describeSizeProblem);
}

const cross = ({ w, h }: Size): string => `${String(w)} × ${String(h)}`;

/** The kinds that share each size, such as "line, bar, table 3 × 12", in the order kinds/ lists them. */
function bySize(sizeOf: (type: Kind) => Size): string {
  const groups = new Map<string, Kind[]>();
  for (const type of COMPONENT_TYPES) {
    const size = cross(sizeOf(type));
    groups.set(size, [...(groups.get(size) ?? []), type]);
  }
  return [...groups].map(([size, types]) => `${types.join(", ")} ${size}`).join("; ");
}

/**
 * The smallest and usual size of every kind as the op schemas say them, from the same facts the
 * layout check uses, so an edit can be sized right before it is sent.
 */
export const SIZE_GUIDE = `Sizes are w × h, in columns and rows. The smallest each type is drawn at, which an edit can't go below: ${bySize(smallestSize)}. Left out, a new one's size is: ${bySize(usualSize)}.`;
