// An answer's "..." menu (concept/chat.md#answers), headed by the line that describes its query: Add to app for an editor, View as table,
// Download CSV, made on the page from the saved rows, and Download PNG, which the server draws. The
// card shows the menu in its top-right corner and what the PNG is doing in the line under it.
import { answerCsv, answerFileName } from "@dipper/core/browser";
import { EllipsisIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { CustomLine } from "../components/card-actions.tsx";
import type { Action } from "../data/action.ts";
import { download } from "../download.ts";
import { AddToAppBox } from "./add-to-app.tsx";
import { useAnswerTools } from "./answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

interface AnswerMenuProps {
  readonly answer: ShownAnswer;
  /** The call that made the answer, which names it to the server. */
  readonly callId: string;
  /** Whether the answer shows as a table now. Left out for an answer that is one. */
  readonly table?: boolean | undefined;
  readonly onTable: (on: boolean) => void;
  /** Whether code everyone here shares draws the answer, which the menu says. */
  readonly custom: boolean;
  /** Download PNG: whether the server is drawing it, and why it couldn't. */
  readonly png: Action;
}

interface ItemsProps extends Omit<AnswerMenuProps, "png" | "callId"> {
  /** Opens the Add to app box. Left out when the answer can't be added. */
  readonly onAdd?: (() => void) | undefined;
  /** Draws the PNG. Left out when nothing can, and off while one is being drawn. */
  readonly onPng?: (() => void) | undefined;
  readonly working: boolean;
}

function Items({ answer, table, onTable, custom, onAdd, onPng, working }: ItemsProps): ReactNode {
  const csv = (): void => {
    download(
      `${answerFileName(answer.line)}.csv`,
      "text/csv",
      new Blob([answerCsv(answer.result)]),
    );
  };
  return (
    <>
      <DropdownMenuLabel className="max-w-64 text-caption font-normal wrap-anywhere text-fg-2">
        {answer.line}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {onAdd === undefined ? null : (
        <>
          <DropdownMenuItem onSelect={onAdd}>Add to app…</DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {table === undefined ? null : (
        <DropdownMenuItem
          onSelect={() => {
            onTable(!table);
          }}
        >
          {table ? "View as chart" : "View as table"}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={csv}>Download CSV</DropdownMenuItem>
      {onPng === undefined ? null : (
        <DropdownMenuItem disabled={working} onSelect={onPng}>
          Download PNG
        </DropdownMenuItem>
      )}
      {custom ? <CustomLine /> : null}
    </>
  );
}

/** Under the card: that the PNG is being drawn, or why it couldn't be. */
export function PngStatus({ png }: { png: Action }): ReactNode {
  const { busy, problem } = png;
  if (busy) {
    return (
      <span role="status" className="text-caption text-fg-3">
        Preparing the PNG…
      </span>
    );
  }
  return problem === undefined ? null : (
    <span role="alert" className="min-w-0 text-caption wrap-anywhere text-fg-2">
      {problem}
    </span>
  );
}

export function AnswerMenu(props: AnswerMenuProps): ReactNode {
  const { answer, callId, png: drawing, ...rest } = props;
  const { png, addToApp } = useAnswerTools();
  const [adding, setAdding] = useState(false);
  // A verified answer is in an app already. What a function worked out is not an app dataset.
  const add = answer.source === undefined && answer.analysis === undefined ? addToApp : undefined;
  const onAdd = (): void => {
    setAdding(true);
  };
  const onPng = (): void => {
    if (png !== undefined) {
      drawing.run(async () => png(callId));
    }
  };
  const menu = (
    // Not modal: the Add to app box opens as the menu closes, and a modal menu would hide it.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label="More for this answer">
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="text-label"
        // A closing menu hands focus back to its button, which would close the box it just opened.
        onCloseAutoFocus={(event) => {
          if (adding) {
            event.preventDefault();
          }
        }}
      >
        <Items
          answer={answer}
          {...rest}
          onAdd={add === undefined ? undefined : onAdd}
          onPng={png === undefined ? undefined : onPng}
          working={drawing.busy}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return add === undefined ? (
    menu
  ) : (
    <AddToAppBox answer={answer} tools={add} open={adding} onOpenChange={setAdding}>
      {menu}
    </AddToAppBox>
  );
}
