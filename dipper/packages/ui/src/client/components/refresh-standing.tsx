// Where a model with a refresh rule stands, in words: waiting, built or in need of someone, how old
// its data is, and what to look at. Lineage and Data health both show it.
import type { RefreshStanding } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { formatAsOf } from "../data/as-of.ts";
import type { Clock } from "../data/clock.ts";
import { StatusChip } from "./status-chip.tsx";

type State = RefreshStanding["state"];

const WORD: Readonly<Record<State, string>> = {
  waiting: "Waiting",
  built: "Built",
  failed: "Last build failed",
  stopped: "Stopped",
  not_held: "Not applied",
  no_build: "No build yet",
  follows_loads: "After any load",
};

function toneOf(state: State): string {
  if (state === "no_build" || state === "follows_loads") {
    return "bg-sunken text-fg-2";
  }
  if (state === "waiting") {
    return "bg-info-bg text-foreground";
  }
  return state === "built" ? "bg-good-bg text-good" : "bg-bad-bg text-bad";
}

/** The state in a word, which the text beside it says in full. */
export function StandingChip({ state }: Pick<RefreshStanding, "state">): ReactNode {
  return <StatusChip tone={toneOf(state)}>{WORD[state]}</StatusChip>;
}

function ageWords({ oldestData, coverage }: RefreshStanding, clock: Clock | undefined): string {
  if (oldestData === undefined || clock === undefined) {
    return "How old its data is isn’t known.";
  }
  const at = `Its oldest data was loaded ${formatAsOf(oldestData, clock.timezone, clock.now)}.`;
  return coverage === "known" ? at : `${at} The age of some of it isn’t known.`;
}

/** What it is doing, how old its data is, and each problem on a line of its own. */
export function StandingText({
  standing,
  clock,
}: {
  readonly standing: RefreshStanding;
  readonly clock: Clock | undefined;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1 text-caption text-fg-2">
      <p>
        {standing.text} {ageWords(standing, clock)}
      </p>
      {standing.problems.length === 0 ? null : (
        <ul aria-label="What to look at" className="flex flex-col gap-1 text-foreground">
          {standing.problems.map(({ code, text }) => (
            <li key={`${code}-${text}`}>{text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Standing(props: {
  readonly standing: RefreshStanding;
  readonly clock: Clock | undefined;
}): ReactNode {
  return (
    <div className="flex items-start gap-2">
      <StandingChip state={props.standing.state} />
      <StandingText {...props} />
    </div>
  );
}
