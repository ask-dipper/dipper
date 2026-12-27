import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { app, closePage, draw, frame, openPage, result } from "../../test/client/custom-card.tsx";
import { AnswerMenu, DownloadStatus } from "./chat/answer-menu.tsx";
import { AnswerToolsProvider, PLAIN_LOOK } from "./chat/answer-tools.ts";
import { useAction } from "./data/action.ts";

const NativeBlob = Blob;
const revision = "b".repeat(64);
beforeEach(openPage);
afterEach(() => {
  globalThis.Blob = NativeBlob;
  mock.restore();
  closePage();
});

function Answer({ row }: { row: Record<string, number> }) {
  const file = useAction({ again: true });
  const current = { ...result.current, rows: [row] };
  const comparison = {
    ...current,
    compare: "previous_period" as const,
    dates: { match: "in" as const, periods: [{ first: "2026-01-01", last: "2026-01-31" }] },
  };
  const answer = {
    line: "Private heading",
    app,
    asOf: null,
    result: { ...result, current, comparison },
  };
  return (
    <AnswerToolsProvider
      value={{ conversation: "21", look: { state: "loaded", value: PLAIN_LOOK } }}
    >
      <AnswerMenu
        answer={answer}
        callId="call/2"
        file={file}
        custom={false}
        onTable={() => undefined}
      />
      <DownloadStatus file={file} />
    </AnswerToolsProvider>
  );
}

async function open(kind: "answer" | "card", row: Record<string, number>) {
  if (kind === "answer") {
    render(<Answer row={row} />);
  } else {
    draw({
      draft: true,
      bundleComponent: async () =>
        Promise.resolve({ hash: revision, frameUrl: "about:blank", options: {} }),
    });
    const { say } = await frame();
    say({
      type: "dipper:offer",
      offer: { name: "Private", columns: ["orders.count"], rows: [row] },
    });
  }
  const name = kind === "answer" ? "More for this answer" : "Actions for Order ring";
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
  return screen.findByRole("menuitem", {
    name: kind === "answer" ? "Download CSV" : "Export what’s shown",
  });
}

async function select(kind: "answer" | "card", status: number) {
  let reads = 0;
  const item = await open(kind, {
    get "orders.count"() {
      reads++;
      return 123;
    },
  });
  reads = 0;
  const reply = Promise.withResolvers<Response>();
  const fetch = spyOn(globalThis, "fetch")
    .mockReturnValue(reply.promise)
    .mockImplementationOnce(
      Object.assign(
        async () => {
          // Even a second click delivered before React has rendered the disabled menu item
          // must not start another request.
          item.click();
          return reply.promise;
        },
        { preconnect: () => undefined },
      ),
    );
  const files: Blob[] = [];
  globalThis.Blob = class extends NativeBlob {
    constructor(...args: ConstructorParameters<typeof NativeBlob>) {
      super(...args);
      files.push(this);
    }
  };
  spyOn(URL, "createObjectURL").mockReturnValue("blob:csv");
  const click = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  fireEvent.click(item);
  const expected =
    kind === "answer"
      ? { conversation: "21", call: "call/2", rows: 2 }
      : { app: "sales", component: "ring", draft: true, revision, rows: 1 };
  expect(fetch).toHaveBeenCalledTimes(1);
  const [path, init] = fetch.mock.calls[0] ?? [];
  expect(path).toBe("/api/commands/export.browser");
  expect(typeof init?.body === "string" ? JSON.parse(init.body) : null).toEqual(expected);
  expect(files).toHaveLength(0);
  expect(reads).toBe(0);
  const body =
    status === 200
      ? { ok: true, result: { recorded: true } }
      : { ok: false, error: { code: "upstream", message: "Unavailable" } };
  await act(async () => {
    reply.resolve(Response.json(body, { status }));
    await reply.promise;
  });
  return { click, files, reads: () => reads };
}

for (const kind of ["answer", "card"] as const) {
  it(`${kind} CSV waits for audit before building the file`, async () => {
    const { click, reads, files } = await select(kind, 200);
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect(reads()).toBeGreaterThan(0);
    expect(await files[0]?.text()).toContain("123");
  });
  it.each([503, 401])(`${kind} CSV builds nothing on status %i`, async (status) => {
    const { click, reads, files } = await select(kind, status);
    await screen.findByRole("alert");
    expect(reads()).toBe(0);
    expect(files).toHaveLength(0);
    expect(click).not.toHaveBeenCalled();
  });
}
