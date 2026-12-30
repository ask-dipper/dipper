import { expect, it, vi } from "bun:test";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { dispatchBridgeCall } from "./bridge.ts";

const send = async (payload: unknown, capture = false) =>
  dispatchBridgeCall({
    request: { type: "dipper:request", id: "r1", method: "download", payload },
    appId: "crm",
    isDraft: false,
    api: fakeApi({}),
    onNavigate: vi.fn(),
    capture,
  });

it("saves a file laid out by the app once Dipper records it, and only checks it in a capture", async () => {
  const saved: { name: string; blob: Blob }[] = [];
  let blob = new Blob();
  vi.spyOn(URL, "createObjectURL").mockImplementation((made) => {
    blob = made instanceof Blob ? made : blob;
    return "blob:file";
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, blob });
  });
  const recorded: unknown[] = [];
  let ok = true;
  vi.spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (_url: unknown, init?: RequestInit) => {
        recorded.push(typeof init?.body === "string" ? JSON.parse(init.body) : null);
        return Promise.resolve(
          Response.json(
            ok
              ? { ok, result: { recorded: true } }
              : { ok, error: { code: "upstream", message: "Audit unavailable" } },
          ),
        );
      },
      { preconnect: () => undefined },
    ),
  );
  const payload = {
    name: "../PO Harbor/Mills.txt",
    separator: ";",
    rows: [
      ["PO", 1042],
      ["SKU", "Qty; units"],
      ["=A1", -5],
      [null, true],
    ],
  };
  const result = { name: "-PO Harbor-Mills.txt", rows: 4 };
  expect(await send(payload, true)).toMatchObject({
    result,
  });
  expect([saved, recorded]).toEqual([[], []]);
  expect(await send(payload)).toMatchObject({ ok: true, result });
  expect(recorded).toEqual([{ app: "crm", draft: false, rows: 4 }]);
  expect(saved.map(({ name }) => name)).toEqual([result.name]);
  expect(await saved[0]?.blob.text()).toBe('PO;1042\r\nSKU;"Qty; units"\r\n\'=A1;-5\r\n;true\r\n');
  ok = false;
  expect(await send(payload)).toMatchObject({
    ok: false,
    error: "Audit unavailable",
  });
  expect(saved).toHaveLength(1);
  vi.restoreAllMocks();
});
