// How often a load's schedule runs, as load.cadence.preview and load.cadence.set describe a change
// to it (concept/data-stack.md#changing-how-often-a-load-runs). The web app reads these too.
import Type from "typebox";
import { Load } from "./runner.ts";

/** A cadence in words, as a person reads it. */
const WORDS: Readonly<Record<string, string>> = {
  every_5_minutes: "Every 5 minutes",
  every_15_minutes: "Every 15 minutes",
  hourly: "Hourly",
  daily: "Daily",
  weekly: "Weekly",
};

/** A cadence in words, such as Hourly. One Dipper doesn't know reads as written. */
export const cadenceInWords = (cadence: string): string => WORDS[cadence] ?? cadence;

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
