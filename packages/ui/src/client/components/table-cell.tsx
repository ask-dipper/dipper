// One cell of the data table's rows: what its column paints behind the value
// (concept/apps.md#bars-and-heatmaps), an address drawn as a picture or a link
// (concept/apps.md#images-and-links), and text cut or wrapped at its column's width
// (concept/apps.md#column-widths-and-wrapping).
import type { Column, DatasetResult } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { TableCell } from "../../vendor/shadcn/table.tsx";
import type { Display } from "./table-display.ts";
import { mixed, type Bar, type Paint } from "./table-paint.ts";
import { valueRoom } from "./table-widths.ts";

interface PaintedCellProps {
  readonly paint: Paint;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

export function PaintedCell({ paint, className, children }: PaintedCellProps): ReactNode {
  const { shade, bar } = paint;
  return (
    <TableCell
      className={className}
      // The shade again as an attribute: a test's DOM drops a color it can't parse.
      data-shade={shade}
      style={shade === undefined ? undefined : { backgroundColor: shade }}
    >
      {bar === undefined ? children : <Barred bar={bar}>{children}</Barred>}
    </TableCell>
  );
}

/** The value over its bar. The column keeps room for the bar to show lengths apart. */
function Barred({ bar, children }: { bar: Bar; children: ReactNode }): ReactNode {
  return (
    <div className="relative min-w-24">
      <span
        aria-hidden
        data-bar={bar.color}
        className="absolute inset-y-0 rounded-sm"
        style={{
          left: `${String(bar.left)}%`,
          width: `${String(bar.width)}%`,
          backgroundColor: mixed(bar.color, 35),
        }}
      />
      <span className="relative">{children}</span>
    </div>
  );
}

type Row = DatasetResult["current"]["rows"][number];

/** The address, when it is one a browser should open with one of these schemes. */
function addressOf(value: Row[string] | undefined, schemes: readonly string[]): string | undefined {
  if (typeof value !== "string" || !URL.canParse(value)) {
    return undefined;
  }
  return schemes.includes(new URL(value).protocol) ? value : undefined;
}

interface CellValueProps {
  /** What the table's `cells` sets for the column, if anything. */
  readonly display: Display | undefined;
  readonly row: Row;
  readonly column: Column;
  /** The column's own width, when it has one. */
  readonly width?: number | undefined;
  /** Whether the column's text wraps onto more lines instead of being cut. */
  readonly wraps?: boolean | undefined;
  /** The value as text, in the column's format. */
  readonly children: ReactNode;
}

/**
 * Where a text cell is cut, with an ellipsis, so one long value can't widen its column without
 * limit. The table's sizing row cuts at the same width (table-sizer.tsx).
 */
export const TEXT_CUT = "block max-w-[48ch] truncate";

/** Text this long may be cut, so it gets its full value as a hover title. */
const MAY_BE_CUT = 24;

/** Where text that wraps breaks: at the column's width, or where long text would be cut. */
const TEXT_WRAP = "block whitespace-normal wrap-anywhere";

/** How a text cell holds its value: cut or wrapped, at the column's width or at 48 characters. */
function textBox(width: number | undefined, wraps: boolean) {
  const style = width === undefined ? undefined : { maxWidth: valueRoom(width) };
  if (wraps) {
    return { className: width === undefined ? `${TEXT_WRAP} max-w-[48ch]` : TEXT_WRAP, style };
  }
  return { className: width === undefined ? TEXT_CUT : "block truncate", style };
}

/** The cell's value: text, or the picture or link its column shows an address as. */
export function CellValue(props: CellValueProps): ReactNode {
  const { display, row, column, width, wraps = false, children } = props;
  const value = row[column.name];
  if (column.type === "number" || column.type === "time" || display?.show === "image") {
    return (
      <Shown display={display} row={row} field={column.name}>
        {children}
      </Shown>
    );
  }
  // Text that wraps is never cut. In a column of its own width, any text may be.
  const cut =
    typeof value === "string" && !wraps && (width !== undefined || value.length > MAY_BE_CUT);
  const { className, style } = textBox(width, wraps);
  return (
    <span className={className} style={style} title={cut ? value : undefined}>
      <Shown display={display} row={row} field={column.name}>
        {children}
      </Shown>
    </span>
  );
}

type ShownProps = Omit<CellValueProps, "column"> & { readonly field: string };

function Shown({ display, row, field, children }: ShownProps): ReactNode {
  if (display?.show === "image") {
    const src = addressOf(row[field], ["https:"]);
    return src === undefined ? null : <CellImage key={src} src={src} />;
  }
  if (display?.show === "link") {
    const href = addressOf(row[display.href ?? field], ["https:", "http:"]);
    return href === undefined ? (
      children
    ) : (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-brand-strong underline-offset-2 hover:underline"
      >
        {children}
      </a>
    );
  }
  return children;
}

/** A small picture from an outside host, which learns nothing of the page. Blank if it fails. */
function CellImage({ src }: { src: string }): ReactNode {
  const [failed, setFailed] = useState(false);
  return failed ? null : (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="size-10 rounded-md bg-sunken object-cover"
      onError={() => {
        setFailed(true);
      }}
    />
  );
}
