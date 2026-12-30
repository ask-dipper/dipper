// The first three parts of the Monday: the data comes in, the weekly review waits in chat, and
// someone asks which revenue number is right. Each one is laid out its own way.
import { ArrowDownIcon, ArrowUpIcon, CircleCheckIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { MOVERS, SOURCE_GROUPS, formatWholeMoney, jobOf } from "./data.ts";
import { CARD, Figure, H2, Ledes, Scene } from "./parts.tsx";
import { Signed, TeamBird } from "./team.tsx";

/** The sources in the order they finished loading. */
const ARRIVALS = SOURCE_GROUPS.toSorted((a, b) => a.updated.localeCompare(b.updated));

/**
 * The morning's loads as a line of stops: down the page on a phone, across it on a wide screen.
 * One rule runs behind the dots.
 */
function Arrivals(): ReactNode {
  return (
    <ol className="relative grid gap-y-7 before:absolute before:inset-y-1 before:left-[5px] before:w-px before:bg-line-strong lg:grid-cols-7 lg:gap-x-5 lg:before:inset-x-0 lg:before:top-[5px] lg:before:bottom-auto lg:before:left-0 lg:before:h-px lg:before:w-auto">
      {ARRIVALS.map((group) => (
        <li
          key={group.kind}
          className="relative grid content-start grid-cols-[11px_minmax(0,1fr)] gap-x-4 lg:grid-cols-1 lg:gap-y-5"
        >
          <span
            aria-hidden="true"
            className="relative mt-1 size-[11px] rounded-full bg-good lg:mt-0"
          />
          <div className="flex flex-col gap-1">
            <span className="text-[12.5px] text-fg-3 tabular-nums">{group.updated}</span>
            <span className="text-[14px] leading-snug font-semibold text-balance">
              {group.names}
            </span>
            <span className="text-[13px] text-fg-2">{group.kind}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Data(): ReactNode {
  const titleId = useId();
  return (
    <Scene id="data" titleId={titleId}>
      <Signed id="data" />
      <div className="mt-6 grid items-end gap-6 lg:grid-cols-2 lg:gap-16">
        <h2 id={titleId} className={H2}>
          Your data is in before you are
        </h2>
        <Ledes text="Dipper pulls in Shopify and the tools around it on a schedule your team sets. Nobody has to download reports and paste them together again." />
      </div>
      <div className="mt-14 sm:mt-16">
        <Arrivals />
      </div>
    </Scene>
  );
}

function Change({ up, children }: { readonly up: boolean; readonly children: ReactNode }) {
  const Arrow = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums",
        up ? "text-good" : "text-bad",
      )}
    >
      <Arrow aria-hidden="true" className="size-3.5" />
      <span>
        <span className="sr-only">{up ? "up " : "down "}</span>
        <span aria-hidden="true">{up ? "+" : "−"}</span>
        {children}
      </span>
    </span>
  );
}

/** The weekly review as it lands in chat, signed by the analyst. */
function ReviewMessage(): ReactNode {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 sm:gap-x-4">
      <TeamBird job={jobOf("review")} size={40} className="mt-1" />
      <div>
        <p className="text-[13px] text-fg-3">
          <span className="font-semibold text-fg-2">Weekly review</span> · Monday, March 9 at 7:00
          AM
        </p>
        <div className={cn(CARD, "mt-2 rounded-tl-[6px] p-6 sm:p-8")}>
          <p className="text-[18px] leading-[1.5] font-semibold tracking-[-0.01em] text-pretty">
            Both channels grew, and online grew most
          </p>
          <p className="mt-2 text-[14px] leading-relaxed text-pretty text-fg-2">
            You made <Figure>$48,210</Figure>, up 6.2% on the week before and 23.9% on the same week
            last year. Online orders rose 4.1%, and new customers 9%.
          </p>
          <h3 className="mt-6 text-[13px] font-semibold">Change from the week before</h3>
          <ul className="mt-2 flex flex-col divide-y divide-line-faint">
            {MOVERS.map((row) => (
              <li
                key={row.name}
                className="flex items-center justify-between gap-4 py-2 text-[14px]"
              >
                <span>{row.name}</span>
                <Change up={row.by >= 0}>{formatWholeMoney(Math.abs(row.by))}</Change>
              </li>
            ))}
          </ul>
          <h3 className="mt-6 text-[13px] font-semibold">What happened</h3>
          <p className="mt-2 text-[14px] leading-relaxed text-pretty text-fg-2">
            The spring email went out Wednesday, the same day sales jumped.
          </p>
        </div>
      </div>
    </div>
  );
}

export function Review(): ReactNode {
  const titleId = useId();
  return (
    <Scene id="review" titleId={titleId}>
      <div className="flex flex-col items-center text-center">
        <Signed id="review" className="text-left" />
        <h2 id={titleId} className={cn(H2, "mt-6 max-w-[20ch]")}>
          The Monday review is waiting in chat
        </h2>
        <Ledes
          className="mt-5 max-w-[52ch] items-center"
          text="Set up a weekly review once, and every Monday Dipper writes up the week before. In between, ask it anything, or have it email you when a number crosses a line, like ROAS dropping under 2."
        />
      </div>
      <div className="mx-auto mt-12 max-w-[640px] sm:mt-14">
        <ReviewMessage />
      </div>
    </Scene>
  );
}

const PLACES = ["Your dashboard", "Chat with Dipper", "Claude", "ChatGPT"] as const;

export function Numbers(): ReactNode {
  const titleId = useId();
  return (
    <Scene id="numbers" titleId={titleId}>
      <Signed id="numbers" />
      <h2 id={titleId} className={cn(H2, "mt-6")}>
        “Which revenue number is right?”
      </h2>
      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <Ledes text="Your team and Dipper write down what each number means at your company. Dashboards and chats use those definitions, and so do Claude and ChatGPT once you connect them to Dipper." />
        <div>
          <p className="text-[13px] font-semibold text-fg-2">What “net revenue” means</p>
          <p className="mt-3 max-w-[30ch] text-[clamp(22px,2.2vw,26px)] leading-snug font-semibold tracking-[-0.02em] text-balance">
            Sales after discounts and returns, plus shipping, before tax.
          </p>
          <h3 className="sr-only">Last week’s net revenue</h3>
          <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {PLACES.map((place) => (
              <li key={place} className={cn(CARD, "flex flex-col justify-between gap-3 p-4")}>
                <span className="text-[13px] text-fg-2">{place}</span>
                <span className="text-[20px] leading-none font-semibold tracking-[-0.02em] tabular-nums">
                  $48,210
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-4 flex items-center gap-2 text-[13px] text-fg-2">
            <CircleCheckIcon aria-hidden="true" className="size-4 text-good" />
            Last week’s net revenue, the same in all four places
          </p>
        </div>
      </div>
    </Scene>
  );
}
