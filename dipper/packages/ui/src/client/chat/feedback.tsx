// Thumbs up and down under an answer (concept/chat.md#feedback). A thumb opens a box that says
// where the rating goes, with room for a comment, and nothing is sent until the person sends it.
// The answer's copy button sits beside them.
import type { Rating } from "@dipper/core/browser";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../../vendor/shadcn/popover.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Problem } from "../states/problem.tsx";
import { useAction, type Action } from "../data/action.ts";
import { CopyAnswer } from "./copy-answer.tsx";
import { useFeedback } from "./feedback-tools.ts";

const QUIET_ACTIONS = "[@media(hover:hover)]:opacity-0 hover:opacity-100 focus-within:opacity-100";

const THUMBS = [
  { rating: "up", label: "Good answer", Icon: ThumbsUpIcon },
  { rating: "down", label: "Bad answer", Icon: ThumbsDownIcon },
] as const;

interface BoxProps {
  readonly rating: Rating;
  readonly action: Action;
  readonly onSend: (comment: string) => Promise<void>;
}

/** Says where the rating goes before it is sent, and takes a comment. */
function FeedbackBox({ rating, action, onSend }: BoxProps): ReactNode {
  const [comment, setComment] = useState("");
  const { busy, problem, run } = action;
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    run(async () => onSend(comment));
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2.5 text-[13px]">
      <p className="text-fg-2">
        Sending shares your thumbs {rating} and this conversation with the Dipper team, who read
        them to make answers better. This includes any coworker messages quoted here.
      </p>
      <textarea
        aria-label="Comment (optional)"
        placeholder={rating === "up" ? "What was good? (optional)" : "What was wrong? (optional)"}
        value={comment}
        maxLength={2000}
        rows={3}
        onChange={(event) => {
          setComment(event.target.value);
        }}
        className="resize-none rounded-control border bg-background px-2.5 py-2 text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
      />
      <Problem text={problem === undefined ? undefined : "That didn’t send. Try again."} />
      <Button type="submit" size="sm" disabled={busy} className="self-end">
        Send
      </Button>
    </form>
  );
}

/** The thumbs for one answer, at its right edge. */
interface FeedbackProps {
  /** The answer's place among the conversation's answers, from 0. */
  readonly answer: number;
  /** The answer's Markdown, which its copy button copies. */
  readonly text: string;
  /** The newest answer speaks from the bird, so its thumbs sit level with the bird. */
  readonly besideBird?: boolean;
  /** Older replies show their controls only when someone reaches for them. */
  readonly revealOnHover?: boolean;
}

export function AnswerFeedback(props: FeedbackProps): ReactNode {
  const { answer, text, besideBird = false, revealOnHover = false } = props;
  const { ratings, rate } = useFeedback();
  const [picked, setPicked] = useState<Rating>();
  const action = useAction({ again: true });
  const sent = ratings.get(answer);
  return (
    <Popover
      open={picked !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          setPicked(undefined);
        }
      }}
    >
      {/* The answer stops at 48rem (messages.tsx). Only the buttons are a hover target. */}
      <div className={cn("flex w-full max-w-3xl justify-end", besideBird ? "-mt-12" : "-mt-2")}>
        <PopoverAnchor asChild>
          <div
            role="group"
            aria-label="Copy or rate this answer"
            className={cn("flex gap-0.5", revealOnHover && picked === undefined && QUIET_ACTIONS)}
          >
            <CopyAnswer text={text} />
            {/* Without a way to send one, as in a story, an answer offers no rating. */}
            {rate === undefined
              ? null
              : THUMBS.map(({ rating, label, Icon }) => (
                  <Button
                    key={rating}
                    variant="ghost"
                    size="icon-xs"
                    aria-label={label}
                    aria-pressed={sent === rating}
                    onClick={() => {
                      setPicked(rating);
                    }}
                    className={cn("text-fg-3", sent === rating && "bg-selected text-foreground")}
                  >
                    <Icon />
                  </Button>
                ))}
          </div>
        </PopoverAnchor>
      </div>
      {picked === undefined || rate === undefined ? null : (
        <PopoverContent align="end" className="w-80">
          <FeedbackBox
            rating={picked}
            action={action}
            onSend={async (comment) => {
              await rate(answer, picked, comment);
              setPicked(undefined);
            }}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}
