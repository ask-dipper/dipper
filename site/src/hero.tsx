// The first viewport of the askdipper.com page: the top bar, what Dipper is, and a short
// conversation with Acme's numbers that answers one of three questions.
import { ArrowDownIcon, ArrowUpRightIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { Bird } from "./bird.tsx";
import { EASE, MOVE_MS, useReducedMotion } from "./motion.ts";
import { BarList, ChartHead, LineChart } from "./charts.tsx";
import {
  QUESTIONS,
  RETURNING,
  RETURNS,
  STORE_RETURN_RATE,
  WEEKS,
  formatThousands,
  type QuestionId,
} from "./data.ts";
import {
  Asked,
  FOCUS,
  Figure,
  GITHUB,
  InkLink,
  LEDE,
  QuietButton,
  Suggestions,
  WRAP,
  useAnchors,
} from "./parts.tsx";

function onScroll(update: () => void): () => void {
  window.addEventListener("scroll", update, { passive: true });
  return () => {
    window.removeEventListener("scroll", update);
  };
}

/** Whether the page has scrolled away from the very top. */
function useScrolled(): boolean {
  return useSyncExternalStore(
    onScroll,
    () => window.scrollY > 8,
    () => false,
  );
}

/** A quiet link in the top bar, hidden on a phone where only the bar's button fits. */
function NavLink({
  href,
  external = false,
  children,
}: {
  readonly href: string;
  readonly external?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener" } : {})}
      className={cn(
        "hidden h-10 items-center gap-1 rounded-full px-3.5 text-[14px] font-semibold text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-foreground md:inline-flex",
        FOCUS,
      )}
    >
      {children}
      {external ? <ArrowUpRightIcon aria-hidden="true" className="size-4 text-fg-3" /> : null}
    </a>
  );
}

/**
 * The bar stays pinned to the top. Over the sky at the top of the page it has no background, and
 * once the page scrolls it frosts over so the words under it stay out of the way.
 */
export function TopBar(): ReactNode {
  const anchor = useAnchors();
  const scrolled = useScrolled();
  return (
    <header
      className={cn(
        "sticky top-0 z-30 border-b transition-[background-color,border-color] duration-200",
        scrolled ? "border-line-faint bg-background/80 backdrop-blur-md" : "border-transparent",
      )}
    >
      <div className={cn(WRAP, "flex h-16 items-center gap-4")}>
        <a
          href={`#${anchor("top")}`}
          className={cn("flex items-center rounded-[8px]", FOCUS)}
          aria-label="Dipper, home"
        >
          <span className="text-[20px] font-extrabold tracking-[-0.02em]">Dipper</span>
        </a>
        <nav aria-label="Main" className="ml-auto flex items-center gap-1">
          <NavLink href={`#${anchor("how")}`}>How it works</NavLink>
          <NavLink href={`#${anchor("questions")}`}>Questions</NavLink>
          <NavLink href={GITHUB} external>
            GitHub
          </NavLink>
          <a
            href={`#${anchor("try")}`}
            className={cn(
              "ml-2 inline-flex h-10 items-center rounded-full border border-line-strong px-4 text-[14px] font-semibold transition-colors duration-150 hover:bg-hover",
              FOCUS,
            )}
          >
            Get in touch
          </a>
        </nav>
      </div>
    </header>
  );
}

interface Answer {
  readonly working: string;
  readonly body: ReactNode;
  readonly chart: ReactNode;
}

const pct = (value: number): string => `${String(value)}%`;

const ANSWERS: Record<QuestionId, Answer> = {
  week: {
    working: "Checking last week against the week before and last year…",
    body: (
      <>
        <p>
          You made <Figure>$48,210</Figure> last week, <Figure>6.2% more</Figure> than the week
          before and <Figure>23.9% more</Figure> than the same week last year.
        </p>
        <p>
          Online sales brought most of the rise, and Wednesday was your best day of the year so far,
          at <Figure>$9,870</Figure>.
        </p>
      </>
    ),
    chart: (
      <>
        <ChartHead title="Net revenue by week" legend={["This year", "Last year"]} />
        <LineChart points={WEEKS} format={formatThousands} label="Net revenue by week" reveal />
      </>
    ),
  },
  returns: {
    working: "Looking through 30 days of returns…",
    body: (
      <>
        <p>
          The <strong className="font-bold">Ridge Rain Shell</strong>. <Figure>18.4%</Figure> of
          them came back in the last 30 days, almost twice your store’s <Figure>9.6%</Figure>.
        </p>
        <p>Most came back as size exchanges, so the sale usually stayed with you.</p>
      </>
    ),
    chart: (
      <>
        <ChartHead title="Return rate by product, last 30 days" />
        <div className="pt-6">
          <BarList
            rows={RETURNS.map((r) => ({ name: r.name, value: r.rate }))}
            format={pct}
            label="Share of units returned by product, last 30 days"
            marker={{ value: STORE_RETURN_RATE, label: `Store ${pct(STORE_RETURN_RATE)}` }}
            reveal
          />
        </div>
      </>
    ),
  },
  repeat: {
    working: "Counting returning customers, month by month…",
    body: (
      <>
        <p>
          Yes. Returning customers placed <Figure>34.1%</Figure> of February’s orders, up from{" "}
          <Figure>30.4%</Figure> in September.
        </p>
        <p>The biggest step came in January, right after the holidays.</p>
      </>
    ),
    chart: (
      <>
        <ChartHead title="Orders from returning customers" />
        <LineChart
          points={RETURNING}
          format={(v) => `${Number.isInteger(v) ? String(v) : v.toFixed(1)}%`}
          label="Share of orders from returning customers by month"
          reveal
        />
      </>
    ),
  },
};

type Phase = "working" | "answered";

/**
 * The first answer is there on arrival. Asking again shows the bird at work for a moment, then
 * the answer arrives once.
 */
function usePhase(asked: QuestionId, reduced: boolean): Phase {
  const [answered, setAnswered] = useState<QuestionId>(asked);
  useEffect(() => {
    if (answered === asked) {
      return undefined;
    }
    const timer = setTimeout(
      () => {
        setAnswered(asked);
      },
      reduced ? 0 : 1100,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [asked, answered, reduced]);
  return reduced || answered === asked ? "answered" : "working";
}

function Conversation(): ReactNode {
  const reduced = useReducedMotion();
  const [asked, setAsked] = useState<QuestionId>("week");
  const phase = usePhase(asked, reduced);
  const answer = ANSWERS[asked];
  const question = QUESTIONS.find((q) => q.id === asked)?.ask ?? "";
  const arrive = {
    initial: reduced ? false : { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    exit: reduced ? { opacity: 1 } : { opacity: 0 },
    transition: { duration: reduced ? 0 : MOVE_MS / 1000, ease: EASE },
  } as const;
  return (
    <div className="overflow-hidden rounded-card border border-line-faint bg-card shadow-pop">
      <div className="px-6 pt-8 pb-6 sm:px-10 sm:pt-10">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={asked} {...arrive}>
            <Asked>{question}</Asked>
          </motion.div>
        </AnimatePresence>
        <div className="mt-6 grid gap-4 sm:grid-cols-[36px_minmax(0,1fr)]">
          <div className="pt-0.5">
            <Bird size={36} title="Dipper" working={phase === "working"} />
          </div>
          <div aria-live="polite" className="min-w-0">
            <AnimatePresence mode="wait" initial={false}>
              {phase === "working" ? (
                <motion.p key="working" {...arrive} className="pt-2 text-[14px] text-fg-3">
                  {answer.working}
                </motion.p>
              ) : (
                <motion.div
                  key={`answer-${asked}`}
                  {...arrive}
                  className="grid gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)]"
                >
                  <div className="flex flex-col gap-4 text-[18px] leading-[1.55] text-pretty">
                    {answer.body}
                  </div>
                  <div className="rounded-control bg-background p-4 sm:p-5">{answer.chart}</div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
      <Suggestions
        label="Try asking"
        options={QUESTIONS.map((q) => ({ id: q.id, text: q.ask }))}
        chosen={asked}
        onChoose={setAsked}
        className="sm:px-10"
      />
    </div>
  );
}

/**
 * The big bird beside the promise. It watches the pointer, blinks now and then, and blinks once
 * more when someone clicks it.
 */
function Greeter(): ReactNode {
  const [blinking, setBlinking] = useState(false);
  const reduced = useReducedMotion();
  const shadow = <span aria-hidden="true" className="-mt-3 h-5 w-44 rounded-[50%] bg-water/15" />;
  if (reduced) {
    return (
      <div className="hidden flex-col items-center pr-4 lg:flex">
        <Bird size={220} />
        {shadow}
      </div>
    );
  }
  return (
    <div className="hidden flex-col items-center pr-4 lg:flex">
      <button
        type="button"
        aria-label="Make Dipper blink"
        onClick={() => {
          setBlinking(true);
        }}
        onAnimationEnd={(event) => {
          if (event.animationName === "bird-hover-blink") {
            setBlinking(false);
          }
        }}
        className={cn(
          "cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
          blinking && "motion-safe:[&_[data-bird-eye]]:animate-bird-hover-blink!",
        )}
      >
        <Bird size={220} followsPointer blinks />
      </button>
      {shadow}
    </div>
  );
}

export function Hero(): ReactNode {
  const anchor = useAnchors();
  return (
    <div className={cn(WRAP, "pt-12 pb-16 sm:pt-14 sm:pb-24")}>
      <div className="grid items-center gap-16 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <h1 className="max-w-[18ch] text-[clamp(44px,7vw,84px)] leading-[0.98] font-extrabold tracking-[-0.035em] text-balance">
            A data team
            <br />
            in your browser
          </h1>
          <p className={cn(LEDE, "mt-6 max-w-[54ch]")}>
            Dipper connects to Shopify and the tools around it, like Meta ads and Klaviyo, then
            answers questions about the business whenever you ask. It’s built for ecommerce and
            direct-to-consumer brands.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-2">
            <InkLink href={`#${anchor("try")}`}>Get in touch</InkLink>
            <QuietButton href={`#${anchor("how")}`}>
              How it works
              <ArrowDownIcon aria-hidden="true" className="size-4" />
            </QuietButton>
          </div>
        </div>
        <Greeter />
      </div>
      <div className="mt-12">
        <Conversation />
      </div>
    </div>
  );
}
