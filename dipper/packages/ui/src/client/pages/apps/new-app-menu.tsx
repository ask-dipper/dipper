// The New app menu on the Apps page (concept/interface.md, "Apps page"): one menu for editors to
// start a dashboard, a spreadsheet, a full-page driver tree, or a custom app.
import { LONGEST_TITLE } from "@dipper/core/browser";
import {
  AppWindowIcon,
  ChevronDownIcon,
  GitForkIcon,
  LayoutGridIcon,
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

interface Choice {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string;
  /** What the agent is asked. None for a spreadsheet, which the person names and starts blank. */
  readonly ask?: string;
}

const CHOICES: readonly Choice[] = [
  {
    icon: LayoutGridIcon,
    label: "Dashboard",
    description: "Charts and KPIs on a grid",
    ask: "I'd like to make a new dashboard. Ask me what it should show.",
  },
  {
    icon: SheetIcon,
    label: "Spreadsheet",
    description: "Formulas and live warehouse tabs",
  },
  {
    icon: GitForkIcon,
    label: "Driver tree",
    description: "Break down a metric by its drivers",
    ask: "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
  },
  {
    icon: AppWindowIcon,
    label: "Custom app",
    description: "Interactive tool with custom code and state",
    ask: "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.",
  },
];

/** Two apps with the same title still have distinct URLs. */
function appId(title: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replaceAll(/^-|-$/g, "");
  return `${slug || "spreadsheet"}-${crypto.randomUUID().slice(0, 8)}`;
}

interface NewAppApi {
  readonly createWorkbook: (app: string, title: string) => Promise<{ readonly path: string }>;
}

interface SpreadsheetDialogProps {
  readonly api: NewAppApi;
  readonly onClose: () => void;
}

/** Names and creates a blank spreadsheet, without the chat. */
function SpreadsheetDialog({ api, onClose }: SpreadsheetDialogProps): ReactNode {
  const [name, setName] = useState("");
  const id = useId();
  const title = name.trim();
  return (
    <ActionDialog
      title="New spreadsheet"
      description="Only you and admins can see it until you share it."
      disabled={title.length === 0}
      submit={{ label: "Create spreadsheet", busy: "Creating…" }}
      onClose={onClose}
      onSubmit={async () => {
        const { path } = await api.createWorkbook(appId(title), title);
        navigate(path);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Name</Label>
        <Input
          id={id}
          value={name}
          maxLength={LONGEST_TITLE}
          placeholder="Revenue plan"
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

/**
 * Single New app menu for editors. Dashboard, Driver tree, and Custom app start a conversation
 * with the agent; Spreadsheet opens a dialog to create a blank draft directly. Without a chat, only
 * a New spreadsheet button shows.
 */
export function NewAppMenu({ api }: { readonly api: NewAppApi }): ReactNode {
  const ask = usePageChat()?.ask;
  const [naming, setNaming] = useState(false);
  return (
    <>
      {ask === undefined ? (
        <Button
          size="sm"
          type="button"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            setNaming(true);
          }}
        >
          <SheetIcon aria-hidden="true" className="size-4" />
          New spreadsheet
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" className="gap-1.5">
              <PlusIcon aria-hidden="true" className="size-4" />
              New app
              <ChevronDownIcon aria-hidden="true" className="size-3.5 opacity-75" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className={cn(MENU, "w-72")}>
            {CHOICES.map((choice) => (
              <MenuChoice
                key={choice.label}
                choice={choice}
                onSelect={() => {
                  if (choice.ask === undefined) {
                    setNaming(true);
                  } else {
                    ask({ text: choice.ask });
                  }
                }}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {naming ? (
        <SpreadsheetDialog
          api={api}
          onClose={() => {
            setNaming(false);
          }}
        />
      ) : null}
    </>
  );
}
