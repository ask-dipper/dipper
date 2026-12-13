// Storybook only: private context that can carry across conversations.
import { Clock, MessageCircle, Pencil, Play, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { DropdownMenuItem } from "../../vendor/shadcn/dropdown-menu.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MENU_ITEM, MoreMenu } from "../components/more-menu.tsx";
import { useDemoChat } from "./marketplace-chat.ts";
import { date, exampleBook, log, stateOf, type Notebook, type Note } from "./context-sample.ts";

const leadText =
  "Three refunds were missing from Thursday’s payout. Compare their processing dates with Friday’s Shopify load before reporting a shortfall.";
const muted = "text-xs leading-5 text-fg-2";
const link = "inline-flex items-center gap-1 font-medium text-info hover:underline";
interface Props {
  book: Notebook;
  latest: () => Notebook;
  save: (next: Notebook) => void;
  follow: (id: string) => void;
}
export const leadTitle = "Where did the refunds go?";
/** The working note's text: empty once it expires, null once Maya deletes it. */
export function leadOf(book: Notebook): string | null {
  if (book.day >= 14) {
    return "";
  }
  return book.lead === undefined ? leadText : book.lead;
}
export function WorkingNote({ book, save, follow, latest }: Props): ReactNode {
  const start = useDemoChat();
  const [editing, edit] = useState(false);
  const [draft, write] = useState(book.lead ?? leadText);
  const [removing, confirm] = useState(false);
  const current = leadOf(book);
  if (current === null) {
    return null;
  }
  const expired = book.day >= 14;
  function resume(text: string) {
    start({
      title: "Reconcile Shopify refunds",
      prompt: "Continue the refund investigation in a new chat.",
      reply: `Private working note · Expires ${date(14)}\n\n${text}\n\nThis is a lead, not a verified conclusion. I’ll check the next load before drawing conclusions.`,
      choice: {
        question: {
          header: "Next step",
          question: "Which evidence should I compare?",
          options: [
            {
              label: "Friday’s Shopify load",
              description: "Match the three refund IDs to processing dates.",
            },
            { label: "Thursday’s payout", description: "Recheck the original discrepancy first." },
          ],
        },
        finish: (choice) => {
          const now = latest();
          if (now.day >= 14 || now.lead !== book.lead) {
            return "The working note changed or expired. Check Personal in Context before continuing.";
          }
          return choice === "Friday’s Shopify load"
            ? "All three IDs appear in Friday’s sample load. This explains Thursday’s difference, but it doesn’t establish a rule about future refunds. I haven’t saved a shared note."
            : "The three IDs are absent from Thursday’s sample payout. That alone doesn’t show whether a refund was missed. Nothing was saved.";
        },
      },
    });
  }
  return (
    <article className="grid max-w-[68ch] min-w-0 content-start gap-5 wrap-anywhere">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={cn(muted, "flex items-center gap-1")}>
            <Clock className="size-3" />
            Working note · Only you · {expired ? "Expired" : `Expires ${date(14)}`}
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">{leadTitle}</h2>
        </div>
        {!expired && !editing && !removing && (
          <MoreMenu label="More working note actions">
            <DropdownMenuItem
              className={MENU_ITEM}
              onSelect={() => {
                write(current);
                edit(true);
              }}
            >
              <Pencil />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              className={MENU_ITEM}
              variant="destructive"
              onSelect={() => {
                confirm(true);
              }}
            >
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </MoreMenu>
        )}
      </div>
      {expired && (
        <p className="rounded-control bg-warning-bg p-4">
          The working note expired. It won’t be used in new chats.
        </p>
      )}
      {editing ? (
        <label className="grid gap-2">
          Working note
          <textarea
            className="min-h-28 rounded-control border border-input bg-background p-3 leading-6"
            value={draft}
            onChange={(event) => {
              write(event.target.value);
            }}
          />
        </label>
      ) : (
        !expired && <p className="leading-6 wrap-anywhere">{current}</p>
      )}
      <p className={cn(muted, expired && "hidden")}>
        Source:{" "}
        <button
          type="button"
          className={link}
          onClick={() => {
            follow("shopify");
          }}
        >
          Shopify
        </button>{" "}
        · Thursday’s payout · Not saved as a fact
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <Button
              size="sm"
              disabled={!draft.trim()}
              onClick={() => {
                save({ ...book, lead: draft.trim() });
                edit(false);
              }}
            >
              Save working note
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                edit(false);
              }}
            >
              Cancel
            </Button>
          </>
        ) : removing ? (
          <>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                save({ ...book, lead: null });
              }}
            >
              Delete working note
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                confirm(false);
              }}
            >
              Cancel
            </Button>
          </>
        ) : (
          !expired && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                resume(current);
              }}
            >
              <Play />
              Resume in chat
            </Button>
          )
        )}
      </div>
    </article>
  );
}
export function ReviewSuggestion({
  note,
  latest,
  save,
}: Pick<Props, "latest" | "save"> & { note: Note }): ReactNode {
  const ask = useDemoChat();
  function review() {
    ask({
      title: "Remember a trading preference?",
      prompt: "What would you remember from my last two trading reviews?",
      reply: `You asked for this comparison twice. Should I remember the following?\n\n${note.body}\n\nOnly you · ${note.always ? "Always include" : "Reference"} · Review every ${String(note.days)} days once verified.`,
      choice: {
        question: {
          header: "Personal context",
          question: "Save this preference for future chats?",
          options: [
            { label: "Approve", description: "Keep it privately. Verification is separate." },
            {
              label: "Dismiss",
              description: "Discard the suggestion without changing future reports.",
            },
          ],
        },
        finish: (answer) => {
          // The question can stay open while Maya edits or removes the suggestion elsewhere.
          const now = latest();
          if (!now.notes.includes(note)) {
            return "That suggestion changed. Open Context to review the current version.";
          }
          const remaining = now.notes.filter((item) => item !== note);
          if (answer === "Dismiss") {
            save({ ...now, notes: remaining });
            return "Dismissed. I won’t use that suggestion in future chats.";
          }
          if (answer !== "Approve") {
            return "Nothing saved.";
          }
          save({
            ...now,
            notes: [
              log({ ...note, suggested: false }, now, "Approved in chat for personal use."),
              ...remaining,
            ],
          });
          return "Saved to your personal context. It’s unverified. You can check or remove it under Personal.";
        },
      },
    });
  }
  return (
    <Button size="sm" variant="secondary" onClick={review}>
      <MessageCircle />
      Review in chat
    </Button>
  );
}
export function WeeklyReport({ book, latest }: Pick<Props, "book" | "latest">): ReactNode {
  const ask = useDemoChat();
  const saved = book.notes.filter((note) => note.personal && note.suggested !== true);
  function report() {
    // The scripted report only knows how to apply the two sample preferences.
    const relevant = saved.filter(
      (note) =>
        note.type === "Preference" &&
        note.always &&
        (note.id === "summary" || note.id === "preference"),
    );
    const ready = relevant.filter(
      (note) =>
        stateOf(note, book) === "Verified" &&
        exampleBook.notes.some((sample) => sample.id === note.id && sample.body === note.body),
    );
    const pending = relevant.filter((note) => stateOf(note, book) !== "Verified");
    function summary(using: Note[]) {
      const lines = [
        "Net sales were $84,200, up 6% from last week.",
        "Wholesale missed target by 4%.",
      ];
      if (using.some((note) => note.id === "summary")) {
        lines.reverse();
      }
      if (using.some((note) => note.id === "preference")) {
        lines.push("Sales were up 11% from the same week last year.");
      }
      return lines.join(" ");
    }
    const used = ready
      .map((note) => `Context used: ${note.title} · Verified`)
      .concat(
        pending.map(
          (note) => `Needs review: ${note.title} · ${stateOf(note, book)}. I left it out.`,
        ),
      );
    ask({
      title: "Weekly trading · sample data",
      prompt: "Give me my weekly trading summary.",
      reply: [summary(ready), ...used].join("\n\n"),
      ...(ready.length > 0
        ? {
            choice: {
              question: {
                header: "Context used",
                question: "Want to see this answer without a preference?",
                options: [
                  ...ready.map((note) => ({
                    label: `Leave out: ${note.title}`,
                    description: "Only for this answer. Your saved preference stays unchanged.",
                  })),
                  { label: "Keep this answer", description: "Use the summary above." },
                ],
              },
              finish: (answer: string) => {
                const omitted = ready.find((note) => answer === `Leave out: ${note.title}`);
                if (!omitted) {
                  return "I kept the original report.";
                }
                const now = latest();
                return summary(
                  ready.filter(
                    (note) =>
                      note !== omitted &&
                      now.notes.includes(note) &&
                      stateOf(note, now) === "Verified",
                  ),
                );
              },
            },
          }
        : {}),
    });
  }
  return (
    <Button size="sm" variant="ghost" onClick={report}>
      <MessageCircle />
      Try a weekly report
    </Button>
  );
}
