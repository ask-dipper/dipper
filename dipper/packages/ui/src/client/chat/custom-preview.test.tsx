import type { CustomAppPreview } from "@dipper/agent/browser";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { useState } from "react";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { CustomPreviewCard, CustomPreviewPane, CustomPreviewProvider } from "./custom-preview.tsx";

const PREVIEW: CustomAppPreview = {
  app: "bfcm-lab",
  title: "BFCM Margin Lab",
  version: 2,
  published: false,
  path: "/apps/bfcm-lab",
};

const BUNDLE = {
  id: "bfcm-lab",
  draft: true,
  runtime: "v1" as const,
  hash: "bfcm-hash-2",
  scriptHash: "sha256-test",
  html: "<!doctype html><html><body><div id='root'>BFCM Live Sandbox</div></body></html>",
};

function Harness({ onOpenFullPage }: { readonly onOpenFullPage: (path: string) => void }) {
  const [active, setActive] = useState<CustomAppPreview>();
  const api = fakeApi({ bundleCustomApp: async () => Promise.resolve(BUNDLE) });
  return (
    <CustomPreviewProvider
      value={{
        active,
        open: (next) => {
          setActive(next);
        },
        close: () => {
          setActive(undefined);
        },
      }}
    >
      <CustomPreviewCard preview={PREVIEW} />
      {active === undefined ? null : (
        <CustomPreviewPane
          preview={active}
          api={api}
          onClose={() => {
            setActive(undefined);
          }}
          onOpenFullPage={onOpenFullPage}
        />
      )}
    </CustomPreviewProvider>
  );
}

describe("Chat custom app split-pane preview", () => {
  it("opens the live sandboxed preview pane from the chat card and navigates to save & publish", async () => {
    const onOpenFullPage = vi.fn();
    render(<Harness onOpenFullPage={onOpenFullPage} />);

    expect(screen.getByText("BFCM Margin Lab")).toBeDefined();
    expect(screen.getByText("Unpublished · v2")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Live preview: BFCM Margin Lab" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Open live preview/ }));
    const frame = await screen.findByTitle("BFCM Margin Lab");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toContain("BFCM Live Sandbox");

    fireEvent.click(screen.getByRole("button", { name: /Save & publish as app/ }));
    expect(onOpenFullPage).toHaveBeenCalledWith("/apps/bfcm-lab");
  });
});
