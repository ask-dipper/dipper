// Who gets this machine's containers, and when (concept/sandbox.md#security). Each may use 2 CPUs
// and 2 GB, so only a few run at a time, one a person. A run's own time limit starts once it has
// its place.
import { availableParallelism, totalmem } from "node:os";
import { createGate, type Gate } from "../gate.ts";
import type { Places } from "../jobs/run.ts";
import { converse, type Finished, type Talk } from "./converse.ts";
import type { Sandbox } from "./sandbox.ts";

/** Dipper leaves half of the memory a container may use for itself and Cube. */
const MEMORY_EACH = 4 * 1024 ** 3;

/** How many containers of one kind run at a time: at least one, however small the machine. */
export function containerSlots(cores = availableParallelism(), memory = totalmem()): number {
  return Math.max(1, Math.min(Math.floor(cores / 2), Math.floor(memory / MEMORY_EACH)));
}

/** How many saved functions may run for more than a minute at a time, beside everything else. */
export const longSlots = (slots = containerSlots()): number => (slots >= 4 ? 2 : 1);

/** Places for any job in this process that is given them. */
export function placesFor(count: number): Places {
  let taken = 0;
  return {
    take: () => {
      if (taken >= count) {
        return undefined;
      }
      taken += 1;
      let left = false;
      return () => {
        taken -= left ? 0 : 1;
        left = true;
      };
    },
  };
}

/** Where a saved function goes on once it has run for a minute (functions/background.ts). */
export const longRoom = placesFor(longSlots());

const containers = (name: string, waitingPerOwner: number) =>
  createGate({
    name,
    onMain: true,
    slots: containerSlots(),
    perOwner: 1,
    waitingPerOwner,
    waiting: 64,
    // Long enough for one run ahead that takes its full minute and waits for another (limits.ts).
    waitMs: 120_000,
  });

// A script holds its slot while it waits for a command it calls, and that command may need a
// container too. With one gate for both, scripts could fill it and wait for each other forever.
const scripts = containers("code runs", 4);
/** Where a saved function starts: in the scripts' places, so there are no more containers for it. */
export const quickRoom: Places = { take: scripts.take };
// An app's page may ask for several at once.
const calculations = containers("calculations", 16);

type Turn = (sandbox: Sandbox, owner: string, talk: Talk) => Promise<Finished>;

const turnIn =
  (gate: Gate): Turn =>
  async (sandbox, owner, talk) =>
    gate.run(owner, talk.signal, async () => converse(sandbox, talk));

/** The line calculations wait in, for a result that several requests may share. */
export const inCalculationTurn = calculations.run;

/** Runs a script that may call commands, once the person has their turn. */
export const scriptTurn = turnIn(scripts);

/** Runs code that calls no command, so it always ends and a script may wait for it. */
export const calculationTurn = turnIn(calculations);
