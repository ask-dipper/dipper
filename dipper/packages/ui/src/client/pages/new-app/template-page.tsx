// One template on its own page (concept/interface.md, "New app"): its picture, what it is, and a
// button that has Dipper build it with the person in chat.
import type { TemplateSummary } from "@dipper/core/browser";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { api as dipperApi } from "../../api.ts";
import { runSkill } from "../../chat/skills.ts";
import { Link } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Dipping } from "../../states/dipping.tsx";
import { NotHerePage } from "../../states/not-here.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { KindLine } from "./kinds.tsx";
import { Preview, useTemplates, type TemplatesApi } from "./templates.tsx";

/** Opens the chat, where Dipper builds the template with the person. */
function UseTemplate({ template }: { readonly template: TemplateSummary }): ReactNode {
  const ask = usePageChat()?.ask;
  return (
    <>
      <Button
        type="button"
        className="mt-1 w-full"
        disabled={ask === undefined}
        onClick={() => {
          ask?.({
            text: `${runSkill(template.skill)} Make an app from this template with me.`,
          });
        }}
      >
        Use template
      </Button>
      <p className="text-caption text-fg-3">
        {ask === undefined
          ? "Templates need Ask Dipper, which isn’t set up here."
          : "Dipper builds a draft with you in chat. Only you and admins can see it until you share it."}
      </p>
    </>
  );
}

interface TemplatePageProps {
  readonly api?: TemplatesApi;
  readonly id: string;
}

export function TemplatePage({ api = dipperApi, id }: TemplatePageProps): ReactNode {
  const load = useTemplates(api);
  const template = load.state === "loaded" ? load.value.find((one) => one.id === id) : undefined;
  usePageTitle(template?.title ?? "New app");
  if (load.state === "loading") {
    return <Dipping label="Opening the template…" />;
  }
  if (load.state === "failed") {
    return (
      <main className="mx-auto w-full max-w-[1200px] px-8 pt-8">
        <CardError
          message={load.message}
          onRetry={load.retry}
          heading="Couldn’t load the template."
        />
      </main>
    );
  }
  if (template === undefined) {
    return (
      <NotHerePage
        reason="There’s no template at this address, or you can’t use it."
        action={{ label: "See all templates", href: "/new" }}
      />
    );
  }
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-8 pt-6 pb-16">
      <Button asChild variant="ghost" size="sm" className="-ml-2.5 self-start">
        <Link href="/new">
          <ArrowLeftIcon aria-hidden="true" />
          New app
        </Link>
      </Button>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-3">
          <div className="overflow-hidden rounded-card shadow-card">
            <Preview api={api} template={template} />
          </div>
          <p className="px-1 text-caption text-fg-3">Shown with sample data</p>
        </div>
        <div className="flex flex-col gap-3">
          <KindLine kind={template.kind} />
          <h1 className="text-headline font-semibold text-balance text-foreground">
            {template.title}
          </h1>
          <p className="text-body text-fg-2">{template.about}</p>
          <UseTemplate template={template} />
        </div>
      </div>
    </main>
  );
}
