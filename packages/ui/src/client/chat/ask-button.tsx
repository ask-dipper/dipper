// A button on a page that asks the agent for something new, such as a hub or a metric
// (concept/chat.md#home-page): it opens the chat panel and sends the request as the person's
// message. Without a chat there is nothing to ask, and the button isn't shown.
import { PlusIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { usePageChat } from "../page-chat.ts";

interface AskButtonProps {
  /** Whether the person may have what the button asks for. */
  readonly allowed: boolean;
  /** What the agent is asked, in the person's words. */
  readonly request: string;
  readonly label: string;
  readonly variant: ComponentProps<typeof Button>["variant"];
  readonly className?: string;
}

export function AskButton({
  allowed,
  request,
  label,
  variant,
  className,
}: AskButtonProps): ReactNode {
  const ask = usePageChat()?.ask;
  return !allowed || ask === undefined ? null : (
    <Button
      type="button"
      variant={variant}
      size="sm"
      className={cn("mt-1", className)}
      data-dipper-next={request}
      onClick={() => {
        ask({ text: request });
      }}
    >
      <PlusIcon aria-hidden="true" className="size-4 text-fg-3" />
      {label}
    </Button>
  );
}
