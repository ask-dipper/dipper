// What Dipper knows (concept/interface.md#what-dipper-knows): one page where people read and fix
// what Dipper goes by, about the company and about themselves.
import { PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api as dipperApi, type Api, type Session } from "../../api.ts";
import { Segmented } from "../../components/segmented.tsx";
import { useClock } from "../../data/clock.ts";
import { navigate } from "../../navigation/router.tsx";
import { LoadingLine } from "../../states/skeleton.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Company, type CompanyApi } from "./company.tsx";
import { You, type YouApi } from "./you.tsx";

interface KnowledgePageProps {
  readonly api?: CompanyApi & YouApi & Pick<Api, "calendar">;
  readonly session: Session;
  readonly part?: "company" | "you";
  /** Reference time for "yesterday" and the like. Stories and tests pin it. */
  readonly now?: Date;
}

const Heading = (): ReactNode => (
  <header className="flex flex-col gap-1">
    <h1 className="text-display font-bold tracking-tight text-foreground">What Dipper knows</h1>
    <p className="text-body text-fg-2">
      Dipper reads this when it answers questions and builds things. Fix anything that’s wrong.
    </p>
  </header>
);

export function KnowledgePage({
  api = dipperApi,
  session,
  part = "company",
  now,
}: KnowledgePageProps): ReactNode {
  usePageTitle("What Dipper knows");
  // One moment for the whole visit, so the list isn't read again as time passes.
  const [opened] = useState(() => now ?? new Date());
  const clock = useClock(api, opened);
  const [adding, setAdding] = useState(false);
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <Heading />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          look="view"
          label="About"
          value={part}
          onChange={(picked) => {
            navigate(picked === "you" ? "/knowledge/you" : "/knowledge");
          }}
          choices={[
            { value: "company", label: "About the company" },
            { value: "you", label: "About you" },
          ]}
        />
        {part === "you" ? null : (
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 bg-card"
            disabled={adding}
            onClick={() => {
              setAdding(true);
            }}
          >
            <PlusIcon aria-hidden />
            Add a note
          </Button>
        )}
      </div>
      {clock === undefined ? (
        <LoadingLine />
      ) : part === "you" ? (
        <You api={api} clock={clock} />
      ) : (
        <Company
          {...{ api, session, clock, adding }}
          onAdded={() => {
            setAdding(false);
          }}
        />
      )}
    </main>
  );
}
