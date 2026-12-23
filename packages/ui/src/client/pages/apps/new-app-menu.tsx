// The New app menu on the Apps page (concept/interface.md, "Apps page"): one menu for editors to
// start a dashboard, a spreadsheet, a full-page driver tree, or a custom app.
import {
  AppWindowIcon,
  ChevronDownIcon,
  GitForkIcon,
  LayoutGridIcon,
  PlusIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { MENU, MENU_ITEM } from "../../components/more-menu.tsx";
import { usePageChat } from "../../page-chat.ts";
import {
  DOCUMENT,
  NamedAppButton,
  NamedAppDialog,
  SPREADSHEET,
  type NamedAppSpec,
} from "./new-named-app.tsx";

interface Choice {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string;
  /** What picking it does: asks the agent this, or opens the dialog that names a blank app. */
  readonly start: string | NamedAppSpec;
}

const CHOICES: readonly Choice[] = [
  {
    icon: LayoutGridIcon,
    label: "Dashboard",
    description: "Charts and KPIs on a grid",
    start: "I'd like to make a new dashboard. Ask me what it should show.",
  },
  {
    icon: DOCUMENT.icon,
    label: "Document",
    description: "Narrative review with live charts and text",
    start: DOCUMENT,
  },
  {
    icon: SPREADSHEET.icon,
    label: "Spreadsheet",
    description: "Formulas and live warehouse tabs",
    start: SPREADSHEET,
  },
  {
    icon: GitForkIcon,
    label: "Driver tree",
    description: "Break down a metric by its drivers",
    start:
      "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.",
  },
  {
    icon: AppWindowIcon,
    label: "Custom app",
    description: "Interactive tool with custom code and state",
    start:
      "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.",
  },
];

function MenuChoice({
  choice: { icon: Icon, label, description, start },
  ask,
  onName,
}: {
  readonly choice: Choice;
  readonly ask: (input: { readonly text: string }) => void;
  readonly onName: (spec: NamedAppSpec) => void;
}): ReactNode {
  return (
    <DropdownMenuItem
      data-dipper-next={typeof start === "string" ? start : undefined}
      className={cn(MENU_ITEM, "items-start py-2")}
      onSelect={() => {
        if (typeof start === "string") {
          ask({ text: start });
        } else {
          onName(start);
        }
      }}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-fg-3" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium leading-tight text-foreground">{label}</span>
        <span className="text-[12px] leading-snug text-fg-3">{description}</span>
      </span>
    </DropdownMenuItem>
  );
}

/**
 * Single New app menu for editors. Dashboard, Driver tree, and Custom app start a conversation
 * with the agent; Document and Spreadsheet open dialogs to create blank drafts directly. Without a
 * chat, falls back to plain New document and New spreadsheet buttons.
 */
export function NewAppMenu({
  create,
  createDocument,
}: {
  readonly create: Api["createWorkbook"];
  readonly createDocument: Api["createDocument"];
}): ReactNode {
  const ask = usePageChat()?.ask;
  const [naming, setNaming] = useState<NamedAppSpec>();

  if (ask === undefined) {
    return (
      <div className="flex items-center gap-2">
        <NamedAppButton spec={DOCUMENT} create={createDocument} />
        <NamedAppButton spec={SPREADSHEET} create={create} />
      </div>
    );
  }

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
          {CHOICES.map((choice) => (
            <MenuChoice key={choice.label} choice={choice} ask={ask} onName={setNaming} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {naming === undefined ? null : (
        <NamedAppDialog
          spec={naming}
          onClose={() => {
            setNaming(undefined);
          }}
          create={naming === DOCUMENT ? createDocument : create}
        />
      )}
    </>
  );
}
