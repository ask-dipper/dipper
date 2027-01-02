// What dbt drafts' checks left in the warehouse, for a developer (concept/interface.md#data-health-page):
// each check's state, how long ago it ended, how long its tables stay, and what they take. Dipper
// Connectors looks every six hours, so the card says when it last did.
import type { CheckTable, CheckTables } from "@dipper/core/browser";
import type { SayOf } from "@dipper/wording";
import { useCallback, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { When } from "../../components/as-of-time.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import type { Clock } from "../../data/clock.ts";
import { bytesText } from "../../data/bytes.ts";
import { useLoad } from "../../data/load.ts";
import { sinceText } from "../../data/when.ts";
import { DATA_HEALTH } from "../../wording/data-health.ts";
import { useWording } from "../../wording/level.tsx";
import { HealthCard, NOT_SET_UP, Quiet, Ready } from "./parts.tsx";

const INFO = "bg-info-bg text-info";
const WARN = "bg-warning-bg text-warning";

/** Each state's word and the colors of its chip. */
const STATE: Readonly<Record<CheckTable["state"], readonly [word: string, tone: string]>> = {
  active: ["Running", INFO],
  kept: ["Kept", INFO],
  recent: ["Recent", "bg-neutral-bg text-neutral"],
  expired: ["Expired", WARN],
  unmatched: ["Unknown", WARN],
  failed: ["Not deleted", "bg-bad-bg text-bad"],
};

const ENDED = { succeeded: "Passed", failed: "Failed", canceled: "Canceled" } as const;

const COLUMNS = ["Check", "State", "Last check", "Stays until", "Size"] as const;

interface CheckRowProps {
  readonly check: CheckTable;
  readonly deletes: boolean;
  readonly clock: Clock;
}

/** How long the tables stay: a time, or why there is none. */
function Stays({ check, deletes, clock }: CheckRowProps): ReactNode {
  const words = useWording(DATA_HEALTH);
  if (check.expiresAt !== undefined) {
    return <When at={check.expiresAt} clock={clock} />;
  }
  if (check.state === "active") {
    return words("checkRunning");
  }
  if (check.state === "unmatched") {
    return words("checkUnmatched");
  }
  return deletes ? words("checkNextSweep") : words("checkReportOnly");
}

function CheckRow(props: CheckRowProps): ReactNode {
  const { check, clock } = props;
  const [word, tone] = STATE[check.state];
  const ended = check.status === undefined ? "" : `${ENDED[check.status]} `;
  return (
    <tr className="border-b align-top last:border-b-0">
      <th scope="row" className="py-2.5 pr-4 text-left font-medium text-foreground">
        <span className="break-words">{check.name ?? check.namespace}</span>
        {check.problem === undefined ? null : (
          <span className="block text-caption font-normal break-words text-bad">
            {check.problem}
          </span>
        )}
      </th>
      <td className="py-2.5 pr-4">
        <StatusChip tone={tone}>{word}</StatusChip>
      </td>
      <td className="py-2.5 pr-4 whitespace-nowrap text-fg-2">
        {check.endedAt === undefined
          ? "–"
          : `${ended}${sinceText(check.endedAt, clock.now, clock.timezone)}`}
      </td>
      <td className="py-2.5 pr-4 text-fg-2">
        <Stays {...props} />
      </td>
      <td className="py-2.5 text-right whitespace-nowrap text-fg-2 tabular-nums">
        {check.bytes === undefined ? "–" : bytesText(check.bytes)}
      </td>
    </tr>
  );
}

function Found({
  found,
  clock,
}: {
  readonly found: CheckTables;
  readonly clock: Clock;
}): ReactNode {
  const words = useWording(DATA_HEALTH);
  const { asOf, checks, deletes = false } = found;
  if (asOf === undefined) {
    return <Quiet>{words("checksNotLooked")}</Quiet>;
  }
  if (checks.length === 0) {
    return <Quiet>{words("checksNone")}</Quiet>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-left text-body">
        <thead>
          <tr className="border-b text-caption text-fg-3">
            {COLUMNS.map((name) => (
              <th
                key={name}
                scope="col"
                className={cn("pb-2 font-medium", name === "Size" ? "text-right" : "pr-4")}
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <CheckRow key={check.namespace} {...{ check, deletes, clock }} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What all the checks take, and when that was read. */
function totalOf({ asOf, checks }: CheckTables, clock: Clock, words: SayOf<typeof DATA_HEALTH>) {
  const sizes = checks.flatMap(({ bytes }) => (bytes === undefined ? [] : [bytes]));
  if (asOf === undefined) {
    return null;
  }
  const size = sizes.length === 0 ? "" : bytesText(sizes.reduce((sum, each) => sum + each, 0));
  return words("checksAsOf", {
    size,
    sized: size === "" ? "no" : "yes",
    when: sinceText(asOf, clock.now, clock.timezone),
  });
}

interface CheckTablesCardProps {
  readonly api: Pick<Api, "listCheckTables">;
  readonly clock: Clock | undefined;
  /** The page's refresh count. */
  readonly ticks: number;
}

/** Nothing where there is no Dagster, which the Loads card already says. */
export function CheckTablesCard({ api, clock, ticks }: CheckTablesCardProps): ReactNode {
  const words = useWording(DATA_HEALTH);
  const load = useLoad(
    useCallback(async () => api.listCheckTables(), [api]),
    { poll: { ticks, busy: () => false, idleEvery: 20 } },
  );
  if (load.state === "failed" && load.code === NOT_SET_UP) {
    return null;
  }
  return (
    <HealthCard
      title={words("checksTitle")}
      about={words("checksAbout")}
      aside={
        load.state === "loaded" && clock !== undefined ? (
          <p className="text-label text-fg-3">{totalOf(load.value, clock, words)}</p>
        ) : null
      }
    >
      <Ready load={load} clock={clock} what="the checks’ tables">
        {(found, zone) => <Found found={found} clock={zone} />}
      </Ready>
    </HealthCard>
  );
}
