// The kinds of app a person can start blank on the New app page (concept/interface.md, "New app").
import { LONGEST_TITLE } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { NeedsChat } from "../../components/chat-off.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { KINDS, type Kind } from "./kinds.tsx";

export interface NewAppApi {
  readonly createWorkbook: (app: string, title: string) => Promise<{ readonly path: string }>;
  readonly createAnalysis: (app: string, title: string) => Promise<{ readonly path: string }>;
}

/** An app that starts blank: the person names it, and Dipper makes it without the chat. */
interface Blank {
  readonly kind: "spreadsheet" | "notebook";
  readonly placeholder: string;
  readonly create: (api: NewAppApi) => NewAppApi["createWorkbook"];
}

interface Choice {
  readonly kind: Kind;
  readonly description: string;
  /** What the agent is asked, or the blank app the person names. */
  readonly starts: string | Blank;
  /** Whether making one takes reading the warehouse. */
  readonly readsWarehouse?: true;
}

const CHOICES: readonly Choice[] = [
  {
    kind: "dashboard",
    description: "Charts and KPIs on a grid",
    starts: "I'd like to make a new dashboard. Ask me what it should show.",
  },
  {
    kind: "slides",
    description: "Your numbers, ready to present",
    starts: "I'd like to make a new slide deck. Ask me what it's for and who will see it.",
  },
  {
    kind: "spreadsheet",
    description: "Formulas and live data tabs",
    starts: {
      kind: "spreadsheet",
      placeholder: "Revenue plan",
      create: (api) => api.createWorkbook,
    },
  },
  {
    kind: "notebook",
    description: "SQL and Python, step by step",
    starts: {
      kind: "notebook",
      placeholder: "Do late deliveries cost us repeat orders?",
      create: (api) => api.createAnalysis,
    },
    readsWarehouse: true,
  },
  {
    kind: "tree",
    description: "A metric and what moves it",
    starts:
      "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
  },
  {
    kind: "custom",
    description: "Your own tool, built in chat",
    starts:
      "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.",
  },
];

/** Two apps with the same title still have distinct URLs. */
function appId(title: string, kind: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replaceAll(/^-|-$/g, "");
  return `${slug || kind}-${crypto.randomUUID().slice(0, 8)}`;
}

interface BlankDialogProps {
  readonly blank: Blank;
  readonly api: NewAppApi;
  readonly onClose: () => void;
}

/** Names and creates a blank app, without the chat. */
function BlankDialog({ blank, api, onClose }: BlankDialogProps): ReactNode {
  const { kind, placeholder, create } = blank;
  const [name, setName] = useState("");
  const id = useId();
  const title = name.trim();
  return (
    <ActionDialog
      title={`New ${kind}`}
      description="Only you and admins can see it until you share it."
      disabled={title.length === 0}
      submit={{ label: `Create ${kind}`, busy: "Creating…" }}
      onClose={onClose}
      onSubmit={async () => {
        const { path } = await create(api)(appId(title, kind), title);
        navigate(path);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Name</Label>
        <Input
          id={id}
          value={name}
          maxLength={LONGEST_TITLE}
          placeholder={placeholder}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}

function ChoiceCard({
  choice: { kind, description },
  onPick,
}: {
  readonly choice: Choice;
  readonly onPick: () => void;
}): ReactNode {
  const { icon: Icon, ink, label } = KINDS[kind];
  return (
    <button
      type="button"
      className="flex h-full w-full flex-col gap-3 rounded-card bg-card p-4 text-left shadow-card transition-colors hover:bg-hover"
      onClick={onPick}
    >
      <Icon aria-hidden="true" className={cn("size-5", ink)} />
      <span className="flex flex-col gap-0.5">
        <span className="text-body font-semibold text-foreground">{label}</span>
        <span className="text-caption text-fg-2">{description}</span>
      </span>
    </button>
  );
}

interface StartBlankProps {
  readonly api: NewAppApi;
  readonly makesAnalyses: boolean;
}

/**
 * Dashboard, Slides, Driver tree and Custom app start a conversation with the agent. Spreadsheet and
 * Notebook open a dialog that creates a blank draft, so without a chat only they show, with why.
 */
export function StartBlank({ api, makesAnalyses }: StartBlankProps): ReactNode {
  const ask = usePageChat()?.ask;
  const [naming, setNaming] = useState<Blank>();
  const choices = CHOICES.filter(
    ({ starts, readsWarehouse }) =>
      (makesAnalyses || readsWarehouse !== true) &&
      (ask !== undefined || typeof starts !== "string"),
  );
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-title font-semibold tracking-tight text-foreground">Start blank</h2>
      <ul
        aria-label="Start blank"
        className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3"
      >
        {choices.map((choice) => (
          <li key={choice.kind}>
            <ChoiceCard
              choice={choice}
              onPick={() => {
                const { starts } = choice;
                if (typeof starts === "string") {
                  ask?.({ text: starts });
                } else {
                  setNaming(starts);
                }
              }}
            />
          </li>
        ))}
      </ul>
      {ask === undefined ? (
        <NeedsChat needs="Dashboards, slides, driver trees, custom apps and templates need AI chat." />
      ) : null}
      {naming === undefined ? null : (
        <BlankDialog
          blank={naming}
          api={api}
          onClose={() => {
            setNaming(undefined);
          }}
        />
      )}
    </section>
  );
}
