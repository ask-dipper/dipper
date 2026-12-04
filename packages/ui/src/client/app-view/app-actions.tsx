// The app's exports: a PNG of the whole app, and a PDF, in one quiet menu at the end of the filter
// bar. A chat has no exports, so none show there. While one runs, the button spins and says so.
import type { ReactNode } from "react";
import { DownloadMenu, type Download } from "../components/exports.tsx";
import { download, fromBase64 } from "../download.ts";
import { usePage } from "../page.ts";

export function AppActions(): ReactNode {
  const { app, inputs, api } = usePage();
  const { exportApp } = api;
  if (exportApp === undefined) {
    return null;
  }
  const item = (format: "png" | "pdf", name: string): Download => ({
    label: `Download ${name}`,
    working: `Making ${name}…`,
    run: async () => {
      const file = await exportApp({ app: app.id, inputs, format });
      download(file.filename, file.type, fromBase64(file.base64));
    },
  });
  return <DownloadMenu whole items={[item("png", "PNG"), item("pdf", "PDF")]} />;
}
