// The writes whose question shows a note's words. The words are never kept with the question: the
// card reads them again for whoever opens it (chat/note-questions.ts).
interface NoteCard {
  /** The question in place of the words, when there is nothing to allow. */
  readonly refused: string;
  readonly unchecked: string;
  readonly changed: string;
}

const NOTE_CARDS: ReadonlyMap<string, NoteCard> = new Map([
  [
    "note.publish",
    {
      refused: "This note can’t be published.",
      unchecked:
        "This approval didn't check the note's evidence. Ask again for approval before publishing.",
      changed:
        "The note's evidence or correction changed. Ask again for approval before publishing.",
    },
  ],
  [
    "note.supersede",
    {
      refused: "This note can’t be marked as replaced.",
      unchecked: "This approval didn't check both notes. Ask again for approval.",
      changed: "One of the notes changed. Ask again for approval.",
    },
  ],
  [
    "note.withdraw",
    {
      refused: "This note can’t be withdrawn.",
      unchecked: "This approval didn't check the note. Ask again for approval.",
      changed: "The note changed. Ask again for approval.",
    },
  ],
]);

export const noteCard = (command: string | undefined): NoteCard | undefined =>
  command === undefined ? undefined : NOTE_CARDS.get(command);
