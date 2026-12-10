// How often a load's schedule runs, as load.cadence.preview and load.cadence.set describe a change
// to it (concept/data-stack.md#changing-how-often-a-load-runs). The web app reads these too.
import Type from "typebox";
import { Load } from "./runner.ts";

/**
 * A cadence in words, such as Hourly or Every 30 minutes. Pipelines lists the cadences and may add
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

export const CadenceChange = Type.Object({
  setting: Type.String({ description: "Where client.yaml sets it." }),
  from: Type.String({ description: "The cadence client.yaml gives it now." }),
  to: Type.String({ description: "The cadence it would run at." }),
  inWords: Type.String({ description: "The change in words, such as Hourly to Daily." }),
  allowed: Type.Array(Type.String(), {
    description: "Every cadence it may run at, fastest first.",
  }),
});

/** What load.cadence.set answers: the change, and the load as Dagster now has it. */
export const CadenceSet = Type.Object({ change: CadenceChange, load: Load });
