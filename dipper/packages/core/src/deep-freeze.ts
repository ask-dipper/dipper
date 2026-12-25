/** Freeze the value and everything in it, for one that later requests share. */
export function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return;
  }
  Object.freeze(value);
  const parts: unknown[] = Object.values(value);
  for (const part of parts) {
    deepFreeze(part);
  }
}
