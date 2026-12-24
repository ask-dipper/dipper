// How often a load's schedule runs, as load.cadence.preview and load.cadence.set describe a change
// to it (concept/data-stack.md#changing-how-often-a-load-runs). The web app reads these too.
import Type, { type Static } from "typebox";
import { Load } from "./runner.ts";

/**
 * A cadence in words, such as Hourly or Every 30 minutes. Dipper Connectors lists the cadences and may add
 * one, so the words come from the cadence's own name and need no list here to keep up.
 */
export function cadenceInWords(cadence: string): string {
  const words = cadence.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The minutes between runs of a cadence named for them, such as 30 for every_30_minutes. */
export function minutesBetween(cadence: string): number | undefined {
  const minutes = /^every_(\d+)_minutes$/u.exec(cadence)?.[1];
  return minutes === undefined ? undefined : Number(minutes);
}

/** The minutes between runs of the cadences not named for them. */
const NAMED: Readonly<Record<string, number>> = { hourly: 60, daily: 1440, weekly: 10080 };

/** The minutes between runs of any cadence, or undefined for one Dipper doesn't know. */
export function intervalOf(cadence: string): number | undefined {
  return minutesBetween(cadence) ?? NAMED[cadence];
}

/** What Dipper says of one cadence a standard-library source allows. */
export type CadenceAdvice = "recommended" | "can_overlap";

/** The slowest cadence Dipper recommends where a source's lane allows a faster one. */
const STEADY = "hourly";

/**
 * What Dipper says of a cadence, given the cadences its source's lane allows, fastest first
 * (concept/data-stack.md#changing-how-often-a-load-runs). It recommends the lane's fastest
 * cadence, or hourly where the lane allows faster, and says a faster one's runs can overlap: a run
 * may still be going when the next is due. A slower cadence gets no word.
 */
export function cadenceAdvice(
  allowed: readonly string[],
  cadence: string,
): CadenceAdvice | undefined {
  const recommended = allowed.includes(STEADY) ? allowed.indexOf(STEADY) : 0;
  const at = allowed.indexOf(cadence);
  if (at < 0 || at > recommended) {
    return undefined;
  }
  return at === recommended ? "recommended" : "can_overlap";
}

export const CadenceChange = Type.Object({
  recommended: Type.Optional(
    Type.String({ description: "The recommended cadence for a library source." }),
  ),
  canOverlap: Type.Optional(
    Type.Boolean({
      description:
        "At this speed, runs can overlap. Warn before asking for confirmation when true.",
    }),
  ),
  setting: Type.String({ description: "Where client.yaml sets it." }),
  from: Type.String({ description: "The cadence client.yaml gives it now." }),
  to: Type.String({ description: "The cadence it would run at." }),
  inWords: Type.String({ description: "The change in words, such as Hourly to Daily." }),
  allowed: Type.Array(Type.String(), {
    description: "Every cadence it may run at, fastest first.",
  }),
});
export type CadenceChange = Static<typeof CadenceChange>;

/** What load.cadence.set answers: the change, and the load as Dagster now has it. */
export const CadenceSet = Type.Object({ change: CadenceChange, load: Load });

/** What load.cadence.preview and load.cadence.set take. */
export const CadenceInput = Type.Object(
  {
    load: Type.String({ description: "The load's name, as load.list gives it." }),
    schedule: Type.String({
      description: "The schedule's name, as load.list gives it. Its cadence must be set.",
    }),
    cadence: Type.String({
      description: "How often it should run: one of the schedule's cadence.allowed, such as daily.",
    }),
  },
  { additionalProperties: false },
);
export type CadenceInput = Static<typeof CadenceInput>;
