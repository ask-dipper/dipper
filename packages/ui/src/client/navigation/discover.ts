import { pathOf } from "@dipper/core/browser";

export function discoverPath(id?: string, library = false): string {
  const params = new URLSearchParams();
  if (library) {
    params.set("view", "library");
  }
  if (id !== undefined) {
    params.set("item", id);
  }
  const base = pathOf({ page: "discover" });
  return params.size === 0 ? base : `${base}?${params.toString()}`;
}
