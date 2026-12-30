// What people ask before they try Dipper, each answer checked against what Dipper does today. The
// questions open in place, and every answer is in the HTML for search engines and AI answers.
import { PlusIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { FOCUS, GITHUB, H2, SPACE, WRAP, useAnchors } from "./parts.tsx";
import { Pond } from "./pond.tsx";
import { useReducedMotion } from "./motion.ts";

const LINK = cn("font-semibold text-foreground underline underline-offset-2", FOCUS);

const QUESTIONS: readonly { readonly ask: string; readonly answer: ReactNode }[] = [
  {
    ask: "Who is Dipper for?",
    answer:
      "Ecommerce and direct-to-consumer brands that sell on Shopify. Nobody on your team needs to know SQL or how to build a dashboard.",
  },
  {
    ask: "What does it connect to?",
    answer:
      "Shopify and the tools around it: Meta, Google and TikTok ads, Klaviyo, Postscript, Google Analytics and Search Console, Okendo, Gorgias, Loop Returns, Fairing and Northbeam.",
  },
  {
    ask: "Can we ask from Claude or ChatGPT?",
    answer:
      "Yes. Once you connect them to Dipper, they use the same definitions as your dashboards and see only what you’ve allowed.",
  },
  {
    ask: "Who can see customer names and emails?",
    answer:
      "Only the people you allow. Everyone else sees the numbers with names and emails hidden, in Dipper and in Claude or ChatGPT.",
  },
  {
    ask: "Where does our data live?",
    answer: "Each brand gets its own Dipper, and its data stays in its own warehouse.",
  },
  {
    ask: "What if Dipper gets something wrong?",
    answer:
      "Tell it in chat. Dipper suggests a note, like what a word means at your company, and uses it once someone on your team approves it. It also records who changed a number’s meaning or a dashboard, so you can go back to any earlier version.",
  },
  {
    ask: "What happens to our work if we leave?",
    answer: "Your definitions, dashboards and notes belong to you, and they go with you.",
  },
  {
    ask: "Can we read the code?",
    answer: (
      <>
        Yes. Dipper’s code is{" "}
        <a href={GITHUB} target="_blank" rel="noopener" className={LINK}>
          on GitHub
        </a>{" "}
        under the{" "}
        <a href={`${GITHUB}/blob/main/LICENSE`} target="_blank" rel="noopener" className={LINK}>
          Elastic License 2.0
        </a>
        .
      </>
    ),
  },
];

function Question({
  ask,
  children,
}: {
  readonly ask: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <li className="border-b border-line-strong/70">
      <details className="group">
        <summary
          className={cn(
            "flex cursor-pointer list-none items-center justify-between gap-6 rounded-[8px] py-5 text-[18px] leading-snug font-semibold tracking-[-0.02em] [&::-webkit-details-marker]:hidden",
            FOCUS,
          )}
        >
          {ask}
          <PlusIcon
            aria-hidden="true"
            className="size-5 shrink-0 text-fg-3 transition-transform duration-200 group-open:rotate-45"
          />
        </summary>
        <p className="max-w-[60ch] pb-6 text-[16px] leading-relaxed text-pretty text-fg-2">
          {children}
        </p>
      </details>
    </li>
  );
}

export function Questions(): ReactNode {
  const anchor = useAnchors();
  const titleId = useId();
  const reduced = useReducedMotion();
  return (
    <section
      id={anchor("questions")}
      aria-labelledby={titleId}
      className={cn(WRAP, SPACE, "scroll-mt-4")}
    >
      <div className="grid gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16">
        <div>
          <h2 id={titleId} className={H2}>
            Questions
          </h2>
          <div className="mt-10 hidden w-[240px] lg:block [&>svg]:w-full">
            <Pond still={reduced} />
          </div>
        </div>
        <ul className="border-t border-line-strong/70">
          {QUESTIONS.map((each) => (
            <Question key={each.ask} ask={each.ask}>
              {each.answer}
            </Question>
          ))}
        </ul>
      </div>
    </section>
  );
}
