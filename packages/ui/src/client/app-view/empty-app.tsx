// What an app with no components shows in place of its layout: the bird at its pond, and one warm
// line. An
// editor with the chat gets a button that opens it, where Dipper drafts the first chart. Anyone
// else, and a view in a chat or an export, reads only that the app is empty.
import type { ReactNode } from "react";
import { Pond } from "../brand/pond.tsx";
import { usePageChat } from "../page-chat.ts";
import { Button } from "../../vendor/shadcn/button.tsx";

interface EmptyAppProps {
  /** Whether the person can edit the app. */
  readonly canEdit: boolean;
}

export function EmptyApp({ canEdit }: EmptyAppProps): ReactNode {
  const chat = usePageChat();
  const ask = canEdit ? chat?.ask : undefined;
  return (
    <div
      data-empty-app
      className="flex min-h-80 flex-1 flex-col items-center justify-center gap-5 px-6 text-center"
    >
      <Pond />
      <div className="flex flex-col gap-1">
        <h2 className="text-[18px] font-semibold tracking-tight">
          {ask === undefined ? "Nothing here yet" : "Ask Dipper to add a chart"}
        </h2>
        <p className="text-[13.5px] text-fg-2">
          {ask === undefined
            ? "This app doesn’t have any charts yet."
            : "This app is empty. Say what you’d like to see, and Dipper drafts it here."}
        </p>
      </div>
      {ask === undefined ? null : (
        <Button
          type="button"
          onClick={() => {
            ask({ text: "" });
          }}
        >
          Ask Dipper
        </Button>
      )}
    </div>
  );
}
