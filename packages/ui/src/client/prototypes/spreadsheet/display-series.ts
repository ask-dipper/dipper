// Storybook sample only. A selection becomes a local visual when its range is saved.
import { formatCount } from "../../data/format.ts";
import { money, type Book } from "./plan.ts";
import {
  bounds,
  caption,
  cells,
  fixed,
  scratch,
  start,
  type Area,
  type SheetState,
} from "./ranges.ts";

import { scorecard } from "./display-scorecard.ts";

export const displaySample = {
  ...start,
  sheets: [...start.sheets, scorecard].map((sheet) => ({
    ...sheet,
    // In this story Q1 outlook is part of this workbook, unlike the separate app in Outlook.
    ranges: sheet.ranges.map((area) => {
      const users = area.users.filter((user) => user !== "Q1 outlook");
      return { ...area, users, published: users.length > 0 };
    }),
    notes:
      sheet.name === "Assumptions"
        ? {
            ...sheet.notes,
            A5: "Monthly target",
            B5: "$975,000",
            C5: "$1,025,000",
            D5: "$1,095,000",
          }
        : sheet.notes,
  })),
};
export interface Series {
  title: string;
  points: { id: string; text: string; label: string; value: number }[];
  labels: string;
  amount: number;
  format: (value: number) => string;
  rate: boolean;
  summary: string;
}
export interface Sources {
  read: (name: string, id: string) => string;
  row: (name: string, ref: string) => Series | undefined;
  find: (id: string) => { area: Area; sheet: string; series: Series | undefined } | undefined;
}
export function sources(book: Book, sheets: SheetState[]): Sources {
  const pages = sheets.map((sheet) => ({ sheet, values: fixed(book, sheet.name) }));
  function read(name: string, id: string) {
    const page = pages.find((item) => item.sheet.name === name);
    return page
      ? (page.values.get(id)?.text ?? caption(book, id, name) ?? scratch(id, page, pages))
      : "";
  }
  function row(name: string, ref: string) {
    const page = pages.find((item) => item.sheet.name === name);
    if (!page) {
      return;
    }
    const ids = cells(ref);
    const first = ids[0] ?? "";
    const line = first.slice(1);
    if (ids.length < 2 || ids.some((id) => id.slice(1) !== line)) {
      return;
    }
    const labels = ids.map((id) => `${id.charAt(0)}1`);
    const title = read(name, `A${line}`) || "Selected cells";
    const points = ids.map((id, index) => {
      const text = read(name, id);
      const raw = text
        .replaceAll(/[,$%×]/gu, "")
        .replace("−", "-")
        .trim();
      return {
        id,
        text,
        label: read(name, labels[index] ?? ""),
        value: page.values.get(id)?.value ?? (raw ? Number(raw) : Number.NaN),
      };
    });
    if (points.some((point) => !point.label || !Number.isFinite(point.value))) {
      return;
    }
    const last = points.at(-1);
    if (!last) {
      return;
    }
    const rate = last.text.endsWith("%") || last.text.endsWith("×");
    const dollars = points.some((point) => point.text.includes("$"));
    const amount = rate ? last.value : points.reduce((sum, point) => sum + point.value, 0);
    const unit = rate ? last.text.slice(-1) : "";
    const format = (value: number) =>
      dollars ? money(value) : formatCount(Math.round(value * 100) / 100) + unit;
    return {
      title,
      points,
      labels: bounds(labels),
      amount,
      format,
      rate,
      summary: rate ? last.label : "Total",
    };
  }
  function find(id: string) {
    for (const sheet of sheets) {
      const area = sheet.ranges.find((item) => item.id === id);
      if (area) {
        return { area, series: row(sheet.name, area.ref), sheet: sheet.name };
      }
    }
    return undefined;
  }
  return { read, row, find };
}
