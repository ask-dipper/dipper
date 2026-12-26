// The New app menu on the Apps page (concept/interface.md, "Apps page"): one menu for editors to
// start a dashboard, a spreadsheet, an analysis, a full-page driver tree, or a custom app.
import { LONGEST_TITLE } from "@dipper/core/browser";
import {
  AppWindowIcon,
  ChevronDownIcon,
  GitForkIcon,
  LayoutGridIcon,
  NotebookPenIcon,
  PlusIcon,
  SheetIcon,
  type LucideIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../vendor/shadcn/dropdown-menu.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { MENU, MENU_ITEM } from "../../components/more-menu.tsx";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";

interface NewAppApi {
  readonly createWorkbook: (app: string, title: string) => Promise<{ readonly path: string }>;
  readonly createAnalysis: (app: string, title: string) => Promise<{ readonly path: string }>;
}

/** An app that starts blank: the person names it, and Dipper makes it without the chat. */
interface Blank {
  readonly kind: "spreadsheet" | "analysis";
  readonly placeholder: string;
  readonly create: (api: NewAppApi) => NewAppApi["createWorkbook"];
}

interface Choice {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string;
  /** What the agent is asked, or the blank app the person names. */
  readonly starts: string | Blank;
  /** Whether making one takes reading the warehouse. */
  readonly readsWarehouse?: true;
}

const CHOICES: readonly Choice[] = [
  {
    icon: LayoutGridIcon,
    label: "Dashboard",
    description: "Charts and KPIs on a grid",
    starts: "I'd like to make a new dashboard. Ask me what it should show.",
  },
  {
    icon: SheetIcon,
    label: "Spreadsheet",
    description: "Formulas and live warehouse tabs",
    starts: {
      kind: "spreadsheet",
      placeholder: "Revenue plan",
      create: (api) => api.createWorkbook,
    },
  },
  {
    icon: NotebookPenIcon,
    label: "Analysis",
    description: "SQL and Python on any table",
    starts: {
      kind: "analysis",
      placeholder: "Do late deliveries cost us repeat orders?",
      create: (api) => api.createAnalysis,
    },
    readsWarehouse: true,
  },
  {
    icon: GitForkIcon,
    label: "Driver tree",
    description: "Break down a metric by its drivers",
    starts:
      "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
  },
  {
    icon: AppWindowIcon,
    label: "Custom app",
    description: "Interactive tool with custom code and state",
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

function MenuChoice({
  choice: { icon: Icon, label, description },
  onSelect,
}: {
  readonly choice: Choice;
  readonly onSelect: () => void;
}): ReactNode {
  return (
    <DropdownMenuItem className={cn(MENU_ITEM, "items-start py-2")} onSelect={onSelect}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-fg-3" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium leading-tight text-foreground">{label}</span>
        <span className="text-caption leading-snug text-fg-3">{description}</span>
      </span>
    </DropdownMenuItem>
  );
}

interface NewAppMenuProps {
  readonly api: NewAppApi;
  readonly makesAnalyses: boolean;
}

/**
 * The New app menu for editors. Dashboard, Driver tree, and Custom app start a conversation with
 * the agent. Spreadsheet and Analysis open a dialog that creates a blank draft, so without a chat
 * the menu has only them.
 */
export function NewAppMenu({ api, makesAnalyses }: NewAppMenuProps): ReactNode {
  const ask = usePageChat()?.ask;
  const [naming, setNaming] = useState<Blank>();
  const choices = CHOICES.filter(
    ({ starts, readsWarehouse }) =>
      (makesAnalyses || readsWarehouse !== true) &&
      (ask !== undefined || typeof starts !== "string"),
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="sm" className="gap-1.5">
            <PlusIcon aria-hidden="true" className="size-4" />
            New app
            <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-75" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className={cn(MENU, "w-72")}>
          {choices.map((choice) => (
            <MenuChoice
              key={choice.label}
              choice={choice}
              onSelect={() => {
                const { starts } = choice;
                if (typeof starts === "string") {
                  ask?.({ text: starts });
                } else {
                  setNaming(starts);
                }
              }}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {naming === undefined ? null : (
        <BlankDialog
          blank={naming}
          api={api}
          onClose={() => {
            setNaming(undefined);
          }}
        />
      )}
    </>
  );
}
