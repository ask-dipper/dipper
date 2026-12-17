import type { Listing } from "@dipper/core/browser";
import { ArrowLeft, Bookmark, BookmarkCheck } from "lucide-react";
import { useCallback, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../../vendor/shadcn/dialog.tsx";
import { useAction } from "../../data/action.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useCurrent } from "../../data/current.ts";
import { usePageChat } from "../../page-chat.ts";
import { Link, navigate } from "../../navigation/router.tsx";
import { Problem } from "../../states/problem.tsx";
import { catalogueApi } from "./catalogue-api.ts";
import { objectPath } from "../../context/notes-api.ts";
import { ModelPage } from "./data-model.tsx";
import { ConnectorPage } from "./connector.tsx";
import { RequestDetail } from "./request.tsx";
import { CollectionPage } from "./collection.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { ExampleDetail } from "./example.tsx";
import { OpenRoutine } from "./routine.tsx";
import { SkillPanel } from "./skill.tsx";
import { QuestionPanel } from "./question.tsx";
import { TemplatePanel } from "./template.tsx";
import { ItemIcon, ListingStatus } from "./rows.tsx";

function SaveButton({ item }: { item: Listing }): ReactNode {
  const action = useAction({ again: true });
  const Mark = item.saved ? BookmarkCheck : Bookmark;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={item.saved}
        disabled={action.busy}
        onClick={() => {
          action.run(async () => {
            await catalogueApi.save(item.id, !item.saved);
            reportWrote();
          });
        }}
      >
        <Mark />
        {item.saved ? "Saved" : "Save for later"}
      </Button>
      <Problem text={action.problem} />
    </div>
  );
}

function Primary({ item, close }: { item: Listing; close: () => void }) {
  const chat = usePageChat();
  const action = useAction({ again: true });
  if (item.id.startsWith("routine:")) {
    return <OpenRoutine id={item.id.slice("routine:".length)} />;
  }
  if (item.path !== undefined) {
    return (
      <Button asChild>
        <Link href={item.path}>{item.action}</Link>
      </Button>
    );
  }
  if (item.prompt === undefined) {
    return null;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        disabled={!item.ready || !chat || action.busy}
        data-dipper-launch=""
        onClick={() => {
          action.run(async () => {
            const fresh = await catalogueApi.get(item.id);
            if (fresh.ready && fresh.prompt !== undefined && chat) {
              close();
              chat.ask({ text: fresh.prompt });
            } else {
              reportWrote();
            }
          });
        }}
      >
        {item.action}
      </Button>
      {!chat && <p className="text-xs text-fg-2">Chat isn’t connected in this workspace.</p>}
      <Problem text={action.problem} />
    </div>
  );
}

interface DetailProps {
  item: Listing;
  close: () => void;
}
function Details({ item, close }: DetailProps) {
  if (item.category === "Data models") {
    return item.status === "Coming soon" ? null : (
      <ModelPage id={item.id}>
        <SaveButton item={item} />
      </ModelPage>
    );
  }
  if (item.category === "Connectors") {
    return (
      <ConnectorPage id={item.id}>
        <SaveButton item={item} />
      </ConnectorPage>
    );
  }
  if (item.category === "Collections") {
    return (
      <CollectionPage id={item.id}>
        <SaveButton item={item} />
      </CollectionPage>
    );
  }
  if (item.id.startsWith("example:")) {
    return (
      <ExampleDetail id={item.id} close={close}>
        <SaveButton item={item} />
      </ExampleDetail>
    );
  }
  if (item.category === "Skills") {
    return (
      <SkillPanel id={item.id} close={close}>
        <SaveButton item={item} />
      </SkillPanel>
    );
  }
  if (item.category === "Questions") {
    return (
      <QuestionPanel id={item.id} title={item.title} close={close}>
        <SaveButton item={item} />
      </QuestionPanel>
    );
  }
  if (item.category === "Requests") {
    return <RequestDetail id={item.id} />;
  }
  if (item.category === "App templates") {
    return (
      <TemplatePanel id={item.id}>
        <SaveButton item={item} />
      </TemplatePanel>
    );
  }
  return <StandardDetails item={item} close={close} />;
}
function Body({ item, close, panel }: DetailProps & { panel: boolean }) {
  const Title = panel ? DialogTitle : "h1";
  const Description = panel ? DialogDescription : "p";
  return (
    <div className="mx-auto grid w-full max-w-[720px] min-w-0 content-start gap-5 text-sm wrap-anywhere">
      {!panel && (
        <Button variant="ghost" size="sm" className="justify-self-start" onClick={close}>
          <ArrowLeft /> Discover
        </Button>
      )}
      <div className="flex flex-wrap items-center gap-2 pr-8 text-xs text-fg-2">
        <ItemIcon category={item.category} />
        {item.category} · {item.author} · <ListingStatus item={item} />
      </div>
      <Title className="text-[28px] leading-tight font-bold tracking-tight">{item.title}</Title>
      <Description className="text-sm text-fg-2">{item.description}</Description>
      <Details item={item} close={close} />
      {item.collections !== undefined && (
        <section className="grid gap-2 border-t border-border pt-3">
          <h2 className="font-semibold">Included in</h2>
          {item.collections.map((c, i) => (
            <Link
              key={c.id}
              className="text-info hover:underline"
              href={discoverPath(c.id, c.started)}
            >
              {c.title}
              {c.started && ` · Checklist ${String(i)}`}
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}

export function ItemDetail({
  id,
  back,
  children,
}: {
  id: string;
  back: string;
  children: ReactNode;
}): ReactNode {
  const load = useCurrent(
    useCallback(async (signal: AbortSignal) => catalogueApi.get(id, signal), [id]),
  );
  const close = () => {
    navigate(back);
  };
  if (load.state === "failed") {
    return (
      <div>
        <Button variant="ghost" onClick={close}>
          <ArrowLeft /> Discover
        </Button>
        <Problem text={load.message} />
      </div>
    );
  }
  if (load.state === "loading") {
    return <p role="status">Opening item…</p>;
  }
  const item = load.value;
  if (!["Skills", "Questions", "Alerts"].includes(item.category)) {
    return <Body item={item} close={close} panel={false} />;
  }
  return (
    <>
      {children}
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
      >
        <DialogContent className="inset-y-0 right-0 left-auto h-dvh max-w-full content-start translate-x-0 translate-y-0 overflow-y-auto rounded-none border-0 bg-card shadow-panel sm:max-w-[min(540px,92vw)]">
          <Body item={item} panel close={close} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function StandardDetails({ item, close }: DetailProps) {
  return (
    <>
      <div className="grid gap-2 text-sm">
        <p className="font-semibold">Requirements</p>
        {item.requirements.length === 0 ? (
          <p className="text-fg-2">No additional setup</p>
        ) : (
          item.requirements.map((line) => (
            <p className="text-fg-2" key={line}>
              {line}
            </p>
          ))
        )}
        <p className="mt-3 font-semibold">Who can use it</p>
        <p className="text-fg-2">{item.audience}</p>
        {item.method !== undefined && (
          <>
            <p className="mt-3 font-semibold">Method</p>
            <p className="whitespace-pre-wrap text-fg-2">{item.method}</p>
          </>
        )}
      </div>
      <Primary item={item} close={close} />
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        {/^(?:app|routine|alert|skill):/.test(item.id) && (
          <Button size="sm" variant="ghost" asChild>
            <Link href={objectPath(item.id)}>Context and references</Link>
          </Button>
        )}
        <SaveButton item={item} />
      </div>
    </>
  );
}
