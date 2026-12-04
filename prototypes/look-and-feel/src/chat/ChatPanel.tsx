import { ArrowUp, ChevronDown, Maximize2, Square, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Bird } from "@/brand/Bird";
import { CategoryBars } from "@/charts/charts";
import { netRevenueByWeek, person, starterQuestions } from "@/data/sample";
import { formatCompact, formatValue } from "@/lib/format";
import { Button, Kbd } from "@/ui/primitives";
import { AskBox } from "./AskBox";
import { ActivityLine, Answer, ProgressLine, UserBubble } from "./Message";

export type ChatState = "empty" | "working" | "answered";

/** How a new conversation greets someone, such as after "New app". Defaults to questions about the page. */
export type ChatIntro = { line: string; hint: string; suggestions: string[]; placeholder: string };

const defaultIntro = (): ChatIntro => ({
  line: `Hi ${person.name.split(" ")[0]}! What should we dig into?`,
  hint: "Ask about the numbers on Daily pulse.",
  suggestions: starterQuestions,
  placeholder: "Ask a question…",
});

const weekly = netRevenueByWeek.map((w) => ({ week: w.label, netRevenue: w.netRevenue, slot: 1 }));

function Header() {
  return (
    <header className="flex h-14 shrink-0 items-center gap-1.5 px-4">
      <h2 className="flex-1 text-[17px] font-bold tracking-tight text-fg">Ask dipper</h2>
      <Button variant="ghost" size="sm" className="text-fg">
        Recent <ChevronDown />
      </Button>
      <Button variant="ghost" size="iconSm" aria-label="Expand chat">
        <Maximize2 />
      </Button>
      <Button variant="ghost" size="iconSm" aria-label="Close chat">
        <X />
      </Button>
    </header>
  );
}

/** A new conversation: the big bird, one warm line, and questions that fill the box. */
function Empty({ intro }: { intro: ChatIntro }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-6 pb-6 text-center">
      <Bird size={88} />
      <div className="flex flex-col gap-1">
        <p className="text-[18px] font-semibold tracking-tight text-fg">{intro.line}</p>
        <p className="text-[13.5px] text-fg-2">{intro.hint}</p>
      </div>
      <ul className="flex w-full flex-col gap-2">
        {intro.suggestions.map((q) => (
          <li key={q}>
            <button
              type="button"
              className="w-full rounded-control border border-line bg-card px-3.5 py-2.5 text-left text-[13.5px] text-fg hover:bg-hover"
            >
              {q}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Conversation({ state }: { state: Exclude<ChatState, "empty"> }) {
  const working = state === "working";
  // A chat opens at its newest message, where the bird is.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [state]);
  return (
    <div ref={scroller} className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pt-1 pb-4">
      <UserBubble>How did last week compare?</UserBubble>
      <ActivityLine steps={2} />
      <Answer
        text="Net revenue was **$41,200** last week, up 12% on the week before."
        chart={
          <CategoryBars
            data={weekly}
            xKey="week"
            valueKey="netRevenue"
            label="Net revenue"
            slotKey="slot"
            height={180}
            labels={false}
            everyName={false}
            formatAxis={(v) => formatCompact(v, "currency")}
            formatValue={(v) => formatValue(v, "currency")}
          />
        }
        caption="Net revenue by week, last 8 completed weeks, all channels · as of 6:00 AM"
        time="6:02 AM"
      />
      <UserBubble>Which products are driving returns?</UserBubble>
      {working ? (
        <ProgressLine text="Checking returns by product…" />
      ) : (
        <>
          <ActivityLine steps={3} />
          <Answer
            newest
            text={
              "Two products account for most returns this period:\n\n" +
              "- **Packable Rain Shell**: 9.4% return rate, mostly *wrong size*\n" +
              "- **Cozy Hoodie**: 7.2%, up from 5.1% last period\n\n" +
              "Everything else is under 6%."
            }
            sources={3}
            time="6:04 AM"
          />
        </>
      )}
    </div>
  );
}

function Composer({ state, placeholder }: { state: ChatState; placeholder: string }) {
  const working = state === "working";
  return (
    <div className="shrink-0 px-4 pb-4">
      <AskBox
        className="text-[14px]"
        placeholder={working ? "Add to your question…" : state === "empty" ? placeholder : "Ask a follow-up…"}
        action={(send, empty) =>
          working ? (
            <Button variant="outline" size="round" aria-label="Stop" className="size-9">
              <Square className="size-3.5! fill-current" />
            </Button>
          ) : (
            <Button variant="brand" size="round" aria-label="Send" className="size-9" onClick={send} disabled={empty}>
              <ArrowUp className="size-[18px]!" strokeWidth={2.5} />
            </Button>
          )
        }
      />
      <p className="mt-2 flex items-center justify-center gap-1.5 text-[11.5px] text-fg-3">
        <Kbd>⌘J</Kbd> opens and closes this panel
      </p>
    </div>
  );
}

/** Docked beside the content, 400px wide; drag the edge out to 640px. */
export function ChatPanel({ state = "empty", intro = defaultIntro() }: { state?: ChatState; intro?: ChatIntro }) {
  return (
    <aside
      aria-label="Ask dipper"
      className="relative flex h-full w-[var(--chat-width)] shrink-0 flex-col border-l border-line bg-page"
    >
      <div
        aria-hidden
        className="absolute top-1/2 -left-[5px] h-10 w-[9px] -translate-y-1/2 cursor-col-resize rounded-full border border-line bg-card"
      />
      <Header />
      {state === "empty" ? <Empty intro={intro} /> : <Conversation state={state} />}
      <Composer state={state} placeholder={intro.placeholder} />
    </aside>
  );
}
