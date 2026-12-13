import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import { changeLibrary } from "../library/db.ts";
import { removeOwned } from "../notes/lifecycle.ts";
import { withWriteLock } from "../repo/lock.ts";
import { checkAudience, keepReaders } from "./audience.ts";
import { getQuestion, missingQuestion, questionView, savedQuestions } from "./question-gallery.ts";
import { knownFields, checkFields } from "./members.ts";
import { onlyMe, personal, type Launch, type Share, type Versioned } from "./share-schema.ts";
import type {
  DraftQuestion,
  SavedQuestion,
  QuestionView,
  UpdateQuestion,
} from "./question-schema.ts";

export function latest(version: number, expected: number): void {
  if (version !== expected) {
    throw new CommandError(
      "conflict",
      "This item changed. Reopen it to review the current version.",
    );
  }
}
function owned(ctx: Context, { id, version }: Versioned, db?: DatabaseSync): SavedQuestion {
  const row = db ? savedQuestions.get(db, id) : savedQuestions.find(ctx, id);
  if (!row || personOf(ctx) !== row.owner) {
    throw missingQuestion();
  }
  latest(row.version, version);
  return row;
}

export async function launchQuestion(ctx: Context, { id, version }: Versioned): Promise<Launch> {
  const view = await getQuestion(ctx, id);
  latest(view.version, version);
  if (!view.ready) {
    throw new CommandError(
      "restricted",
      "Required data is missing or outside your access. Ask a developer to check before sending.",
    );
  }
  return { id, version, text: view.text };
}

function reviewEdit(old: SavedQuestion | undefined, input: DraftQuestion | UpdateQuestion) {
  if (old && !personal(old.audience) && !("confirmShared" in input && input.confirmShared)) {
    throw new CommandError(
      "conflict",
      "Review the new wording and current audience before updating a shared question.",
    );
  }
}
export async function saveQuestion(
  ctx: Context,
  input: DraftQuestion | UpdateQuestion,
): Promise<QuestionView> {
  const fields = await knownFields(ctx);
  checkFields(fields, input.requires);
  const row = changeLibrary(ctx, (db) => {
    const old = "version" in input ? owned(ctx, input, db) : undefined;
    reviewEdit(old, input);
    const next = {
      id: old?.id ?? `question:${randomUUID()}`,
      owner: personOf(ctx),
      version: (old?.version ?? 0) + 1,
      text: input.text.trim(),
      requires: input.requires,
      intendedAudience: input.intendedAudience.trim(),
      audience: old?.audience ?? onlyMe(),
    };
    savedQuestions.put(db, next.id, next);
    return next;
  });
  return questionView(ctx, row, fields);
}

export async function shareQuestion(ctx: Context, input: Share): Promise<QuestionView> {
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const fields = await knownFields(ctx);
      const audience = await checkAudience(ctx, input.audience, true);
      const row = changeLibrary(ctx, (db) => {
        const old = owned(ctx, input, db);
        const next = { ...old, audience, version: old.version + 1 };
        savedQuestions.put(db, old.id, next);
        return next;
      });
      return questionView(ctx, row, fields);
    },
    { signal: ctx.signal },
  );
}

export async function removeQuestion(ctx: Context, input: Versioned): Promise<{ id: string }> {
  return withWriteLock(
    ctx.repoDir,
    async () => {
      const row = owned(ctx, input);
      const rights = await keepReaders(ctx, row);
      return changeLibrary(ctx, (db) => {
        const { id } = owned(ctx, input, db);
        savedQuestions.remove(db, id);
        removeOwned(db, [id], rights);
        return { id };
      });
    },
    { signal: ctx.signal },
  );
}
