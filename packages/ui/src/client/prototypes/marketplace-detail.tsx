// Storybook only. All answers, sharing and changes here are simulated.
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  Paperclip,
  Trash2,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { SkillManager } from "./marketplace-skill.tsx";
import { TemplatePreview } from "./marketplace-template.tsx";
import { useDemoChat } from "./marketplace-chat.ts";
import { MarkdownText } from "../components/markdown.tsx";
import {
  Icon,
  muted,
  BookmarkButton,
  status,
  toggle,
  useOpenListing,
  type Listing,
} from "./marketplace-browse.tsx";
import { catalog, collections, loading, missing, type Entry } from "./marketplace-catalog.ts";

import { Checklist, CollectionAction, checklistText } from "./marketplace-collection.tsx";
import { progress, type Demo } from "./marketplace-ownership.ts";
function Files(props: Listing & { children?: ReactNode }) {
  const { item, demo, update, children } = props;
  const [selected, select] = useState("");
  const [error, fail] = useState("");
  const files = demo.files.filter((file) => file.item === item.id);
  const checklist = {
    item: item.id,
    name: "definition-of-done.md",
    text: checklistText(item, demo),
  };
  if (item.steps) {
    files.unshift(checklist);
  }
  const current = files.find((file) => file.name === selected);
  async function attach(file: File) {
    if (!/\.md$/i.test(file.name) || file.size > 100_000) {
      fail("Choose a Markdown file (.md) under 100 KB.");
      return;
    }
    if (files.some((f) => f.name === file.name)) {
      fail("That name is already attached. Rename the new file first.");
      return;
    }
    try {
      const text = await file.text();
      update({ files: [...demo.files, { item: item.id, name: file.name, text }] });
      select(file.name);
      fail("");
    } catch {
      fail("Couldn’t read the file. Choose another Markdown file.");
    }
  }
  return (
    <section className="border-t border-border pt-4">
      <div className="-mx-2 flex flex-wrap items-center gap-2">
        {children}
        <BookmarkButton {...props} />
        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg p-2 text-xs font-medium text-fg-2 hover:bg-hover focus-within:ring-2">
          <Paperclip className="size-4" />
          Attach Markdown
          <input
            className="sr-only"
            type="file"
            accept=".md"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void attach(file);
              }
              event.target.value = "";
            }}
          />
        </label>
      </div>
      <p className="mt-1 text-xs leading-5 text-fg-3">
        Use sample files only. They stay in this browser.
      </p>
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}
      {files.map((file) => (
        <div key={file.name} className="flex items-center gap-2 py-1">
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left text-info hover:underline"
            aria-expanded={selected === file.name}
            onClick={() => {
              select(selected === file.name ? "" : file.name);
            }}
          >
            {file.name}
          </button>
          <a
            className="rounded-chip p-2 hover:bg-hover"
            aria-label={`Download ${file.name}`}
            download={file.name}
            href={`data:text/markdown;charset=utf-8,${encodeURIComponent(file.text)}`}
          >
            <Download className="size-4" />
          </a>
          {file !== checklist && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove ${file.name}`}
              onClick={() => {
                update({ files: demo.files.filter((f) => f !== file) });
              }}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      ))}
      {current && (
        <div className="max-h-56 overflow-auto rounded-control bg-background p-4 wrap-anywhere">
          <MarkdownText text={current.text} />
        </div>
      )}
    </section>
  );
}
function Related({ items, open, demo }: { items: Entry[]; open: Listing["open"]; demo: Demo }) {
  const select = useOpenListing(open, demo);
  return items.map((item) => (
    <button
      key={item.id}
      type="button"
      className="flex w-full items-center gap-2 rounded-chip py-2 text-left hover:bg-hover"
      onClick={() => {
        select(item);
      }}
    >
      <Icon kind={item.kind} />
      {item.title}
      <ChevronRight className="ml-auto size-4" />
    </button>
  ));
}
function Connector({ item, open, role, demo }: Listing) {
  const sources = item.sources ?? [];
  const uses = (source: string) =>
    catalog.filter((other) => other.needs?.includes(source) === true);
  return (
    <section>
      <h3 className="mb-1 text-base font-semibold">What you can build</h3>
      <Related
        demo={demo}
        items={catalog.filter((other) =>
          sources.some(([source]) => other.needs?.includes(source) === true),
        )}
        open={open}
      />
      <h3 className="mt-5 mb-1 text-base font-semibold">
        Available data · {sources.length} {sources.length === 1 ? "source" : "sources"}
      </h3>
      <p className={muted}>
        {role === "Developer"
          ? "Review the sources before setting them up in chat."
          : "A developer can change what Acme loads."}
      </p>
      {sources.map(([source, summary]) => {
        const on = loading(source, demo);
        const readers = uses(source);
        return (
          <div
            className="flex items-start justify-between gap-4 border-b border-line-faint py-3"
            key={source}
          >
            <span>
              <strong className="font-medium">{source}</strong>
              <span className="mt-1 block text-xs leading-5 text-fg-2">{summary}</span>
              {readers.length > 0 && (
                <span className="block text-xs leading-5 text-fg-2">
                  {on ? "Used in" : "Needed for"} {readers.map((reader) => reader.title).join(", ")}
                </span>
              )}
            </span>
            <span className={cn("shrink-0 text-xs", on ? "text-good" : "text-fg-2")}>
              {on ? "Loading" : "Off"}
            </span>
          </div>
        );
      })}
    </section>
  );
}
const skillResults: Record<string, string> = {
  change: "Online sales explain the full $4,400 increase in net revenue. Wholesale stayed flat.",
  promo: "Orders rose 18% over the previous four Fridays. Refunds increased by $310.",
  restock: "The proposed 200 totes would leave 88 more than needed for the next two weeks.",
  launch: "The blue flask sold through 41% of stock in week one, versus 35% for the travel pouch.",
};
export function inPanel(item: Entry | undefined): boolean {
  return item?.kind === "Skills" || item?.kind === "Alerts" || item?.kind === "Questions";
}
interface DetailProps extends Listing {
  parent: Entry | undefined;
  back: (() => void) | undefined;
  close: () => void;
  createDraft: (value: string) => void;
  recordChoice: (value: string) => void;
}
function RemoveSetup({ item, demo, update }: Listing) {
  const [removing, remove] = useState(false);
  if (removing) {
    return (
      <section className="space-y-4 border-t border-border pt-5">
        <h3 className="text-lg font-semibold">Remove your setup for “{item.title}”?</h3>
        <p className={muted}>
          This stops your {item.kind === "Routines" ? "routine" : "alert"} and removes your
          settings. The example stays in Explore. Nobody else’s setup changes.
        </p>
        <Button
          variant="destructive"
          onClick={() => {
            const { [item.id]: removed, ...choices } = demo.choices;
            update({
              choices,
              off: demo.off.filter((id) => id !== item.id),
              done: demo.done.filter((id) => id !== item.id),
            });
            remove(false);
          }}
        >
          Confirm removal
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            remove(false);
          }}
        >
          Cancel
        </Button>
      </section>
    );
  }

  return (
    <div className="w-full border-t border-border pt-2">
      <Button
        variant="link"
        className="px-0 text-fg-2 hover:text-destructive"
        onClick={() => {
          remove(true);
        }}
      >
        Remove my setup
      </Button>
    </div>
  );
}
function RunOnce({ item, demo, beside }: Listing & { beside: () => void }) {
  const start = useDemoChat();
  const once = item.kind === "Skills" || item.kind === "Questions";
  if (item.kind === "Skills" && demo.off.includes(item.id)) {
    return <p className={muted}>This skill is off.</p>;
  }
  function tryIt() {
    beside();
    start({
      title: once ? item.title : `Try once · ${item.title}`,
      prompt:
        item.kind === "Questions"
          ? item.title
          : `Run “${item.title}” once. Don’t save or schedule anything.`,
      reply: `**One-time result · sample data**\n\n${demo.skills?.[item.id] ? `I’ll follow this saved method with your data access: ${item.example}` : (skillResults[item.id] ?? item.example)}`,
    });
  }
  return once ? (
    <Button onClick={tryIt}>
      {item.kind === "Skills" ? "Run skill" : "Ask Dipper"}
      <ArrowRight />
    </Button>
  ) : (
    <Button variant="ghost" className="gap-1.5 px-2 text-xs text-fg-2" size="sm" onClick={tryIt}>
      <ArrowRight />
      Try once
    </Button>
  );
}
function Handoff({
  item,
  demo,
  role,
  context,
  beside,
  recordChoice,
}: DetailProps & { context: string; beside: () => void }) {
  const start = useDemoChat();
  const blocked = missing(item, demo);
  const developer = item.sources !== undefined || item.kind === "Data models" || blocked.length > 0;
  const request = developer && role !== "Developer";
  const saved = demo.choices[item.id];
  if (demo.models?.includes(item.id) === true && role !== "Developer") {
    return <span className="text-good">Available at Acme</span>;
  }

  function setup() {
    beside();
    const needs = blocked.length ? ` This needs ${blocked.join(", ")}.` : "";
    const prompt = `${context}Help me set up “${item.title}” for Acme. ${item.description}${needs}`;
    if (request) {
      start({
        title: item.title,
        prompt,
        reply: `A developer needs to help with this step. Here’s a request you can review. No message has been sent.\n\nCould you check Acme’s access and set up ${item.title}?${needs}`,
      });
      return;
    }
    if (blocked.length || item.sources) {
      const options =
        item.sources?.filter(([source]) => !loading(source, demo)).map(([name]) => name) ?? blocked;
      start({
        title: item.title,
        prompt,
        reply: `**Source setup preview**\n\nAvailable to enable: ${options.join(", ")}. No sources will change and no data will load in this demo.`,
        choice: {
          question: {
            header: "First load",
            question: "How much history should the first load cover?",
            options: [
              { label: "Last 30 days", description: "Start small to check the data." },
              { label: "Last 12 months", description: "Include a full year for comparisons." },
            ],
          },
          finish: (period) =>
            `**Review source settings**\n\n${options.join(", ")} · ${period}. A developer would verify access and confirm the load here. Nothing has been enabled.`,
        },
      });
      return;
    }
    if (!item.ask) {
      return;
    }
    const model = item.kind === "Data models";
    start({
      title: `${saved !== undefined ? "Adjust" : "Set up"} · ${item.title}`,
      prompt,
      reply: model
        ? "I’ll prepare a model for review without publishing it."
        : "Pick a setting to save this demo configuration. Nothing will run or send messages.",
      choice: {
        question: {
          header: "Setup",
          question: item.ask[0],
          options: item.ask.slice(1).map((label) => ({
            label,
            description: label === saved ? "Current setting" : "Use this setting in the demo",
          })),
        },
        finish: (answer) => {
          recordChoice(answer);
          return model
            ? `**Review · ${item.title}**\n\n${item.example}\n\nYour choice: ${answer}. No model was published.`
            : `Saved **${item.title}** with **${answer}** for this demo.\n\nSample message: ${item.example}`;
        },
      },
    });
  }
  return (
    <Button onClick={setup}>
      {request
        ? "Ask a developer"
        : developer && item.kind !== "Data models"
          ? "Review sources"
          : saved !== undefined
            ? "Adjust with Dipper"
            : "Set up with Dipper"}
      <ArrowRight />
    </Button>
  );
}
const descriptions = {
  Alerts: "What it checks",
  Questions: "What it answers",
  Routines: "What it does",
  "App templates": "What it shows",
  Collections: "What you’ll set up",
  Connectors: "What it connects",
  "Data models": "What it measures",
};

function Setup({ item, demo, update }: Listing) {
  const saved = demo.choices[item.id];
  if (saved === undefined) {
    return null;
  }
  const paused = demo.off.includes(item.id);
  const model = item.kind === "Data models";
  return (
    <section>
      <h3 className="mb-2 text-base font-semibold">
        {model
          ? demo.models?.includes(item.id) === true
            ? "Acme’s setting"
            : "Ready for review"
          : item.kind === "Alerts"
            ? "Your alert threshold"
            : "Your schedule"}
      </h3>
      <div className="flex flex-wrap items-center gap-3">
        <span>{saved}</span>
        {!model && (
          <>
            <span className={cn("text-xs font-medium", paused ? "text-warning" : "text-good")}>
              {paused ? "Paused" : "Active"}
            </span>
            <Button
              size="sm"
              variant="secondary"
              className="ml-auto"
              onClick={() => {
                update({ off: toggle(demo.off, item.id) });
              }}
            >
              {paused ? "Resume" : "Pause"}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

export function Detail(props: DetailProps): ReactNode {
  const { item, back, close, open, demo, parent } = props;
  const context = parent?.steps
    ? `Continue “${parent.title}” (${progress(parent, demo).summary}). Check definition-of-done.md first. `
    : "";
  const template = item.kind === "App templates" ? item.ask : undefined;
  const [value, change] = useState(demo.choices[item.id] ?? template?.[1] ?? "");
  const includedIn = collections.filter(
    (collection) => collection.steps?.some(([id]) => id === item.id) === true,
  );
  const page = !inPanel(item);
  const automation = item.kind === "Alerts" || item.kind === "Routines";
  const beside = () => {
    if (!page) {
      (back ?? close)();
    }
  };
  const Title = page ? "h1" : DialogTitle;
  const Description = page ? "p" : DialogDescription;
  const body = (
    <div className="@container/detail grid min-w-0 content-start gap-5 text-sm text-foreground">
      {page && (
        <Button className="justify-self-start" variant="ghost" size="sm" onClick={close}>
          <ArrowLeft /> Discover
        </Button>
      )}
      <div
        className={cn(
          "flex flex-wrap items-center gap-2 text-xs font-medium text-fg-2",
          !page && "-mx-6 -mt-6 border-b border-border py-3 pr-14 pl-6",
        )}
      >
        {back && (
          <Button size="xs" variant="ghost" onClick={back}>
            <ArrowLeft />
            Back
          </Button>
        )}
        <Icon kind={item.kind} />
        {page ? `${item.kind} · ${item.by} · ${status(item, demo)}` : item.kind.slice(0, -1)}
      </div>
      {item.kind !== "Skills" && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Title className="text-[28px] leading-tight font-bold tracking-tight wrap-anywhere">
            {item.title}
          </Title>
          {template ? (
            <Button
              onClick={() => {
                props.createDraft(value);
              }}
            >
              {demo.drafts?.[item.id] ? "Open draft" : "Create draft"}
              <ArrowRight />
            </Button>
          ) : item.steps ? (
            <CollectionAction {...props} />
          ) : item.kind === "Questions" && !missing(item, demo).length ? (
            <RunOnce {...props} beside={beside} />
          ) : (
            <Handoff {...props} context={context} beside={beside} />
          )}
        </div>
      )}
      <div
        className={cn(
          "grid min-w-0 items-start gap-5",
          template && "@min-[880px]/detail:grid-cols-[minmax(0,1fr)_290px]",
        )}
      >
        {template && (
          <TemplatePreview id={item.id} options={template} value={value} change={change} />
        )}
        <div className={cn("grid min-w-0 gap-6", page && "rounded-card bg-card p-5 shadow-card")}>
          {item.kind === "Skills" ? (
            <SkillManager
              {...props}
              result={skillResults[item.id]}
              run={<RunOnce {...props} beside={beside} />}
            >
              {(copy) => (
                <>
                  {includedIn.length > 0 && (
                    <section>
                      <p className="font-medium">Part of</p>
                      <Related items={includedIn} open={open} demo={demo} />
                    </section>
                  )}
                  <Files {...props}>{copy}</Files>
                </>
              )}
            </SkillManager>
          ) : (
            <>
              <section>
                <h3 className="mb-1 text-base font-semibold">{descriptions[item.kind]}</h3>
                <Description className="text-sm leading-6 text-foreground">
                  {item.description}
                </Description>
              </section>
              {item.steps && <Checklist {...props} />}
              {item.sources && <Connector {...props} />}
              {(automation || item.kind === "Data models") && <Setup {...props} />}
              {item.kind === "Data models" && (
                <section>
                  <h3 className="mb-1 text-base font-semibold">How the numbers are defined</h3>
                  <p className="leading-6">{item.example}</p>
                </section>
              )}
              {(item.kind === "Questions" || automation) && (
                <section className="rounded-control bg-background p-4">
                  <h3 className="mb-1 text-xs font-semibold text-fg-2">
                    {item.kind === "Questions" ? "Example answer" : "Example message"} · sample data
                  </h3>
                  <p className="leading-6">{item.example}</p>
                </section>
              )}
              {template && (
                <section>
                  <h3 className="mb-1 text-base font-semibold">How drafts work</h3>
                  <p className="leading-6">
                    {demo.drafts?.[item.id]
                      ? "Your private draft is in Apps. The original template hasn’t changed."
                      : "Create a private draft in Apps with these settings. Edit it yourself or with Dipper. The template stays unchanged."}
                  </p>
                </section>
              )}
              {item.needs && (
                <section>
                  <h3 className="mb-2 text-base font-semibold">What data it uses</h3>
                  <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                    {item.needs.map((source) => {
                      const connector = catalog.find(
                        (other) => other.sources?.some(([name]) => source === name) === true,
                      );
                      return (
                        connector && (
                          <button
                            key={source}
                            type="button"
                            className={cn(
                              "flex items-center gap-1 hover:underline",
                              loading(source, demo) ? "text-good" : "text-warning",
                            )}
                            onClick={() => {
                              open(connector);
                            }}
                          >
                            {loading(source, demo) ? <Check className="size-4" /> : "Needs"}{" "}
                            {connector.title} · {source}
                          </button>
                        )
                      );
                    })}
                  </div>
                </section>
              )}
              {includedIn.length > 0 && (
                <section>
                  <h3 className="text-base font-semibold">Part of</h3>
                  <Related items={includedIn} open={open} demo={demo} />
                </section>
              )}
            </>
          )}
          {item.kind !== "Skills" && (
            <Files {...props}>
              {automation && !missing(item, demo).length && <RunOnce {...props} beside={beside} />}
            </Files>
          )}
          {automation && demo.choices[item.id] !== undefined && <RemoveSetup {...props} />}
        </div>
      </div>
    </div>
  );
  if (page) {
    return (
      <main
        className={cn(
          "mx-auto w-full px-5 py-6 sm:px-8",
          item.steps && "pb-28",
          template ? "max-w-6xl" : "max-w-3xl",
        )}
      >
        {body}
      </main>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(visible) => {
        if (!visible) {
          (back ?? close)();
        }
      }}
    >
      <DialogContent className="inset-y-0 right-0 left-auto h-dvh max-w-full content-start translate-x-0 translate-y-0 overflow-y-auto rounded-none border-0 bg-card shadow-panel sm:max-w-[min(540px,92vw)]">
        {body}
      </DialogContent>
    </Dialog>
  );
}
