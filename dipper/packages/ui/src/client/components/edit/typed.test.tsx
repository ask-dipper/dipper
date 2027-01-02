// Every hand-edit box keeps its text when left, and puts the old text back on Escape.
import { describe, expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { PlainOp } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { update, type SendOp } from "../../data/app-edit.ts";
import { AxisBounds } from "./axis-bounds.tsx";
import { FieldDetail } from "./field-detail.tsx";
import { HomeBadge } from "./kpi-options.tsx";
import { NoteText } from "./note-text.tsx";
import { OwnTitle } from "./title-box.tsx";

const line = { id: "c", type: "line" as const, dataset: "sales", x: "day", y: ["orders"] };
const table = { id: "c", type: "table", dataset: "sales" } as const;
const name = { name: "city", column: { name: "city", title: "City", type: "string" } } as const;

interface Case {
  readonly box: string;
  readonly draw: (edit: SendOp) => ReactNode;
  readonly old: string;
  readonly next: string;
  readonly sent: Readonly<Record<string, unknown>>;
  /** What Enter needs with it to keep the text. */
  readonly keys?: object;
}

const CASES: readonly Case[] = [
  {
    box: "Home badge",
    draw: (edit) => <HomeBadge id="c" label="Orders to review" edit={edit} />,
    old: "Orders to review",
    next: "   Unfilled orders ",
    sent: { homeBadge: "Unfilled orders" },
  },
  {
    box: "Home badge",
    draw: (edit) => <HomeBadge id="c" label="Unfilled orders" edit={edit} />,
    old: "Unfilled orders",
    next: "",
    sent: { homeBadge: null },
  },
  {
    box: "Title",
    draw: (edit) => <OwnTitle id="c" title="Old" without="Orders" className="" edit={edit} />,
    old: "Old",
    next: "  New ",
    sent: { title: "New" },
  },
  {
    box: "Y axis min",
    draw: (edit) => (
      <AxisBounds component={{ ...line, y_axis: { min: 5 } }} fields={[]} edit={edit} />
    ),
    old: "5",
    next: "10",
    sent: { y_axis: { min: 10 } },
  },
  {
    box: "Width of City in pixels",
    draw: (edit) => (
      <FieldDetail
        component={{ ...table, cells: { city: { width: 100 } } }}
        field={name}
        shown="City"
        result={undefined}
        edit={edit}
      />
    ),
    old: "100",
    next: "200",
    sent: { cells: { city: { width: 200 } } },
  },
  {
    box: "Text",
    draw: (edit) => <NoteText id="c" text="Old" edit={edit} />,
    old: "Old",
    next: "New",
    sent: { text: "New" },
    keys: { metaKey: true },
  },
];

describe.each(CASES)("$box", ({ box, draw, old, next, sent, keys }) => {
  const open = () => {
    const ops: PlainOp[] = [];
    const { promise, resolve } = Promise.withResolvers<undefined>();
    render(
      draw(async (op) => {
        ops.push(op);
        return promise;
      }),
    );
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: box });
    input.focus();
    return { ops, input, settle: resolve };
  };

  it("keeps the text on Enter, and shows it until the change settles", async () => {
    const { ops, input, settle } = open();
    expect(input.value).toBe(old);
    fireEvent.change(input, { target: { value: next } });
    fireEvent.keyDown(input, { key: "Enter", ...keys });
    expect(document.activeElement).not.toBe(input);
    expect(ops).toEqual([update("c", sent)]);
    expect(input.value).toBe(next);
    await act(async () => {
      settle(undefined);
      return Promise.resolve();
    });
    expect(input.value).toBe(old);
  });

  it("puts the old text back on Escape, and sends nothing for it or an unchanged box", () => {
    const { ops, input } = open();
    fireEvent.change(input, { target: { value: next } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe(old);
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: next } });
    fireEvent.change(input, { target: { value: old } });
    fireEvent.blur(input);
    expect(ops).toEqual([]);
  });
});

it("keeps what is typed while an earlier change is being saved", async () => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  render(<OwnTitle id="c" title="Old" without="" className="" edit={async () => promise} />);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
  fireEvent.change(input, { target: { value: "New" } });
  fireEvent.blur(input);
  fireEvent.change(input, { target: { value: "Newer" } });
  await act(async () => {
    resolve(undefined);
    return Promise.resolve();
  });
  expect(input.value).toBe("Newer");
});

it("leaves a column's width alone when the text isn't a number", () => {
  const ops: PlainOp[] = [];
  render(
    <FieldDetail
      component={{ ...table, cells: { city: { width: 100 } } }}
      field={name}
      shown="City"
      result={undefined}
      edit={async (op) => {
        ops.push(op);
        return Promise.resolve();
      }}
    />,
  );
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Width of City in pixels" });
  fireEvent.change(input, { target: { value: "200px" } });
  fireEvent.blur(input);
  expect(ops).toEqual([]);
  expect(input.value).toBe("100");
});

it("starts a new line in a note on a plain Enter", () => {
  render(<NoteText id="c" text="Old" edit={async () => Promise.resolve()} />);
  const input = screen.getByRole("textbox", { name: "Text" });
  input.focus();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(document.activeElement).toBe(input);
});
