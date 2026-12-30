// What Dipper knows (concept/interface.md#what-dipper-knows): one page where people read and fix
// what Dipper goes by, about the company and about themselves.
import { PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api as dipperApi, type Api, type Session } from "../../api.ts";
import { Segmented } from "../../components/segmented.tsx";
import { useClock, type Clock } from "../../data/clock.ts";
import { useLoad } from "../../data/load.ts";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { LoadingLine } from "../../states/skeleton.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Company, type CompanyApi } from "./company.tsx";
import { TurnOn } from "./turn-on.tsx";
import { You, type YouApi } from "./you.tsx";

type KnowledgeApi = CompanyApi &
  YouApi &
  Pick<Api, "calendar" | "canKeepKnowledge" | "turnOnKnowledge">;

interface KnowledgePageProps {
  readonly api?: KnowledgeApi;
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

interface PartProps extends Required<Pick<KnowledgePageProps, "api" | "session" | "part">> {
  readonly clock: Clock;
  readonly adding: boolean;
  readonly onAdded: () => void;
}

function Part({ api, session, part, clock, adding, onAdded }: PartProps): ReactNode {
  const [changes, setChanges] = useState(0);
  const load = useLoad(api.canKeepKnowledge, { again: changes });
  if (load.state === "loading") {
    return <LoadingLine />;
  }
  // When the check itself fails, each part says what went wrong for it.
  const ready = load.state === "failed" || load.value;
  return (
    <>
      {ready ? null : (
        <TurnOn
          api={api}
          admin={session.admin}
          onDone={() => {
            setChanges((count) => count + 1);
          }}
        />
      )}
      {part === "company" ? (
        <Company
          key={String(ready)}
          {...{ api, session, clock, ready, onAdded }}
          adding={adding && ready}
        />
      ) : ready ? (
        <You api={api} />
      ) : null}
    </>
  );
}

/** A note goes in here. For anything else, Dipper works out in chat what to write it as. */
function AddButtons({
  adding,
  onAdd,
}: {
  readonly adding: boolean;
  readonly onAdd: () => void;
}): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  return (
    <div className="flex items-center gap-2">
      {askAbout === undefined ? null : (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            askAbout({ draft: "Remember this about our company: " });
          }}
        >
          Tell Dipper in chat
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5 bg-card"
        disabled={adding}
        onClick={onAdd}
      >
        <PlusIcon aria-hidden />
        Add a note
      </Button>
    </div>
  );
}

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
          <AddButtons
            adding={adding}
            onAdd={() => {
              setAdding(true);
            }}
          />
        )}
      </div>
      {clock === undefined ? (
        <LoadingLine />
      ) : (
        <Part
          {...{ api, session, part, clock, adding }}
          onAdded={() => {
            setAdding(false);
          }}
        />
      )}
    </main>
  );
}
