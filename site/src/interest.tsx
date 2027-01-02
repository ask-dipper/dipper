// The end of the page, at dusk: how to try Dipper, and the form that starts it. The form posts to
// the site's own /api/interest (worker/index.ts). With the page's script it sends in place and
// thanks the person here; without it, the browser posts the form and lands on /thanks.
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Bird } from "./bird.tsx";
import { cn } from "./cn.ts";
import { FIELD_LIMITS, TRAP_FIELD } from "./interest-fields.ts";
import { FOCUS, H2, INK, LEDE, SPACE, WRAP, useAnchors } from "./parts.tsx";

const STEPS: readonly { readonly title: string; readonly text: string }[] = [
  {
    title: "Tell us about your brand",
    text: "A line or two in the form is plenty.",
  },
  {
    title: "Try it on a demo store",
    text: "We can invite you to a Dipper with a demo brand’s data. Sign in with Google, ask it questions and open its dashboards.",
  },
  {
    title: "Talk about your own",
    text: "If Dipper would help, we’ll talk about setting it up with your own data.",
  },
];

type Status =
  | { readonly kind: "editing" }
  | { readonly kind: "sending" }
  | { readonly kind: "sent" }
  | { readonly kind: "failed"; readonly message: string };

const UNSENT = "That didn’t send. Try again in a minute.";

/** The Worker's own words for a send it turned down, or plain ones when something else answered. */
async function failure(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
    ? body.message
    : UNSENT;
}

/** Sends the form in place and reports how it went. */
function useSend(): {
  readonly status: Status;
  readonly send: (event: FormEvent<HTMLFormElement>) => void;
} {
  const [status, setStatus] = useState<Status>({ kind: "editing" });
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus({ kind: "sending" });
    fetch(form.action, {
      method: "POST",
      body: new FormData(form),
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        setStatus(
          response.ok ? { kind: "sent" } : { kind: "failed", message: await failure(response) },
        );
      })
      .catch(() => {
        setStatus({ kind: "failed", message: UNSENT });
      });
  };
  return { status, send };
}

const FIELD = cn(
  "w-full rounded-control border border-line-strong bg-background px-3.5 text-[16px] text-foreground placeholder:text-fg-3 sm:text-[14px]",
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
);

function Label({
  htmlFor,
  children,
  optional = false,
}: {
  readonly htmlFor: string;
  readonly children: ReactNode;
  readonly optional?: boolean;
}): ReactNode {
  return (
    <label htmlFor={htmlFor} className="text-[13px] font-semibold">
      {children}
      {optional ? <span className="font-normal text-fg-3"> (optional)</span> : null}
    </label>
  );
}

/** Takes focus when it replaces the form, so a keyboard or screen reader lands on the thanks. */
function Sent(): ReactNode {
  const focus = (heading: HTMLHeadingElement | null): void => {
    heading?.focus();
  };
  return (
    <div className="flex flex-col items-start gap-4 py-6">
      <Bird size={56} blinks />
      <h3
        ref={focus}
        tabIndex={-1}
        className="rounded-[4px] text-[20px] font-bold tracking-[-0.02em] focus:outline-none"
      >
        Thanks, we’ll be in touch
      </h3>
      <p className="text-[14px] leading-relaxed text-fg-2">We’ll reply to the email you gave us.</p>
    </div>
  );
}

function InterestForm(): ReactNode {
  const { status, send } = useSend();
  const id = useId();
  const errorId = `${id}-error`;
  if (status.kind === "sent") {
    return <Sent />;
  }
  const failed = status.kind === "failed";
  return (
    <form
      method="post"
      action="/api/interest"
      onSubmit={send}
      aria-describedby={failed ? errorId : undefined}
      className="flex flex-col gap-5"
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-email`}>Email</Label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          required
          autoComplete="email"
          maxLength={FIELD_LIMITS.email}
          className={cn(FIELD, "h-11")}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-brand`} optional>
          Your brand or its website
        </Label>
        <input
          id={`${id}-brand`}
          name="brand"
          type="text"
          autoComplete="organization"
          maxLength={FIELD_LIMITS.brand}
          className={cn(FIELD, "h-11")}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-note`} optional>
          What would you want to ask Dipper?
        </Label>
        <textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={FIELD_LIMITS.note}
          className={cn(FIELD, "resize-y py-2.5 leading-relaxed")}
        />
      </div>
      {/* People leave this empty because they never see it. A form that fills it is a bot's. */}
      <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
        <label htmlFor={`${id}-website`}>Leave this empty</label>
        <input
          id={`${id}-website`}
          name={TRAP_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-1">
        <button
          type="submit"
          disabled={status.kind === "sending"}
          className={cn(INK, "disabled:opacity-60")}
        >
          {status.kind === "sending" ? "Sending…" : "Send"}
        </button>
        <p className="text-[12.5px] text-fg-3">
          We’ll only use this to reply to you.{" "}
          <a
            href="/privacy"
            className={cn(
              "rounded-[4px] underline underline-offset-[0.2em] hover:text-foreground",
              FOCUS,
            )}
          >
            Privacy
          </a>
        </p>
      </div>
      {failed ? (
        <p id={errorId} role="alert" className="text-[13px] font-semibold text-bad">
          {status.message}
        </p>
      ) : null}
    </form>
  );
}

export function Interest(): ReactNode {
  const anchor = useAnchors();
  const titleId = useId();
  return (
    <section
      id={anchor("try")}
      aria-labelledby={titleId}
      className={cn(WRAP, SPACE, "scroll-mt-4")}
    >
      <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-16">
        <div>
          <h2 id={titleId} className={H2}>
            Try Dipper
          </h2>
          <p className={cn(LEDE, "mt-5 max-w-[44ch]")}>
            Dipper is new, and we’re showing it to a few brands at a time.
          </p>
          <ol className="mt-10 flex flex-col gap-7">
            {STEPS.map((step, index) => (
              <li key={step.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-4">
                <span
                  aria-hidden="true"
                  className="grid size-9 place-items-center rounded-full border border-line-strong text-[14px] font-bold tabular-nums"
                >
                  {index + 1}
                </span>
                <div className="pt-1.5">
                  <h3 className="text-[18px] leading-snug font-semibold tracking-[-0.02em]">
                    {step.title}
                  </h3>
                  <p className="mt-1 max-w-[46ch] text-[14px] leading-relaxed text-pretty text-fg-2">
                    {step.text}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="relative rounded-card border border-line-faint bg-card p-6 shadow-card sm:p-8">
          <InterestForm />
        </div>
      </div>
    </section>
  );
}
