import { deviceScope, type DeviceRequest } from "@dipper/core/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import type { Api } from "../../api.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { sampleSession } from "../../../../stories/sample.ts";
import { authPage } from "../../routes.tsx";
import { DevicePage } from "./device.tsx";

function open(
  request: DeviceRequest | undefined,
  { search = "?user_code=ABCDEFGH", status = "pending", fails = false } = {},
) {
  const answerDevice = vi.fn(async () =>
    fails ? Promise.reject(new Error("expired")) : Promise.resolve(),
  );
  const deviceRequest = vi.fn<Api["deviceRequest"]>(async () =>
    Promise.resolve({
      status,
      ...(request === undefined ? {} : { scope: deviceScope(request) }),
    }),
  );
  render(<DevicePage api={{ deviceRequest, answerDevice }} email="sam@acme.com" search={search} />);
  return { answerDevice, deviceRequest };
}

const labels = () => screen.getAllByRole("button").map((button) => button.textContent);

it("shows the code, the computer and full access, and signs the CLI in once", async () => {
  const { answerDevice } = open({ scope: "write", machine: "sams-laptop" });
  expect(await screen.findByText("ABCD-EFGH")).toBeDefined();
  expect(screen.getByText("sams-laptop")).toBeDefined();
  expect(screen.getByText("Read and make changes")).toBeDefined();
  expect(screen.getByText("sam@acme.com")).toBeDefined();
  expect(labels()).toEqual(["Allow reading and changes", "Don't allow"]);
  const allow = screen.getByRole("button", { name: "Allow reading and changes" });
  fireEvent.click(allow);
  fireEvent.click(allow);
  expect(await screen.findByRole("heading", { name: "The CLI is signed in" })).toBeDefined();
  expect(answerDevice).toHaveBeenCalledTimes(1);
  expect(answerDevice).toHaveBeenCalledWith("ABCDEFGH", true);
});

it("says when the CLI only reads, and can turn it down", async () => {
  const { answerDevice } = open({ scope: "read" });
  expect(await screen.findByText("Read only")).toBeDefined();
  expect(screen.getByText("Not named")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Don't allow" }));
  expect(await screen.findByRole("heading", { name: "Not allowed" })).toBeDefined();
  expect(answerDevice).toHaveBeenCalledWith("ABCDEFGH", false);
});

it("offers no answer for a request that is answered, someone else's, or not the CLI's", async () => {
  open({ scope: "write" }, { status: "approved" });
  expect((await screen.findByRole("alert")).textContent).toContain("new code");
  expect(screen.queryByRole("button")).toBeNull();
});

it("gives no details when the request names no access", async () => {
  open(undefined);
  expect((await screen.findByRole("alert")).textContent).toContain("new code");
});

it("says to start again when the answer comes too late", async () => {
  open({ scope: "write" }, { fails: true });
  fireEvent.click(await screen.findByRole("button", { name: "Allow reading and changes" }));
  expect((await screen.findByRole("alert")).textContent).toContain("new code");
});

it("asks for the code when the address has none", async () => {
  const { deviceRequest } = open({ scope: "write" }, { search: "" });
  fireEvent.change(screen.getByLabelText("Code from your terminal"), {
    target: { value: "abcd-efgh" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("ABCD-EFGH")).toBeDefined();
  expect(deviceRequest).toHaveBeenCalledWith("abcd-efgh");
});

it("never names the person the picker shows as the one the CLI signs in as", async () => {
  window.history.replaceState(null, "", "/connect/device?user_code=ABCDEFGH");
  const request = { status: "pending", scope: deviceScope({ scope: "write" }) };
  const api = fakeApi({ deviceRequest: async () => Promise.resolve(request) });
  const session = sampleSession({ current: "maya@acme.com", picked: true });
  render(authPage(api, session, "/connect/device"));
  expect(await screen.findByText("ABCD-EFGH")).toBeDefined();
  expect(screen.queryByText("maya@acme.com")).toBeNull();
});
