/**
 * A field map such as `labels` or `formats` with one field set, or removed when `value` is
 * undefined. Null when nothing is left, which removes the whole map.
 */
export function withField<T>(
  map: Readonly<Record<string, T>> | undefined,
  field: string,
  value: T | undefined,
): Record<string, T> | null {
  const next = Object.fromEntries(
    Object.entries({ ...map, [field]: value }).filter(
      (entry): entry is [string, T] => entry[1] !== undefined,
    ),
  );
  return Object.keys(next).length === 0 ? null : next;
}
