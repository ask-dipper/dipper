import type { NewToken, TokenInfo } from "@dipper/core/browser";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "bun:test";
import { eventually } from "../../../../../../scripts/test/eventually.ts";
import { pickChoice } from "../../../../test/client/pick-choice.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { ApiError } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { AllTokensSection, TokensSection } from "./tokens.tsx";

const SCRIPT: TokenInfo = {
  id: "t1",
  name: "Nightly script",
  start: "dipper_abcd",
  owner: "sam@acme.com",
  createdAt: "2026-11-02T15:00:00.000Z",
  expiresAt: "2025-12-02T15:00:00.000Z",
  lastUsedAt: null,
};

const MADE: NewToken = {
  ...SCRIPT,
  id: "t2",
  name: "Claude Code",
  start: "dipper_wxyz",
  token: "dipper_wxyzSECRET",
};

test("lists the person's tokens, and shows a new one once, with how to connect Claude Code", async () => {
  const listTokens = vi.fn(async () => Promise.resolve([SCRIPT]));
  const createToken = vi.fn(async () => Promise.resolve(MADE));
  render(<TokensSection api={fakeApi({ listTokens, createToken })} admin={false} />);
  const row = (await screen.findByText("Nightly script")).closest("tr");
  expect(row?.textContent).toContain("dipper_abcd…");
  expect(row?.textContent).toContain("Dec 2, 2025");
  expect(row?.textContent).toContain("Never");
  expect(listTokens).toHaveBeenCalledWith(false);
  expect(screen.queryByRole("link", { name: "Everyone's tokens" })).toBeNull();

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Claude Code " } });
  pickChoice(screen.getByRole("combobox", { name: "Lasts" }), "90 days");
  fireEvent.click(screen.getByRole("button", { name: "Make token" }));

  const shown = await screen.findByRole("region", { name: "Your new token" });
  expect(within(shown).getByText("dipper_wxyzSECRET")).toBeDefined();
  expect(shown.textContent).toContain(
    `claude mcp add --transport http dipper ${window.location.origin}/mcp --header "Authorization: Bearer dipper_wxyzSECRET"`,
  );
  expect(createToken).toHaveBeenCalledWith("Claude Code", 90);
  expect(screen.getByText("Claude Code").closest("tr")).not.toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("");
});

test("reconciles a new token when the server lists it and later revokes it", async () => {
  const listTokens = vi.fn(async () => Promise.resolve([SCRIPT]));
  const createToken = vi.fn(async () => Promise.resolve(MADE));
  render(<TokensSection api={fakeApi({ listTokens, createToken })} admin={false} />);
  await screen.findByText(SCRIPT.name);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: MADE.name } });
  fireEvent.click(screen.getByRole("button", { name: "Make token" }));
  expect(await screen.findByText(MADE.name)).toBeDefined();
  const { token: _secret, ...info } = MADE;
  listTokens.mockResolvedValue([SCRIPT, { ...info, lastUsedAt: SCRIPT.createdAt }]);
  act(reportWrote);
  await eventually(() => {
    expect(screen.getAllByRole("button", { name: "Revoke Claude Code" })).toHaveLength(1);
    expect(screen.getByText(MADE.name).closest("tr")?.textContent).not.toContain("Never");
  });
  listTokens.mockResolvedValue([SCRIPT]);
  act(reportWrote);
  await eventually(() => {
    expect(screen.queryByText(MADE.name)).toBeNull();
  });
});

test("says why a token wasn't made", async () => {
  const createToken = async () => Promise.reject(new ApiError("Name is too long."));
  render(
    <TokensSection
      api={fakeApi({ listTokens: async () => Promise.resolve([]), createToken })}
      admin={false}
    />,
  );
  expect(await screen.findByText("You have no tokens yet.")).toBeDefined();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Script" } });
  fireEvent.click(screen.getByRole("button", { name: "Make token" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Name is too long.");
  expect(screen.queryByRole("region", { name: "Your new token" })).toBeNull();
});

test("revokes a token only once the person confirms", async () => {
  const revokeToken = vi.fn(async () => Promise.resolve());
  render(
    <TokensSection
      api={fakeApi({ listTokens: async () => Promise.resolve([SCRIPT]), revokeToken })}
      admin={false}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Revoke Nightly script" }));
  // Every column has a name, the buttons' one too.
  const columns = screen.getAllByRole("columnheader").map((column) => column.textContent);
  expect(columns).not.toContain("");
  expect(columns.at(-1)).toBe("Actions");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(revokeToken).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Revoke Nightly script" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, revoke" }));
  await eventually(() => {
    expect(screen.queryByText("Nightly script")).toBeNull();
  });
  expect(revokeToken).toHaveBeenCalledWith("t1");
});

test("offers an admin everyone's tokens, with each owner", async () => {
  const listTokens = vi.fn(async () =>
    Promise.resolve([SCRIPT, { ...SCRIPT, id: "t3", owner: "maya@acme.com" }]),
  );
  render(<TokensSection api={fakeApi({ listTokens })} admin />);
  expect(
    (await screen.findByRole("link", { name: "Everyone's tokens" })).getAttribute("href"),
  ).toBe("/settings/all-tokens");
  cleanup();

  render(<AllTokensSection api={fakeApi({ listTokens })} />);
  expect(await screen.findByText("maya@acme.com")).toBeDefined();
  expect(listTokens).toHaveBeenLastCalledWith(true);
  expect(screen.queryByLabelText("Name")).toBeNull();
});

test("writes a token's days in the client's time zone, not the browser's", async () => {
  // 1 AM on Nov 20 in New York, where these tests run, is still Nov 19 in Los Angeles.
  const used: TokenInfo = { ...SCRIPT, lastUsedAt: "2025-11-20T06:00:00.000Z" };
  render(
    <AllTokensSection
      api={fakeApi({
        listTokens: async () => Promise.resolve([used]),
        calendar: async () =>
          Promise.resolve({ weekStart: "monday", timezone: "America/Los_Angeles" }),
      })}
    />,
  );
  const row = (await screen.findByText(SCRIPT.name)).closest("tr");
  expect(row?.textContent).toContain("Nov 19, 2025");
});
