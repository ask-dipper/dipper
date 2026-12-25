// The New app menu on the Apps page (concept/interface.md, "Apps page"): one menu for editors to
// start a dashboard, a document, a spreadsheet, a full-page driver tree, or a custom app.
import { LONGEST_TITLE } from "@dipper/core/browser";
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

/** An app the person names and starts blank, with or without a chat. */
interface Blank {
  readonly kind: string;
  /** A title to show in the empty name field. */
  readonly example: string;
  readonly create: "createDocument" | "createWorkbook";
}

interface Choice {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string;
  /** What the agent is asked, or the blank app to name. */
  readonly start: string | Blank;
}

const CHOICES: readonly Choice[] = [
  {
    icon: LayoutGridIcon,
    label: "Dashboard",
    description: "Charts and KPIs on a grid",
    start: "I'd like to make a new dashboard. Ask me what it should show.",
  },
  {
    icon: FileTextIcon,
    label: "Document",
    description: "Narrative review with live charts and text",
    start: { kind: "document", example: "March business review", create: "createDocument" },
  },
  {
    icon: SheetIcon,
    label: "Spreadsheet",
    description: "Formulas and live warehouse tabs",
    start: { kind: "spreadsheet", example: "Revenue plan", create: "createWorkbook" },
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

/** Two apps with the same title still have distinct URLs. */
function appId(title: string, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replaceAll(/^-|-$/g, "");
  return `${slug || fallback}-${crypto.randomUUID().slice(0, 8)}`;
}

/** The commands that create a blank app, each of which answers with its address. */
type NewAppApi = Readonly<
  Record<Blank["create"], (app: string, title: string) => Promise<{ readonly path: string }>>
>;

interface BlankDialogProps {
  readonly api: NewAppApi;
  readonly blank: Blank;
  readonly onClose: () => void;
}

/** Dialog to name and create a blank app directly without chat. */
function BlankDialog({ api, blank, onClose }: BlankDialogProps): ReactNode {
  const { kind, example, create } = blank;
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
        const { path } = await api[create](appId(title, kind), title);
        navigate(path);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Name</Label>
        <Input
          id={id}
          value={name}
          maxLength={LONGEST_TITLE}
          placeholder={example}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}

function MenuChoice({
  choice: { icon: Icon, label, description, start },
  onSelect,
}: {
  readonly choice: Choice;
  readonly onSelect: () => void;
}): ReactNode {
  return (
    <DropdownMenuItem
      data-dipper-next={typeof start === "string" ? start : undefined}
      className={cn(MENU_ITEM, "items-start py-2")}
      onSelect={onSelect}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-fg-3" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium leading-tight text-foreground">{label}</span>
        <span className="text-caption leading-snug text-fg-3">{description}</span>
      </span>
    </DropdownMenuItem>
  );
}

/** Plain buttons for the blank apps, when chat isn't available to build the other types. */
function BlankButtons({ onPick }: { readonly onPick: (blank: Blank) => void }): ReactNode {
  return (
    <div className="flex items-center gap-2">
      {CHOICES.map(({ icon: Icon, label, start }) =>
        typeof start === "string" ? null : (
          <Button
            key={label}
            size="sm"
            type="button"
            variant="outline"
            className="gap-1.5"
            onClick={() => {
              onPick(start);
            }}
          >
            <Icon aria-hidden="true" className="size-4" />
            {`New ${start.kind}`}
          </Button>
        ),
      )}
    </div>
  );
}

/**
 * Single New app menu for editors. Dashboard, Driver tree, and Custom app start a conversation
 * with the agent; Document and Spreadsheet open a dialog to create a blank draft directly. Without
 * a chat, falls back to plain New document and New spreadsheet buttons.
 */
export function NewAppMenu({ api }: { readonly api: NewAppApi }): ReactNode {
  const ask = usePageChat()?.ask;
  const [blank, setBlank] = useState<Blank>();
  return (
    <>
      {ask === undefined ? (
        <BlankButtons onPick={setBlank} />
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
                  if (typeof choice.start === "string") {
                    ask({ text: choice.start });
                  } else {
                    setBlank(choice.start);
                  }
                }}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {blank === undefined ? null : (
        <BlankDialog
          api={api}
          blank={blank}
          onClose={() => {
            setBlank(undefined);
          }}
        />
      )}
    </>
  );
}
