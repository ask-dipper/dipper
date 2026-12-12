// Whether a key press went into a field, for the shortcuts that letters and "?" make.

/** Whether a key press went into a field, where "?" is a character to type and not a shortcut. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const field = target.closest(
    'input, textarea, select, [contenteditable], [role="combobox"], [role="listbox"]',
  );
  return field !== null && field.getAttribute("contenteditable") !== "false";
}
