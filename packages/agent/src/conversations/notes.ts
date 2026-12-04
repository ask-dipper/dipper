// Dipper's own notes to the AI model, sent after the person's words in their message. The chat's
// history leaves them out, so every note is written and read back here, in one format.

const NOTE = /\n\n<dipper-note>\n[\s\S]*?\n<\/dipper-note>/g;

/** A note to the AI model, to append to the person's words. */
export function dipperNote(text: string): string {
  return `\n\n<dipper-note>\n${text}\n</dipper-note>`;
}

/** A person's message as the chat shows it, without Dipper's notes to the AI model. */
export function withoutNotes(content: string): string {
  return content.replaceAll(NOTE, "");
}
