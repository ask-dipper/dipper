// @vitest-environment happy-dom
import type { KeyForm } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AnswerToolsProvider, PLAIN_LOOK } from "./answer-tools.ts";
import { KeyFormCard, type SetKey } from "./key-form.tsx";
import { rowsOf } from "./rows.ts";
import { chatReducer, EMPTY_VIEW } from "./state.ts";

const form: KeyForm = {
  source: "shopify_orders",
  file: "shopify.json",
  sources: ["shopify_orders", "shopify_products"],
  hosts: ["the shop domain you enter"],
  fields: [
    {
      name: "shop_domain",
      label: "Store domain",
      description: "The store's myshopify.com domain.",
      secret: false,
      kind: "text",
      required: true,
    },
    {
      name: "access_token",
      label: "Admin API access token",
      description: "The token.",
      secret: true,
      kind: "text",
      required: true,
    },
  ],
  key: { set: false },
};

it("shows a waiting plan step as soon as the key form is visible", () => {
  const rows = rowsOf({
    ...EMPTY_VIEW,
    running: true,
    live: [
      {
        kind: "tool",
        tool: "plan",
        callId: "p",
        state: "ok",
        plan: {
          title: "Connect Shopify",
          steps: [
            { text: "Read the setup guide", status: "done" },
            { text: "Enter a key", status: "waiting" },
            { text: "Load orders", status: "pending" },
          ],
        },
      },
      { kind: "tool", tool: "source.key.form", callId: "k", state: "ok", keyForm: form },
    ],
  });
  expect(rows.find((row) => row.kind === "plan")?.plan.steps[1]?.status).toBe("waiting");
});

it("hides a secret as it is typed, and names the host the key goes to", () => {
  render(<KeyFormCard form={form} setKey={vi.fn<SetKey>()} />);
  expect(screen.getByLabelText("Admin API access token")).toHaveProperty("type", "password");
  fireEvent.change(screen.getByLabelText("Store domain"), {
    target: { value: "acme.myshopify.com" },
  });
  expect(screen.getByText(/It goes only to acme\.myshopify\.com\./u)).toBeDefined();
});

it("never interpolates a secret field in a saved form’s destination", () => {
  const old = { ...form, hosts: ["the access token you enter"] };
  render(<KeyFormCard form={old} setKey={vi.fn<SetKey>()} />);
  fireEvent.change(screen.getByLabelText("Admin API access token"), {
    target: { value: "private-value" },
  });
  expect(screen.queryByText(/private-value/u)).toBeNull();
});

it("shows the complete hostname when a public field has a fixed suffix", () => {
  const withSuffix = { ...form, hosts: ["the shop domain you enter.example.com"] };
  render(<KeyFormCard form={withSuffix} setKey={vi.fn<SetKey>()} />);
  fireEvent.change(screen.getByLabelText("Store domain"), { target: { value: "acme" } });
  expect(screen.getByText(/It goes only to acme\.example\.com\./u)).toBeDefined();
});

it("sends the values to source.key.set and then shows only that a key is set", async () => {
  const setKey = vi.fn<SetKey>().mockResolvedValue({
    source: "shopify_orders",
    key: { set: true, setBy: "omar@acme.com", setAt: "2025-11-18T06:00:00.000Z" },
    reloaded: true,
  });
  render(<KeyFormCard form={form} setKey={setKey} />);
  fireEvent.change(screen.getByLabelText("Store domain"), {
    target: { value: "acme.myshopify.com" },
  });
  fireEvent.change(screen.getByLabelText("Admin API access token"), {
    target: { value: "shpat_secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => {
    expect(screen.getByText("A key is set by omar@acme.com on Nov 18, 2025.")).toBeDefined();
  });
  expect(setKey).toHaveBeenCalledWith(
    "shopify_orders",
    {
      shop_domain: "acme.myshopify.com",
      access_token: "shpat_secret",
    },
    { file: "shopify.json", hosts: ["acme.myshopify.com"] },
  );
  expect(screen.queryByDisplayValue("shpat_secret")).toBeNull();
  expect(screen.getByRole("button", { name: "Replace key" })).toBeDefined();
});

it("writes a key only once while Save is pending", () => {
  const setKey = vi.fn<SetKey>(async () => new Promise(() => undefined));
  render(<KeyFormCard form={form} setKey={setKey} />);
  const entry = screen.getByLabelText("Admin API access token").closest("form");
  if (entry === null) {
    throw new Error("Missing source key form.");
  }
  fireEvent.submit(entry);
  fireEvent.submit(entry);
  expect(setKey).toHaveBeenCalledOnce();
});

it("sends a named connection's key to that connection", async () => {
  const connection: KeyForm = {
    source: "bigquery",
    connection: "vendor",
    file: "bigquery_vendor.json",
    sources: ["bigquery.vendor"],
    hosts: ["bigquery.googleapis.com", "oauth2.googleapis.com"],
    fields: [
      {
        name: "service_account",
        label: "Service account key",
        description: "The JSON key.",
        secret: true,
        kind: "json",
        required: true,
      },
    ],
    key: { set: false },
  };
  const setKey = vi.fn<SetKey>().mockResolvedValue({
    source: "bigquery",
    connection: "vendor",
    key: { set: true },
    reloaded: false,
  });
  render(<KeyFormCard form={connection} setKey={setKey} />);
  expect(screen.getByRole("heading", { name: "Key for bigquery.vendor" })).toBeDefined();
  fireEvent.change(screen.getByLabelText("Service account key"), {
    target: { value: '{"type":"service_account"}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => {
    expect(setKey).toHaveBeenCalledWith(
      "bigquery",
      { service_account: '{"type":"service_account"}' },
      { file: connection.file, hosts: connection.hosts },
      "vendor",
    );
  });
});

it("says why a key wasn't saved", async () => {
  const setKey = vi.fn<SetKey>().mockRejectedValue(new Error("The Store domain must be <shop>."));
  render(<KeyFormCard form={form} setKey={setKey} />);
  fireEvent.submit(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toBe("The Store domain must be <shop>.");
  });
});

it("draws the form a source.key.form call returned", () => {
  const started = chatReducer(EMPTY_VIEW, {
    type: "event",
    event: { type: "tool_start", callId: "c1", tool: "source.key.form" },
  });
  const ended = chatReducer(started, {
    type: "event",
    event: { type: "tool_end", callId: "c1", tool: "source.key.form", ok: true, keyForm: form },
  });
  expect(rowsOf(ended)).toContainEqual({ kind: "keyForm", callId: "c1", form });
});

it("says the day the key was set in the client's time zone", () => {
  // 1 AM on Nov 18 in New York, where these tests run, is still Nov 17 in Los Angeles.
  const look = { ...PLAIN_LOOK, timezone: "America/Los_Angeles" };
  render(
    <AnswerToolsProvider value={{ look: { state: "loaded", value: look } }}>
      <KeyFormCard
        form={{ ...form, key: { set: true, setAt: "2025-11-18T06:00:00.000Z" } }}
        setKey={vi.fn<SetKey>()}
      />
    </AnswerToolsProvider>,
  );
  expect(screen.getByText("A key is set on Nov 17, 2025.")).toBeDefined();
});
