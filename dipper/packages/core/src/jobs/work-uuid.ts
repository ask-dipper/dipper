// Opaque IDs for work that may be tried again, so the audit log refuses it a second time.
import { createHash } from "node:crypto";

/** Namespaced UUIDv8. Work keys may embed chat IDs, so never forward the key itself. */
export function workUuid(...parts: string[]): string {
  const bytes = createHash("sha256").update(JSON.stringify(parts)).digest();
  bytes[6] = (bytes.readUInt8(6) & 15) | 128;
  bytes[8] = (bytes.readUInt8(8) & 63) | 128;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** Names what a job does once, however often it is tried. The last part keeps IDs from before. */
export const effectId = (id: string, step = ""): string => workUuid("effect", id, step, "0");
