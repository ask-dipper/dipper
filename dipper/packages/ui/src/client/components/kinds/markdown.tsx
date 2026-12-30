// A note on the page: the Markdown text the app holds, drawn as text.
import type { Component } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { useReportDrawn } from "../../data/ready.tsx";
import { usePage } from "../../page.ts";
import { Frame } from "../frame.tsx";
import { MarkdownText, titled } from "../markdown.tsx";

type MarkdownComponent = Extract<Component, { type: "markdown" }>;

export function MarkdownView({ component }: { component: MarkdownComponent }): ReactNode {
  useReportDrawn(component.id, true);
  const { fileRows } = usePage();
  const { title, text } = titled(component.text, component.title);
  return (
    // A note with no title, and no first heading to take one from, keeps no room for one.
    <Frame id={component.id} title={title} bare={title === undefined || title.trim() === ""}>
      <MarkdownText text={text} whole={fileRows !== undefined} />
    </Frame>
  );
}
