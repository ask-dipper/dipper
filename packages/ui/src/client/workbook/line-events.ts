// Univer owns the header hit-test, including scrolling and non-default sizes.
// The native contextmenu event supplies the pointer location and keyboard menu.
import type { createUniver } from "@univerjs/presets";
import type { FWorkbook } from "@univerjs/preset-sheets-core";
import {
  limit,
  lineRange,
  lineSelection,
  readOnly,
  selectedLines,
  type Axis,
  type Focus,
  type LineTarget,
} from "./structure.ts";
import type { Workbook } from "@dipper/core/browser";

interface Options {
  readonly api: ReturnType<typeof createUniver>["univerAPI"];
  readonly container: HTMLElement;
  readonly book: FWorkbook;
  readonly workbook: Workbook;
  readonly focus: () => Focus | undefined;
  readonly open: (target: LineTarget) => void;
}
function pointAt(focus: Focus | undefined, header: { axis: Axis; index: number } | undefined) {
  if (!focus || !header) {
    return undefined;
  }
  const { axis, index } = header;
  if (index < 0 || index >= limit(axis)) {
    return undefined;
  }
  return { sheetId: focus.sheetId, name: focus.name, axis, ...lineSelection(focus, axis, index) };
}

export function headerMenus({ api, container, book, workbook, focus, open }: Options): () => void {
  const sources = new Set(workbook.sheets.filter(readOnly).map((sheet) => sheet.id));
  let header: { axis: Axis; index: number } | undefined;
  let prior: Focus | undefined;
  function down() {
    header = undefined;
    prior = focus();
  }
  const row = api.addEvent(api.Event.RowHeaderPointerDown, (event) => {
    header = { axis: "row", index: event.row };
  });
  const column = api.addEvent(api.Event.ColumnHeaderPointerDown, (event) => {
    header = { axis: "column", index: event.column };
  });
  function show(event: MouseEvent | KeyboardEvent, lines: Omit<LineTarget, "x" | "y"> | undefined) {
    const sheet = book.getActiveSheet();
    if (
      !lines ||
      lines.sheetId !== sheet.getSheetId() ||
      sources.has(lines.sheetId) ||
      book.isCellEditing()
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const box = container.getBoundingClientRect();
    const [x, y] =
      event instanceof MouseEvent ? [event.clientX, event.clientY] : [box.left + 50, box.top + 94];
    const selection = lineRange(lines.axis, lines.start, lines.count);
    sheet.setActiveRange(sheet.getRange(selection));
    open({ ...lines, x, y });
  }
  const context = (event: MouseEvent) => {
    show(event, pointAt(prior ?? focus(), header));
    header = undefined;
  };
  function keyboard(event: KeyboardEvent) {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      show(event, selectedLines(focus()));
    }
  }
  container.addEventListener("pointerdown", down, true);
  container.addEventListener("contextmenu", context, true);
  container.addEventListener("keydown", keyboard, true);
  return () => {
    row.dispose();
    column.dispose();
    container.removeEventListener("pointerdown", down, true);
    container.removeEventListener("contextmenu", context, true);
    container.removeEventListener("keydown", keyboard, true);
  };
}
