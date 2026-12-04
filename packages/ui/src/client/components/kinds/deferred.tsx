import type { Component } from "@dipper/core/browser";
import { lazy } from "react";
import type { Drawing } from "./drawing.ts";

const TableView = lazy(async () => ({ default: (await import("./table.tsx")).TableView }));
const MarkdownView = lazy(async () => ({ default: (await import("./markdown.tsx")).MarkdownView }));

export const drawTable = (component: Extract<Component, { type: "table" }>): Drawing => ({
  view: <TableView component={component} />,
  answerHeight: "flex max-h-80 flex-col",
});

export const drawMarkdown = (component: Extract<Component, { type: "markdown" }>): Drawing => ({
  view: <MarkdownView component={component} />,
});
