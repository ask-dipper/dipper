import { composeStories } from "@storybook/react-vite";
import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import * as stories from "./form.stories.tsx";

const { NeedsCondition } = composeStories(stories);

it("offers chat, and no threshold, for a card with several numbers", async () => {
  render(<NeedsCondition />);
  expect(await screen.findByRole("button", { name: "Custom Opens chat" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Threshold" })).toBeNull();
});
