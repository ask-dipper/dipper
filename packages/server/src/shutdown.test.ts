import { expect, it, vi } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { runUntilShutdown } from "./shutdown.ts";

it("signals shutdown and disposes resources in reverse order", async () => {
  const events: string[] = [];
  const listening = Promise.withResolvers<AbortSignal>();
  const before = process.listeners("SIGTERM");
  const running = runUntilShutdown(async (resources, signal) => {
    resources.defer(() => {
      events.push("close database");
    });
    resources.defer(() => {
      events.push("close agent");
    });
    listening.resolve(signal);
    return Promise.resolve();
  });

  const signal = await listening.promise;
  expect(signal.aborted).toBe(false);
  const stop = process.listeners("SIGTERM").find((listener) => !before.includes(listener));
  expect(stop).toBeDefined();
  stop?.("SIGTERM");
  await running;

  expect(signal.aborted).toBe(true);
  expect(events).toEqual(["close agent", "close database"]);
  expect(process.listeners("SIGTERM")).toEqual(before);
});

it("closes resources that opened before startup failed", async () => {
  const close = vi.fn();
  const error = new Error("sign-in could not start");
  const running = runUntilShutdown(async (resources) => {
    resources.defer(close);
    return Promise.reject(error);
  });
  expect(await rejectionOf(running)).toBe(error);
  expect(close).toHaveBeenCalledOnce();
});
