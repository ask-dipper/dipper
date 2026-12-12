import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { Boundary } from "./boundary.tsx";
import { onDemand } from "./on-demand.ts";

function Text({ title }: { title: string }) {
  return <p>{title}</p>;
}

it("shares a pending import, paints the latest props and draws later mounts immediately", async () => {
  const pending = Promise.withResolvers<typeof Text>();
  const load = vi.fn(async () => pending.promise);
  const { View, preload } = onDemand(load, () => <span>Loading…</span>);
  expect(load).not.toHaveBeenCalled();
  const first = render(<View title="Old" />);
  const second = render(<View title="Gone" />);
  expect(screen.getAllByText("Loading…")).toHaveLength(2);
  second.unmount();
  first.rerender(<View title="Current" />);
  await act(async () => {
    pending.resolve(Text);
    await preload();
  });
  expect(screen.getByText("Current")).toBeTruthy();
  expect(screen.queryByText("Gone")).toBeNull();
  first.unmount();
  render(<View title="Ready" />);
  expect(screen.getByText("Ready")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);
});

it("lets the nearest boundary retry an import that failed", async () => {
  const load = vi
    .fn<() => Promise<typeof Text>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(Text);
  const { View } = onDemand(load, () => null);
  render(
    <Boundary fallback={(retry) => <button onClick={retry}>Retry</button>}>
      <View title="Data" />
    </Boundary>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Data")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
});
