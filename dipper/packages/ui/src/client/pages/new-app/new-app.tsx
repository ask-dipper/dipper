// The New app page (concept/interface.md, "New app"): describe an app to Dipper, or start one blank.
import { ArrowRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { api as dipperApi } from "../../api.ts";
import { usePageChat, type PageChat } from "../../page-chat.ts";
import { usePageTitle } from "../../states/title.ts";
import { StartBlank, type NewAppApi } from "./start-blank.tsx";

/** Hands the person's words to Dipper, which builds the app with them in the chat. */
function Describe({ ask }: Pick<PageChat, "ask">): ReactNode {
  const [words, setWords] = useState("");
  const typed = words.trim();
  return (
    <form
      className="relative"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed !== "") {
          ask({ text: `I'd like to make a new app: ${typed}` });
          setWords("");
        }
      }}
    >
      <Input
        aria-label="What do you want to make?"
        placeholder="Describe it, and Dipper builds it with you"
        className="h-14 rounded-card bg-card pr-16 pl-5 text-lead shadow-card dark:bg-card"
        value={words}
        onChange={(event) => {
          setWords(event.target.value);
        }}
      />
      <Button
        type="submit"
        size="icon"
        aria-label="Build it with Dipper"
        disabled={typed === ""}
        className="absolute top-2.5 right-2.5"
      >
        <ArrowRightIcon aria-hidden="true" />
      </Button>
    </form>
  );
}

interface NewAppPageProps {
  readonly api?: NewAppApi;
  readonly makesAnalyses: boolean;
}

export function NewAppPage({ api = dipperApi, makesAnalyses }: NewAppPageProps): ReactNode {
  usePageTitle("New app");
  const ask = usePageChat()?.ask;
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-8 pt-8 pb-16">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 pt-4">
        <h1 className="text-center text-display font-bold tracking-tight text-foreground">
          What do you want to make?
        </h1>
        {ask === undefined ? null : <Describe ask={ask} />}
      </div>
      <StartBlank api={api} makesAnalyses={makesAnalyses} />
    </main>
  );
}
