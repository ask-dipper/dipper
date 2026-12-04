// The prompt for someone whose sign-in ended while they were on a page
// (concept/interface.md#shared-states). It sits over the page, which stays as it was, and signing
// in again returns to the same view with the same inputs, since both are in the URL.
import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import type { Api, Session } from "../api.ts";
import { SignInWays } from "./sign-in-ways.tsx";
import { useSignedOut } from "./sign-in-ended.ts";

interface SignedOutPromptProps {
  readonly api: Pick<Api, "emailLink" | "googleUrl">;
  /** The ways to sign in, from the session. With none, as with only the picker, nothing shows. */
  readonly methods: Session["methods"];
}

/** Mounted once, beside the page. Draws nothing until a command says the sign-in ended. */
export function SignedOutPrompt({ api, methods }: SignedOutPromptProps): ReactNode {
  const ended = useSignedOut();
  return ended && methods.length > 0 ? <Prompt api={api} methods={methods} /> : null;
}

function keepOpen(event: Event): void {
  event.preventDefault();
}

function Prompt({ api, methods }: SignedOutPromptProps) {
  return (
    <Dialog open>
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        onEscapeKeyDown={keepOpen}
        onInteractOutside={keepOpen}
        className="rounded-card bg-popover p-6 text-popover-foreground sm:max-w-sm"
      >
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-base">You’ve been signed out</DialogTitle>
          <DialogDescription className="text-fg-2">
            Sign in again and you’ll come right back here, with the same filters.
          </DialogDescription>
        </div>
        <SignInWays api={api} methods={methods} error={null} />
      </DialogContent>
    </Dialog>
  );
}
