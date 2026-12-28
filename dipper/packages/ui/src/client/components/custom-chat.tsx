import { MessageCircleIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { usePageChat } from "../page-chat.ts";

/** Offer chat beside preset choices without sending a message or submitting the form. */
export function CustomChat({
  draft,
  disabled,
  onClose,
  variant,
}: {
  readonly draft: string;
  readonly disabled: boolean;
  readonly onClose: () => void;
  readonly variant: "ghost" | "outline";
}): ReactNode {
  const askAbout = usePageChat()?.askAbout;
  if (!askAbout) {
    return null;
  }
  return (
    <Button
      type="button"
      disabled={disabled}
      variant={variant}
      size="sm"
      className="justify-start gap-2 px-2"
      onClick={() => {
        onClose();
        askAbout({ draft });
      }}
    >
      <MessageCircleIcon aria-hidden className="size-3.5 text-fg-2" />
      Custom
      <span className="ml-auto text-caption font-normal text-fg-2">Opens chat</span>
    </Button>
  );
}
