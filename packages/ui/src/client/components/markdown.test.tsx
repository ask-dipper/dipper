// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownText, titled } from "./markdown.tsx";

describe("MarkdownText", () => {
  it("draws Markdown and leaves out raw HTML", () => {
    const { container } = render(
      <MarkdownText text={"# Notes\n\nNet **revenue**.\n\n<script>alert(1)</script><b>raw</b>"} />,
    );
    expect(screen.getByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(screen.getByText("revenue").tagName).toBe("STRONG");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
  });

  it("draws an image as its alt text, so its address can't carry data out", () => {
    const { container } = render(
      <MarkdownText text={"Logo: ![Acme logo](https://example.com/logo.png?d=42)"} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Logo: Acme logo");
  });
});

describe("a Markdown tile's title", () => {
  const body = "Net revenue counts each sale.";

  it("is the file's first heading when the component sets none, and the text goes on below it", () => {
    expect(titled(`# Notes\n\n${body}\n`, undefined)).toEqual({
      title: "Notes",
      text: `${body}\n`,
    });
    expect(titled(`\n## How we count ##\n${body}`, undefined)).toEqual({
      title: "How we count",
      text: body,
    });
  });

  it("isn't said twice: a first heading that repeats the component's title is left out", () => {
    expect(titled(`# notes \n\n${body}`, "Notes")).toEqual({ title: "Notes", text: body });
  });

  it("keeps a first heading that says something else under the component's title", () => {
    const text = `# How we count\n\n${body}`;
    expect(titled(text, "Notes")).toEqual({ title: "Notes", text });
  });

  it("leaves a file alone that starts with text, or whose heading is more than plain words", () => {
    expect(titled(body, undefined)).toEqual({ title: undefined, text: body });
    const linked = `# [Notes](https://example.com)\n\n${body}`;
    expect(titled(linked, undefined)).toEqual({ title: undefined, text: linked });
    expect(titled(`#hashtag\n${body}`, "Notes").text).toBe(`#hashtag\n${body}`);
  });
});
