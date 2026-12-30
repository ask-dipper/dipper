// One small card in an empty chat, offering to look for work the person repeats (concept/routines.md#suggestions).
// Dipper asks once whether to point it out, and never again after either answer. What it then finds
// goes to the person's Inbox. The page What Dipper knows has the switch.
import { RepeatIcon } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Api } from "../api.ts";
import { CARD } from "../components/card-style.ts";
import { useAction } from "../data/action.ts";
import { orNone, useLoad } from "../data/load.ts";
import { Problem } from "../states/problem.tsx";

/** Someone new repeats nothing yet, so the offer waits until they have had this many chats. */
const SETTLED_CHATS = 5;

interface RepeatedWorkProps {
  readonly api: Pick<Api, "getConsent" | "setConsent">;
  /** How many conversations the person has had. */
  readonly chats: number;
}

/** Whether to ask. Someone who answered either way is never asked again. */
async function undecided(api: RepeatedWorkProps["api"]): Promise<boolean> {
  return (await orNone(api.getConsent()))?.routineSuggestionsDecidedAt === null;
}

interface OfferProps {
  readonly title: string;
  readonly text: string;
  readonly yes: string;
  readonly onYes: () => Promise<unknown>;
  readonly onNo: () => Promise<unknown>;
}

function Offer({ title, text, yes, onYes, onNo }: OfferProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <section
      aria-label={title}
      className={cn(CARD, "flex w-full max-w-sm flex-col gap-2 p-3 text-left")}
    >
      <h2 className="flex items-start gap-2 text-label font-medium text-foreground">
        <RepeatIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-fg-3" />
        <span className="min-w-0 wrap-anywhere">{title}</span>
      </h2>
      <p className="text-caption text-fg-2">{text}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            run(onYes);
          }}
        >
          {yes}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            run(onNo);
          }}
        >
          No thanks
        </Button>
      </div>
      <Problem text={problem} />
    </section>
  );
}

export function RepeatedWork({ api, chats }: RepeatedWorkProps): ReactNode {
  const settled = chats >= SETTLED_CHATS;
  const load = useLoad(
    useCallback(async () => (settled ? undecided(api) : Promise.resolve(false)), [api, settled]),
  );
  if (load.state !== "loaded" || !load.value) {
    return null;
  }
  const decide = async (routineSuggestions: boolean): Promise<void> => {
    await api.setConsent({ routineSuggestions });
    load.change(() => false);
  };
  return (
    <Offer
      title="Want Dipper to point out work you repeat?"
      text="It can then offer, in your Inbox, to do it for you. Only you see this, and nothing is set up until you say so."
      yes="Yes, point it out"
      onYes={async () => decide(true)}
      onNo={async () => decide(false)}
    />
  );
}
