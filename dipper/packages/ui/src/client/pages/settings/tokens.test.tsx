import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { NewToken } from "@dipper/core/browser";
import { sampleApi } from "../../../../stories/sample.ts";
import { TokensSection } from "./tokens.tsx";

const MADE: NewToken = {
  id: "t1",
  name: "Laptop",
  owner: "maya@acme.com",
  start: "dip_ab",
  createdAt: "2026-11-01T12:00:00.000Z",
  expiresAt: "2026-12-01T12:00:00.000Z",
  lastUsedAt: null,
  token: "dip_abcdef",
};

it("keeps a name typed while another token is being made", async () => {
  let made = (): void => undefined;
  const createToken = async (): Promise<NewToken> =>
    new Promise((resolve) => {
      made = () => {
        resolve(MADE);
      };
    });
  render(
    <TokensSection
      admin={false}
      api={sampleApi({ listTokens: async () => Promise.resolve([]), createToken })}
    />,
  );
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  fireEvent.change(name, { target: { value: "Laptop" } });
  fireEvent.click(screen.getByRole("button", { name: "Make token" }));
  fireEvent.change(name, { target: { value: "Desktop" } });
  await act(async () => {
    made();
    await Promise.resolve();
  });
  expect(screen.getByText("dip_abcdef")).toBeDefined();
  expect(name.value).toBe("Desktop");
});
