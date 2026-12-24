// The app's frame with Inbox added to the top bar, before Home and Apps. A copy of
// shell/top-bar.tsx, since the real one lists its pages itself. The strip above it switches whose
// inbox shows, so both sides of a message can be seen.
import { topPage } from "@dipper/core/browser";
import { InboxIcon, MessageCircleIcon, SearchIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { sampleSession } from "../../../../stories/sample.ts";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Bird } from "../../brand/bird.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { Kbd } from "../../navigation/kbd.tsx";
import { searchKeys } from "../../navigation/keys.ts";
import { PAGE_ICONS } from "../../navigation/pages.ts";
import { AvatarMenu } from "../../shell/avatar-menu.tsx";
import { PEOPLE, PERSON_IDS } from "./data.ts";
import { waitsOn, type Inbox, type PersonId } from "./model.ts";

const signOut = async (): Promise<void> => Promise.resolve();

interface PageButtonProps {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly current?: boolean;
  readonly mark?: ReactNode;
}

function PageButton({
  icon: Icon,
  title,
  current = false,
  mark = null,
}: PageButtonProps): ReactNode {
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      className={cn(
        "relative flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-2 outline-none transition-colors duration-150 hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring [&_svg]:size-4",
        current && "text-brand-strong hover:text-brand-strong",
      )}
    >
      <Icon />
      <span className={cn(!current && "max-sm:sr-only")}>{title}</span>
      {mark}
      {current ? (
        <span className="absolute inset-x-2.5 -bottom-3 h-0.5 rounded-full bg-brand" />
      ) : null}
    </button>
  );
}

/** A number while something waits for an answer, a dot for anything else unread. */
function InboxMark({ inbox }: { readonly inbox: Inbox }): ReactNode {
  const { me, conversations } = inbox;
  const open = conversations.filter(({ done }) => !done.includes(me));
  const waiting = open.filter((each) => waitsOn(each, me)).length;
  if (waiting > 0) {
    return (
      <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-tint px-1 text-[11px] font-semibold text-brand-strong tabular-nums">
        {waiting}
        <span className="sr-only"> waiting for you</span>
      </span>
    );
  }
  return open.some(({ unread }) => unread.includes(me)) ? (
    <span className="flex items-center">
      <span aria-hidden="true" className="size-2 rounded-full bg-brand" />
      <span className="sr-only">Unread messages</span>
    </span>
  ) : null;
}

const CHROME: Readonly<Record<`--${string}`, string>> = { "--chrome": "6rem" };

interface FrameProps {
  readonly inbox: Inbox;
  readonly onViewAs: (person: PersonId) => void;
  /** More switches for the strip. */
  readonly controls?: ReactNode;
  readonly asking?: boolean;
  readonly onAsk: () => void;
  readonly children: ReactNode;
}

export function Frame({
  inbox,
  onViewAs,
  controls = null,
  asking = false,
  onAsk,
  children,
}: FrameProps): ReactNode {
  const { email, name } = PEOPLE[inbox.me];
  return (
    <div className="flex h-screen flex-col" style={CHROME}>
      <aside
        aria-label="Prototype controls"
        className="flex min-h-10 shrink-0 flex-wrap items-center justify-center gap-x-5 gap-y-1 border-b bg-sunken px-4 py-1 text-[12.5px] text-fg-2"
      >
        <span className="flex items-center gap-2">
        Viewing as
        <Segmented
          look="range"
          label="Viewing as"
          value={inbox.me}
          onChange={onViewAs}
          choices={PERSON_IDS.map((id) => ({ value: id, label: PEOPLE[id].first }))}
        />
        </span>
        {controls}
      </aside>
      <header className="z-30 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b bg-card px-4 max-sm:grid-cols-[auto_1fr_auto] max-sm:gap-1 lg:grid-cols-[1fr_18rem_1fr] xl:grid-cols-[1fr_minmax(240px,560px)_1fr]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="mr-1 shrink-0">
            <Bird size={32} />
          </span>
          <nav aria-label="Pages" className="flex shrink-0 items-center gap-1">
            <PageButton
              icon={InboxIcon}
              title="Inbox"
              current
              mark={<InboxMark inbox={inbox} />}
            />
            <PageButton icon={PAGE_ICONS.home} title={topPage("home").title} />
            <PageButton icon={PAGE_ICONS.apps} title={topPage("apps").title} />
          </nav>
        </div>
        <div className="flex size-8 items-center justify-center gap-2.5 rounded-full bg-sunken text-[13px] text-fg-3 max-sm:ml-auto lg:w-full lg:justify-start lg:px-3.5">
          <SearchIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="hidden flex-1 truncate lg:block">Ask Dipper or search…</span>
          <span className="hidden lg:contents">
            <Kbd>{searchKeys()}</Kbd>
          </span>
        </div>
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            aria-pressed={asking}
            onClick={onAsk}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-2 hover:bg-hover hover:text-foreground [&_svg]:size-4",
              asking && "bg-brand-tint text-brand-strong hover:bg-brand-tint",
            )}
          >
            <MessageCircleIcon /> <span className="max-sm:sr-only">Ask</span>
          </button>
          <AvatarMenu session={sampleSession({ current: email }, name)} api={{ signOut }} />
        </div>
      </header>
      {children}
    </div>
  );
}
