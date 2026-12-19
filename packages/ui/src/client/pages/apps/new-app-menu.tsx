// The New app menu on the Apps page (concept/interface.md, "Apps page"): one menu for editors to
// start a dashboard, a spreadsheet, a full-page driver tree, or a custom app.
import {
  AppWindowIcon,
  ChevronDownIcon,
  FileTextIcon,
  GitForkIcon,
  LayoutGridIcon,
  PlusIcon,
  SheetIcon,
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
import { NewDocument, NewDocumentDialog } from "./new-document.tsx";
import { NewSpreadsheet, NewSpreadsheetDialog } from "./new-spreadsheet.tsx";

const NEW_DASHBOARD = "I'd like to make a new dashboard. Ask me what it should show.";
const NEW_DRIVER_TREE =
  "I'd like to make a new driver tree app as a single full-page driver tree. Ask me which metric to break down and how.";
const NEW_CUSTOM_APP =
  "I'd like to make a new custom app. Ask me what tool I want to build and what data or records it should use.";

interface MenuChoiceProps {
  readonly prompt?: string;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string;
  readonly onSelect: () => void;
}

function MenuChoice({
  prompt,
  icon: Icon,
  label,
  description,
  onSelect,
}: MenuChoiceProps): ReactNode {
  return (
    <DropdownMenuItem
      data-dipper-next={prompt}
      className={cn(MENU_ITEM, "items-start py-2")}
      onSelect={onSelect}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-fg-3" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium leading-tight text-foreground">{label}</span>
        <span className="text-[12px] leading-snug text-fg-3">{description}</span>
      </span>
    </DropdownMenuItem>
  );
}

function NewAppChoices({
  ask,
  onDocument,
  onSpreadsheet,
}: {
  readonly ask: (input: { readonly text: string }) => void;
  readonly onDocument: () => void;
  readonly onSpreadsheet: () => void;
}): ReactNode {
  return (
    <DropdownMenuContent align="end" sideOffset={6} className={cn(MENU, "w-72")}>
      <MenuChoice
        icon={LayoutGridIcon}
        label="Dashboard"
        prompt={NEW_DASHBOARD}
        description="Charts and KPIs on a grid"
        onSelect={() => {
          ask({ text: NEW_DASHBOARD });
        }}
      />
      <MenuChoice
        icon={FileTextIcon}
        label="Document"
        description="Narrative review with live charts and text"
        onSelect={onDocument}
      />
      <MenuChoice
        icon={SheetIcon}
        label="Spreadsheet"
        description="Formulas and live warehouse tabs"
        onSelect={onSpreadsheet}
      />
      <MenuChoice
        icon={GitForkIcon}
        label="Driver tree"
        prompt={NEW_DRIVER_TREE}
        description="Break down a metric by its drivers"
        onSelect={() => {
          ask({ text: NEW_DRIVER_TREE });
        }}
      />
      <MenuChoice
        icon={AppWindowIcon}
        label="Custom app"
        prompt={NEW_CUSTOM_APP}
        description="Interactive tool with custom code and state"
        onSelect={() => {
          ask({ text: NEW_CUSTOM_APP });
        }}
      />
    </DropdownMenuContent>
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
  const [spreadsheetOpen, setSpreadsheetOpen] = useState(false);
  const [documentOpen, setDocumentOpen] = useState(false);

  if (ask === undefined) {
    return (
      <div className="flex items-center gap-2">
        <NewDocument create={createDocument} />
        <NewSpreadsheet create={create} />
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
        <NewAppChoices
          ask={ask}
          onDocument={() => {
            setDocumentOpen(true);
          }}
          onSpreadsheet={() => {
            setSpreadsheetOpen(true);
          }}
        />
      </DropdownMenu>
      <NewDocumentDialog
        open={documentOpen}
        onClose={() => {
          setDocumentOpen(false);
        }}
        create={createDocument}
      />
      <NewSpreadsheetDialog
        open={spreadsheetOpen}
        onClose={() => {
          setSpreadsheetOpen(false);
        }}
        create={create}
      />
    </>
  );
}
