// What an MCP server's tools may do (concept/mcp-servers.md#what-may-run): a setting for the tools
// that only read, one for the rest, and single tools that differ. The workspace's limits and a
// person's own settings use the same controls. A person can't pick anything freer than the limit.
import {
  looserThan,
  stricterOf,
  useIn,
  type McpToolKind,
  type McpToolView,
  type McpUse,
  type McpUses,
  type McpChoiceChange,
} from "@dipper/core/browser";
import { ChevronRightIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { SearchBox } from "../../components/search-box.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { counted } from "../../data/format.ts";

const USES: readonly { readonly value: McpUse; readonly label: string }[] = [
  { value: "allow", label: "Always allow" },
  { value: "ask", label: "Ask first" },
  { value: "never", label: "Never allow" },
];

const labelOf = (use: McpUse): string => USES.find(({ value }) => value === use)?.label ?? use;

const GROUPS: readonly { readonly kind: McpToolKind; readonly title: string; about: string }[] = [
  { kind: "reads", title: "Reads", about: "Tools that only look things up" },
  {
    kind: "changes",
    title: "Changes",
    about: "Tools that can change something, and tools the server doesn’t mark",
  },
];

/** How many of a group's tools show before the person asks for all. */
const FIRST = 20;
/** From this many tools on, a search helps. */
const SEARCHED = 8;

export interface ToolRules {
  /** The settings to change: the workspace's limits, or the person's own. */
  readonly uses: McpUses;
  /** What the person can't loosen. Left out on the workspace's page, which sets it. */
  readonly limits?: McpUses | undefined;
  readonly change: (change: McpChoiceChange) => void;
}

const NO_LIMITS: McpUses = { reads: "allow", changes: "allow", tools: {} };

function UseControl({
  label,
  use,
  chosen = use,
  limit,
  onUse,
}: {
  readonly label: string;
  readonly use: McpUse;
  /** The setting's own value, where the limit makes `use` stricter. */
  readonly chosen?: McpUse;
  readonly limit: McpUse;
  readonly onUse: (use: McpUse) => void;
}): ReactNode {
  const off = `The workspace’s limit is ${labelOf(limit)}.`;
  return (
    <Segmented
      look="view"
      label={label}
      choices={USES.map((each) => ({
        ...each,
        off: looserThan(each.value, limit) ? off : undefined,
      }))}
      value={use}
      onChange={(next) => {
        if (next !== chosen) {
          onUse(next);
        }
      }}
    />
  );
}

/** Puts a setting back to the one it would follow, then goes away. */
function BackButton({
  control,
  label,
  onBack,
  children,
}: {
  readonly control: RefObject<HTMLDivElement | null>;
  readonly label: string;
  readonly onBack: () => void;
  readonly children: string;
}): ReactNode {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 px-2 text-[12.5px] text-fg-2"
      aria-label={label}
      onClick={() => {
        // The keyboard stays on the setting.
        control.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
        onBack();
      }}
    >
      {children}
    </Button>
  );
}

/** Both groups. Without `tools`, only their own settings show. */
export function ToolSettings({
  server,
  tools,
  rules,
}: {
  readonly server: string;
  readonly tools: readonly McpToolView[] | undefined;
  readonly rules: ToolRules;
}): ReactNode {
  const [words, setWords] = useState("");
  const terms = words.toLowerCase().split(/\s+/u).filter(Boolean);
  return (
    <div className="flex flex-col">
      {tools === undefined || tools.length < SEARCHED ? null : (
        <SearchBox
          label={`Search ${counted(tools.length, "tool")} of ${server}`}
          words={words}
          onWords={setWords}
          className="max-w-md"
        />
      )}
      <div className="divide-y">
        {GROUPS.map((group) => (
          <ToolGroup
            key={group.kind}
            {...group}
            server={server}
            tools={tools?.filter(({ kind }) => kind === group.kind)}
            terms={terms}
            rules={rules}
          />
        ))}
      </div>
    </div>
  );
}

function matches({ name, title = "", description }: McpToolView, terms: readonly string[]) {
  const text = `${name} ${title} ${description}`.toLowerCase();
  return terms.every((term) => text.includes(term));
}

interface ToolGroupProps {
  readonly kind: McpToolKind;
  readonly title: string;
  readonly about: string;
  readonly server: string;
  readonly tools: readonly McpToolView[] | undefined;
  readonly terms: readonly string[];
  readonly rules: ToolRules;
}

function ToolGroup({ kind, title, about, server, tools, terms, rules }: ToolGroupProps): ReactNode {
  const { uses, limits = NO_LIMITS, change } = rules;
  const control = useRef<HTMLDivElement>(null);
  const limit = limits[kind];
  return (
    <section aria-label={`${title} of ${server}`} className="flex flex-col gap-2 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 grow basis-56 flex-col gap-0.5">
          <h4 className="text-[13.5px] font-semibold text-foreground">{title}</h4>
          <p className="text-[12.5px] text-fg-2">{about}</p>
          {limit === "allow" ? null : <p className="text-[12px] text-fg-3">{limitText(limit)}</p>}
        </div>
        <div
          ref={control}
          className="flex flex-col-reverse items-start gap-1 sm:flex-row sm:items-center"
        >
          {/* A person's own "allow" adds nothing, so it is the workspace's limit that shows. */}
          {rules.limits === undefined || uses[kind] === "allow" ? null : (
            <BackButton
              control={control}
              label={`Same as workspace for ${title} of ${server}`}
              onBack={() => {
                change({ [kind]: null });
              }}
            >
              Same as workspace
            </BackButton>
          )}
          <UseControl
            label={`${title} of ${server}`}
            use={stricterOf(limit, uses[kind])}
            // Picking the value the limit gives still counts: tools with a freer limit of their own
            // follow it, and it holds if the workspace loosens.
            chosen={uses[kind]}
            limit={limit}
            onUse={(use) => {
              change({ [kind]: use });
            }}
          />
        </div>
      </div>
      {tools === undefined ? null : (
        <GroupTools title={title} tools={tools} terms={terms} rules={rules} />
      )}
    </section>
  );
}

const limitText = (limit: McpUse): string =>
  limit === "never"
    ? "The workspace never allows these. Only a developer or an admin can change that."
    : "The workspace’s limit is Ask first, so you can’t always allow these.";

type GroupToolsProps = Pick<ToolGroupProps, "title" | "terms" | "rules"> & {
  readonly tools: readonly McpToolView[];
};

function GroupTools({ title, tools, terms, rules }: GroupToolsProps): ReactNode {
  const [opened, setOpened] = useState(false);
  const id = useId();
  const searching = terms.length > 0;
  const found = searching ? tools.filter((tool) => matches(tool, terms)) : tools;
  const differ = tools.filter(({ name }) => Object.hasOwn(rules.uses.tools, name)).length;
  if (tools.length === 0) {
    return (
      <p className="text-[12.5px] text-fg-3">This server has no tools of this kind for you.</p>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-fg-3">
        {searching ? (
          <span role="status" className="tabular-nums">
            {found.length} of {counted(tools.length, "tool")} match
          </span>
        ) : (
          <button
            type="button"
            aria-expanded={opened}
            aria-controls={opened ? id : undefined}
            aria-label={`${title}: ${counted(tools.length, "tool")}`}
            className="-ml-1 flex items-center gap-1 rounded-chip px-1 py-0.5 font-medium text-fg-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
            onClick={() => {
              setOpened(!opened);
            }}
          >
            <Chevron open={opened} />
            {counted(tools.length, "tool")}
          </button>
        )}
        {differ === 0 ? null : (
          <span className="tabular-nums">
            {differ} with {differ === 1 ? "its" : "their"} own setting
          </span>
        )}
      </div>
      {opened || searching ? <ToolRows id={id} title={title} tools={found} rules={rules} /> : null}
    </>
  );
}

/** The first tools, and a button for the rest, since a server can have hundreds. */
function ToolRows({
  id,
  title,
  tools,
  rules,
}: Omit<GroupToolsProps, "terms"> & { readonly id: string }): ReactNode {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul id={id} className="flex flex-col divide-y">
        {(all ? tools : tools.slice(0, FIRST)).map((tool) => (
          <ToolRow key={tool.name} tool={tool} rules={rules} />
        ))}
      </ul>
      {all || tools.length <= FIRST ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          aria-label={`Show all ${String(tools.length)} tools in ${title}`}
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {tools.length}
        </Button>
      )}
    </>
  );
}

export function Chevron({ open }: { readonly open: boolean }): ReactNode {
  return (
    <ChevronRightIcon
      aria-hidden="true"
      className={cn(
        "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
        open && "rotate-90",
      )}
    />
  );
}

/** One tool. It follows its group until the person picks something else for it. */
function ToolRow({
  tool,
  rules: { uses, limits = NO_LIMITS, change },
}: {
  readonly tool: McpToolView;
  readonly rules: ToolRules;
}): ReactNode {
  const control = useRef<HTMLDivElement>(null);
  const { name, kind } = tool;
  const limit = useIn(limits, tool);
  const set = (use: McpUse | null): void => {
    change({ tools: { [name]: use } });
  };
  return (
    <li
      aria-label={name}
      className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3 pl-[18px]"
    >
      <ToolWords
        tool={tool}
        note={limit === limits[kind] ? undefined : `The workspace’s limit is ${labelOf(limit)}.`}
      />
      <div
        ref={control}
        className="flex flex-col-reverse items-start gap-1 sm:flex-row sm:items-center"
      >
        {Object.hasOwn(uses.tools, name) ? (
          <BackButton
            control={control}
            label={`Same as group for ${name}`}
            onBack={() => {
              set(null);
            }}
          >
            Same as group
          </BackButton>
        ) : null}
        <UseControl
          label={name}
          use={stricterOf(limit, useIn(uses, tool))}
          chosen={useIn(uses, tool)}
          limit={limit}
          onUse={(use) => {
            set(use === uses[kind] ? null : use);
          }}
        />
      </div>
    </li>
  );
}

/** What the server calls the tool and says of it, as plain text. */
function ToolWords({
  tool: { name, title = name, description },
  note,
}: {
  readonly tool: McpToolView;
  readonly note: string | undefined;
}): ReactNode {
  return (
    <div className="flex min-w-0 grow basis-56 flex-col gap-0.5">
      <p className="text-[13px] font-medium wrap-anywhere text-foreground">
        {title}
        {title === name ? null : <span className="font-normal text-fg-3"> {name}</span>}
      </p>
      {description === "" ? null : (
        <p title={description} className="line-clamp-2 text-[12.5px] wrap-anywhere text-fg-2">
          {description}
        </p>
      )}
      {note === undefined ? null : <p className="text-[12px] text-fg-3">{note}</p>}
    </div>
  );
}
