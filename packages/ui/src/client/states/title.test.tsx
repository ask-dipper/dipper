// @vitest-environment happy-dom
import { render } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { pageTitleNow, usePageTitle } from "./title.ts";

beforeEach(() => {
  document.title = "Dipper";
});

function Titled({ title }: { title: string | undefined }) {
  usePageTitle(title);
  return null;
}

it("names the page before Dipper, follows a change, and puts the old title back", () => {
  const { rerender, unmount } = render(<Titled title="Weekly sales" />);
  expect(document.title).toBe("Weekly sales · Dipper");
  rerender(<Titled title="Margins" />);
  expect(document.title).toBe("Margins · Dipper");
  unmount();
  expect(document.title).toBe("Dipper");
});

it("is just Dipper while the page has no title yet", () => {
  document.title = "Something else";
  render(<Titled title={undefined} />);
  expect(document.title).toBe("Dipper");
});

it("reads back the title the page set, for the chat's page context", () => {
  expect(pageTitleNow()).toBeUndefined();
  const { unmount } = render(<Titled title="Tokens · Settings" />);
  expect(pageTitleNow()).toBe("Tokens · Settings");
  unmount();
  expect(pageTitleNow()).toBeUndefined();
});
