import type { KeyForm } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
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
  expect(screen.getByLabelText("Admin API access token").getAttribute("value")).toBeNull();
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
it("sends a named connection's key to that connection", async () => {
  const setKey = vi.fn<SetKey>().mockResolvedValue({
    source: "bigquery",
    connection: "vendor",
    key: { set: true },
    reloaded: false,
  });
  render(<KeyFormCard form={connection} setKey={setKey} />);
  expect(screen.getByRole("heading", { name: "Key for bigquery.vendor" })).toBeDefined();
  const input = screen.getByLabelText("Service account key");
  expect(input).toHaveProperty("type", "password");
  expect(input).toHaveProperty("autocomplete", "off");
  fireEvent.change(input, { target: { value: '{"type":"service_account"}' } });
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

function choose(file: File): void {
  const picker = screen.getByLabelText("Choose JSON file for Service account key");
  fireEvent.change(picker, { target: { files: [file] } });
  expect(picker).toHaveProperty("value", "");
}

it("keeps a chosen JSON file local until Save and sends only its contents", async () => {
  const setKey = vi.fn<SetKey>().mockResolvedValue({
    source: "bigquery",
    connection: "vendor",
    key: { set: true },
    reloaded: false,
  });
  const { container } = render(<KeyFormCard form={connection} setKey={setKey} />);
  const body = JSON.stringify(
    { private_key: "made-up\\nvalue", client_email: "a@test.invalid" },
    null,
    2,
  );
  const button = screen.getByRole("button", { name: "Choose file" });
  const picker = screen.getByLabelText("Choose JSON file for Service account key");
  const clicked = vi.spyOn(picker, "click");
  fireEvent.click(button);
  expect(clicked).toHaveBeenCalledOnce();
  choose(new File([body], "private-file-name.json", { type: "application/json" }));
  await waitFor(() => {
    expect(screen.getByLabelText("Service account key")).toHaveProperty(
      "value",
      body.replaceAll("\n", ""),
    );
  });
  expect(setKey).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("private-file-name");
  expect(container.innerHTML).not.toContain("made-up");
  expect(screen.getByLabelText("Service account key").getAttribute("name")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => {
    expect(setKey).toHaveBeenCalledWith(
      "bigquery",
      { service_account: body },
      { file: connection.file, hosts: connection.hosts },
      "vendor",
    );
    expect(screen.queryByLabelText("Service account key")).toBeNull();
  });
});

it("blocks saving a pending file and ignores a late read after replacing it", async () => {
  const setKey = vi
    .fn<SetKey>()
    .mockResolvedValue({ source: "bigquery", key: { set: true }, reloaded: false });
  render(<KeyFormCard form={connection} setKey={setKey} />);
  const pending = Promise.withResolvers<string>();
  const first = new File(["{}"], "first.json");
  vi.spyOn(first, "text").mockReturnValue(pending.promise);
  choose(first);
  const save = screen.getByRole("button", { name: "Save key" });
  expect(save).toHaveProperty("disabled", true);
  fireEvent.submit(save);
  expect(setKey).not.toHaveBeenCalled();
  const latest = '{"name":"latest"}';
  choose(new File([latest], "next.json"));
  await waitFor(() => {
    expect(save).toHaveProperty("disabled", false);
  });
  await act(async () => {
    pending.resolve('{"name":"earlier"}');
    await pending.promise;
  });
  fireEvent.click(save);
  await waitFor(() => {
    expect(setKey).toHaveBeenCalledWith(
      "bigquery",
      { service_account: latest },
      { file: connection.file, hosts: connection.hosts },
      "vendor",
    );
  });
});

it("keeps a multiline paste out of the markup and ignores an older file read", async () => {
  const setKey = vi
    .fn<SetKey>()
    .mockResolvedValue({ source: "bigquery", key: { set: true }, reloaded: false });
  const { container } = render(<KeyFormCard form={connection} setKey={setKey} />);
  const pending = Promise.withResolvers<string>();
  const first = new File(["{}"], "first.json");
  vi.spyOn(first, "text").mockReturnValue(pending.promise);
  choose(first);
  const input = screen.getByLabelText("Service account key");
  const body = JSON.stringify({ private_key: "made-up\nvalue" }, null, 2);
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", body);
  fireEvent.paste(input, { clipboardData });
  await act(async () => {
    pending.resolve('{"name":"earlier"}');
    await pending.promise;
  });
  expect(input).toHaveProperty("value", body.replaceAll("\n", ""));
  expect(container.innerHTML).not.toContain("made-up");
  expect(setKey).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => {
    expect(setKey).toHaveBeenCalledWith(
      "bigquery",
      { service_account: body },
      { file: connection.file, hosts: connection.hosts },
      "vendor",
    );
  });
});

it("refuses malformed, oversized or unreadable files without quoting the file or a previous key", async () => {
  const setKey = vi.fn<SetKey>();
  render(<KeyFormCard form={connection} setKey={setKey} />);
  const input = screen.getByLabelText("Service account key");
  const save = screen.getByRole("button", { name: "Save key" });
  fireEvent.change(input, { target: { value: '{"before":"private"}' } });
  const broken = new File(["{}"], "private.json");
  vi.spyOn(broken, "text").mockRejectedValue(new Error("private read failure"));
  const large = new File(["x".repeat(48 * 1024 + 1)], "private.json");
  const read = vi.spyOn(large, "text");
  for (const file of [
    new File(["private text"], "private.json"),
    new File(["[]"], "private.json"),
    large,
    broken,
  ]) {
    choose(file);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("private");
    expect(input).toHaveProperty("value", "");
    fireEvent.submit(save);
    expect(setKey).not.toHaveBeenCalled();
  }
  expect(read).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '{"valid":true}' } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveProperty("disabled", false);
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
