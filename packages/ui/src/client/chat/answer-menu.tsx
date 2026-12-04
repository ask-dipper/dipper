// An answer's "..." menu (concept/chat.md#answers), headed by the line that describes its query: Add to app for an editor, View as table,
// Download CSV, made on the page from the saved rows, and Download PNG, which the server draws. The
// card shows the menu in its top-right corner and what the PNG is doing in the line under it.
import { ANSWER, csvHeader, csvRows, type DatasetResult } from "@dipper/core/browser";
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
import { errorMessage } from "../data/load.ts";
import { download } from "../download.ts";
import { AddToAppBox } from "./add-to-app.tsx";
import { useAnswerTools } from "./answer-tools.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

/** The answer's rows as a CSV, with the period first when it compares two. */
function answerCsv(result: DatasetResult): string {
  const { columns, current, comparison } = result;
  if (comparison === null) {
    return csvHeader(columns, false) + csvRows(columns, current.rows, undefined);
  }
  return (
    csvHeader(columns, true) +
    csvRows(columns, current.rows, "current") +
    csvRows(columns, comparison.rows, "comparison")
  );
}

/** A file name from the answer's line, such as net-revenue-by-week. */
function fileName(line: string): string {
  const name = line
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
  return name.slice(0, 60) || ANSWER;
}

/** Download PNG: whether the server is drawing it, and why it couldn't. */
export interface PngState {
  readonly working: boolean;
  readonly problem: string | undefined;
  readonly save: (draw: (callId: string) => Promise<void>) => void;
}

export function usePng(callId: string): PngState {
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const save = (draw: (callId: string) => Promise<void>): void => {
    setProblem(undefined);
    setWorking(true);
    draw(callId)
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      })
      .finally(() => {
        setWorking(false);
      });
  };
  return { working, problem, save };
}

interface AnswerMenuProps {
  readonly answer: ShownAnswer;
  /** Whether the answer shows as a table now. Left out for an answer that is one. */
  readonly table?: boolean | undefined;
  readonly onTable: (on: boolean) => void;
  readonly png: PngState;
}

interface ItemsProps extends Omit<AnswerMenuProps, "png"> {
  /** Opens the Add to app box. Left out when the answer can't be added. */
  readonly onAdd?: (() => void) | undefined;
  /** Draws the PNG. Left out when nothing can, and off while one is being drawn. */
  readonly onPng?: (() => void) | undefined;
  readonly working: boolean;
}

function Items({ answer, table, onTable, onAdd, onPng, working }: ItemsProps): ReactNode {
  const csv = (): void => {
    download(`${fileName(answer.line)}.csv`, "text/csv", new Blob([answerCsv(answer.result)]));
  };
  return (
    <>
      <DropdownMenuLabel className="max-w-64 text-xs font-normal wrap-anywhere text-fg-2">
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
    </>
  );
}

/** Under the card: that the PNG is being drawn, or why it couldn't be. */
export function PngStatus({ png }: { png: PngState }): ReactNode {
  const { working, problem } = png;
  if (working) {
    return (
      <span role="status" className="text-xs text-fg-3">
        Preparing the PNG…
      </span>
    );
  }
  return problem === undefined ? null : (
    <span role="alert" className="min-w-0 text-xs wrap-anywhere text-fg-2">
      {problem}
    </span>
  );
}

export function AnswerMenu(props: AnswerMenuProps): ReactNode {
  const { answer, png: state, ...rest } = props;
  const { png, addToApp } = useAnswerTools();
  const [adding, setAdding] = useState(false);
  const { working, save } = state;
  // A verified answer is in an app already. An Analysis result is not an app dataset.
  const add = answer.source === undefined && answer.analysis === undefined ? addToApp : undefined;
  const onAdd = (): void => {
    setAdding(true);
  };
  const onPng = (): void => {
    if (png !== undefined) {
      save(png);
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
        className="text-[13px]"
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
          working={working}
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
