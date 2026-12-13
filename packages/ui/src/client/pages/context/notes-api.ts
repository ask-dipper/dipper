import {
  ContextOverview,
  ContextWording,
  NoteList,
  NoteObjects,
  References,
  type NoteObject,
  type LinkNote,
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
  wording: async (id: string, evidenceKey: string): Promise<ContextWording> =>
    run("note.wording", { id, evidenceKey }, ContextWording),
  overview: async (id: string, signal: AbortSignal): Promise<ContextOverview> =>
    run("note.overview", { id }, ContextOverview, signal),
  homes: async (signal: AbortSignal): Promise<NoteObject[]> =>
    run("note.homes", {}, NoteObjects, signal),
  references: async (id: string, signal?: AbortSignal): Promise<References> =>
    run("note.references", { id }, References, signal),
  link: async (input: LinkNote): Promise<void> => {
    await run("note.link", input, References);
    reportWrote();
  },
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

export function objectPath(id: string, tab?: string): string {
  const query = new URLSearchParams({ object: id });
  if (tab !== undefined) {
    query.set("tab", tab);
  }
  return `${pathOf({ page: "context" })}?${query.toString()}`;
}
export function contextPath(id?: string, home?: string): string {
  if (home !== undefined) {
    return objectPath(home) + (id === undefined ? "" : `&note=${encodeURIComponent(id)}`);
  }
  const root = pathOf({ page: "context" });
  return id === undefined ? root : `${root}?${new URLSearchParams({ note: id }).toString()}`;
}
