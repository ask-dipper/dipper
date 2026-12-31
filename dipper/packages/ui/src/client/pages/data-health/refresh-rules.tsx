// The models with a refresh rule of their own on Data health, those that need someone first, for
// developers. A project run that succeeded can leave one waiting, so its own standing is here. The
// rule is changed on the model's page in Data, beside what it feeds.
import type { LoadList, RefreshStanding, RefreshStandings } from "@dipper/core/browser";
import { useCallback, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { StandingChip, StandingText } from "../../components/refresh-standing.tsx";
import type { Clock } from "../../data/clock.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { HealthCard } from "./parts.tsx";

function Rule({
  standing,
  clock,
}: {
  readonly standing: RefreshStanding;
  readonly clock: Clock | undefined;
}): ReactNode {
  const { name, words, state } = standing;
  return (
    <li className="grid gap-x-6 gap-y-1.5 py-3 md:grid-cols-[minmax(200px,280px)_1fr]">
      <div className="flex min-w-0 flex-col items-start gap-1">
        <Link
          href={`/data/models/${encodeURIComponent(name)}`}
          className="max-w-full truncate font-mono text-label font-medium hover:underline"
        >
          {name}
        </Link>
        <StandingChip state={state} />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-label text-foreground">{words}</p>
        <StandingText standing={standing} clock={clock} />
      </div>
    </li>
  );
}

function RulesList({ load, clock }: { load: Load<RefreshStandings>; clock: Clock | undefined }) {
  // Most projects have no rule, so nothing says it is loading either.
  if (load.state === "loading" || (load.state === "loaded" && load.value.rules.length === 0)) {
    return null;
  }
  return (
    <HealthCard
      title="Refresh rules"
      about="Models that wait for a load or a time of day instead of building after every load."
    >
      {load.state === "failed" ? (
        <p className="text-label text-fg-2">{load.message}</p>
      ) : (
        <>
          {load.value.gap === undefined ? null : (
            <p className="text-caption text-fg-2">{load.value.gap}</p>
          )}
          <ul className="flex flex-col divide-y divide-line-faint">
            {load.value.rules.map((standing) => (
              <Rule key={standing.node} standing={standing} clock={clock} />
            ))}
          </ul>
        </>
      )}
    </HealthCard>
  );
}

/** Read again whenever the loads are, since a run that ended is what moves a rule on. */
export function RefreshRulesCard({
  api,
  loads,
  clock,
}: {
  readonly api: Pick<Api, "listRefreshRules">;
  readonly loads: Load<LoadList & { readonly updatedAt: number }>;
  readonly clock: Clock | undefined;
}): ReactNode {
  const read = useCallback(async () => api.listRefreshRules(), [api]);
  const again = loads.state === "loaded" ? loads.value.updatedAt : 0;
  return <RulesList load={useLoad(read, { again })} clock={clock} />;
}
