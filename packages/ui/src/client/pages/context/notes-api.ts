import {
  NoteList,
  NoteDetail,
  NoteDownload,
  RemovedNote,
  pathOf,
  type CheckNote,
  type SaveNote,
  type NoteView,
} from "@dipper/core/browser";
import { run } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { download } from "../../download.ts";

export const noteApi = {
  list: async (signal: AbortSignal): Promise<{ notes: NoteView[]; canShare: boolean }> =>
    run("note.list", {}, NoteList, signal),
  get: async (id: string, signal?: AbortSignal): Promise<NoteDetail> =>
    run("note.get", { id }, NoteDetail, signal),
  save: async (note: SaveNote): Promise<NoteDetail> => run("note.save", note, NoteDetail),
  check: async (input: CheckNote, dispute: boolean): Promise<NoteDetail> =>
    run(dispute ? "note.dispute" : "note.verify", input, NoteDetail),
  remove: async ({ id, version }: NoteView): Promise<void> => {
    await run("note.remove", { id, version }, RemovedNote);
    reportWrote();
  },
  download: async (id?: string): Promise<void> => {
    const result = await run("note.export", id === undefined ? {} : { id }, NoteDownload);
    download(result.name, "text/markdown;charset=utf-8", new Blob([result.markdown]));
  },
};

export function contextPath(id?: string): string {
  const root = pathOf({ page: "context" });
  return id === undefined ? root : `${root}?${new URLSearchParams({ note: id }).toString()}`;
}
