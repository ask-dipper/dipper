// Where a drag of a component starts (concept/apps.md#layout): its title bar or its grip. Its
// content, buttons and menus don't start one, so a chart can still be hovered and a menu opened.

/**
 * Whether a press on `target` starts a drag of the component in `tile`: inside one of the tile's
 * handles (`data-drag-handle`), and not inside a part that keeps its own presses (`data-no-drag`).
 */
export function startsDrag(target: Element | null, tile: Element): boolean {
  if (target === null || !tile.contains(target)) {
    return false;
  }
  const handle = target.closest("[data-drag-handle]");
  return handle !== null && tile.contains(handle) && target.closest("[data-no-drag]") === null;
}
