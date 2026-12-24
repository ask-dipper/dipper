import { expect, it, vi } from "bun:test";
import { memoryOnly } from "./usage.ts";

it("logs how many usage events were lost and why, and nothing of the events", async () => {
  const written = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    const { usage, settled } = memoryOnly();
    const record = (at: string): void => {
      usage.record({
        ...{ at, command: "app.get", person: "sam@acme.com", surface: "web" },
        ...{ app: null, ms: 1, ok: true },
      });
    };
    for (let n = 0; n < 10_001; n += 1) {
      record("2026-11-18T09:00:00.000Z");
    }
    record("2026-11-18T09:00:00.000Z");
    await settled();
    // Not an instant, so it can't be written.
    record("sam's birthday");
    await settled();
    const lines = written.mock.calls.map(([line]) => String(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(
      '"event":"usage_store_failed","error":"Error","lost_events":1,"reason":"too_many_waiting"',
    );
    expect(lines[1]).toContain(
      '"event":"usage_store_failed","error":"RangeError","lost_events":1,"reason":"write_failed"',
    );
    expect(lines.join("")).not.toContain("sam");
  } finally {
    written.mockRestore();
  }
});
