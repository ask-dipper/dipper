// The company's entries in the list: under their topic or what they are about, each with its title,
// where it came from and when Dipper reads it.
import type { AppSummary, ContextItem, NoteView } from "@dipper/core/browser";
import type { LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { markdownPreview } from "../../components/markdown-preview.ts";
import { Tag } from "../../components/tag.tsx";
import type { Clock } from "../../data/clock.ts";
import type { KnowledgeEntry } from "../../data/knowledge-link.ts";
import {
  aboutWords,
  COMPANY,
  fromWords,
  groupsOf,
  KINDS,
  USES,
  whenWords,
  type Group,
} from "./entries.ts";

interface RowProps {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly excerpt: string;
  readonly facts: readonly (string | undefined)[];
  readonly open: boolean;
  readonly onOpen: () => void;
  /** Tags at the end of the row. */
  readonly children?: ReactNode;
}

function Row({ icon: Icon, title, excerpt, facts, open, onOpen, children }: RowProps): ReactNode {
  const preview = markdownPreview(excerpt);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onOpen}
        className={cn(
          "flex w-full items-start gap-3 px-5 py-3.5 text-left hover:bg-hover",
          open && "bg-selected hover:bg-selected",
        )}
      >
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-3" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-medium wrap-anywhere text-foreground">{title}</span>
          {preview === "" || preview === title ? null : (
            <span className="line-clamp-2 text-label wrap-anywhere text-fg-2">{preview}</span>
          )}
          <span className="text-caption text-fg-3">
            {facts.filter((fact) => fact !== undefined && fact !== "").join(" · ")}
          </span>
        </span>
        {children}
      </button>
    </li>
  );
}

/** The heading's own words needn't stand in each row below it. */
const aboutUnder = (item: ContextItem, apps: readonly AppSummary[], heading: string) => {
  const about = aboutWords(item, apps);
  return about === heading || about === COMPANY ? undefined : about;
};

interface ListProps {
  readonly items: readonly ContextItem[];
  /** The topic the list is narrowed to, or "". */
  readonly topic: string;
  readonly open: KnowledgeEntry | undefined;
  readonly me: string | null;
  readonly clock: Clock;
  readonly apps: readonly AppSummary[];
  readonly onToggle: (id: string) => void;
}

function EntryGroup({
  group: { name, items },
  open,
  me,
  clock,
  apps,
  onToggle,
}: Omit<ListProps, "items" | "topic"> & { readonly group: Group }): ReactNode {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="bg-sunken px-5 py-2 text-caption font-semibold text-fg-2">
        {name}
      </h2>
      <ul aria-labelledby={id} className="divide-y">
        {items.map((item) => (
          <Row
            key={item.id}
            icon={KINDS[item.type].icon}
            title={item.title}
            excerpt={item.excerpt}
            facts={[
              KINDS[item.type].one,
              whenWords(item, clock),
              aboutUnder(item, apps, name),
              fromWords(item, me, clock),
              USES[item.activation].short,
            ]}
            open={item.id === open?.id}
            onOpen={() => {
              onToggle(item.id);
            }}
          >
            {item.corrected === true ? <Tag>Corrected</Tag> : null}
            {item.audience === undefined ? null : <Tag>Some people</Tag>}
            {item.activation === "on_demand" ? null : (
              <Tag tone="accent">
                {item.activation === "automatic"
                  ? "Dipper follows this"
                  : item.alwaysFor === undefined
                    ? "In every answer"
                    : "In some people’s answers"}
              </Tag>
            )}
          </Row>
        ))}
      </ul>
    </section>
  );
}

export function EntryList({ items, topic, ...props }: ListProps): ReactNode {
  return groupsOf(items, topic, props.apps).map((group) => (
    <EntryGroup key={group.name} group={group} {...props} />
  ));
}

export function DraftList({
  drafts,
  open,
  apps,
  onToggle,
}: {
  readonly drafts: readonly NoteView[];
  readonly open: NoteView | undefined;
  readonly apps: readonly AppSummary[];
  readonly onToggle: (draft: NoteView) => void;
}): ReactNode {
  return (
    <ul className="divide-y">
      {drafts.map((draft) => (
        <Row
          key={draft.revision}
          icon={KINDS.note.icon}
          title={draft.title}
          excerpt={draft.text}
          facts={[aboutWords({ type: "note", subjects: draft.subjects }, apps)]}
          open={draft.revision === open?.revision}
          onOpen={() => {
            onToggle(draft);
          }}
        >
          <Tag>Only you</Tag>
        </Row>
      ))}
    </ul>
  );
}
