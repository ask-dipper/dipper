// "Not tracked yet": the brand's terms, words it uses that have no data in Dipper yet
// (concept/metrics.md, "Terms"). They load apart from the metrics, so one failing leaves the other.
import type { Term } from "@dipper/core/browser";
import { useId, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Load } from "../../data/load.ts";
import { TileError } from "../../states/tile-states.tsx";
import { CARD } from "../../components/card-style.ts";
import { matching } from "./shown.ts";
import { TermsSkeleton } from "./skeletons.tsx";

function TermRow({ term }: { term: Term }): ReactNode {
  const { title, description, aliases = [] } = term;
  return (
    <li className="flex flex-col gap-0.5 px-5 py-3">
      <strong className="text-[14px] font-medium text-fg-2">{title}</strong>
      <span className="text-[12.5px] text-fg-3">
        {description}
        {aliases.length === 0 ? null : ` Also called ${aliases.join(", ")}.`}
      </span>
    </li>
  );
}

/** What the section holds, or null when there are no terms to list. */
function contentOf(load: Load<Term[]>, query: string): ReactNode {
  switch (load.state) {
    case "loading":
      return <TermsSkeleton />;
    case "failed":
      return (
        <div className="p-5">
          <TileError
            heading="Couldn’t load the terms."
            message={load.message}
            onRetry={load.retry}
          />
        </div>
      );
    case "loaded": {
      const terms = matching(load.value, query);
      return terms.length === 0 ? null : (
        <ul className="divide-y">
          {terms.map((term) => (
            <TermRow key={term.id} term={term} />
          ))}
        </ul>
      );
    }
  }
}

export function NotTrackedYet({ load, query }: { load: Load<Term[]>; query: string }): ReactNode {
  const id = useId();
  const content = contentOf(load, query);
  if (content === null) {
    return null;
  }
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="px-1 text-[13px] font-semibold text-fg-2">
        Not tracked yet
      </h2>
      <div className={cn(CARD, "overflow-hidden")}>{content}</div>
    </section>
  );
}
