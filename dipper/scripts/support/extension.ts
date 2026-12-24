// Native Node strips types before these self-contained functions are written.
// Only the exact workspace origin and a public Chrome native host name go into JS.
import { frames } from "./frames.ts";
import { connectEvents, connectPage, interceptChat, pageRequests } from "./page.ts";
import {
  composerSends,
  composerText,
  clickAction,
  editorAction,
  attached,
  gesture,
} from "./composer.ts";
import { record, relay, workspaceRead } from "./relay.ts";
import { developerTabs, worker, acceptPage, nativePort, tabBinding } from "./worker.ts";

export function extensionFiles(
  origin: string,
  key: string,
  host: string,
): Record<
  "manifest.json" | "worker.js" | "start.js" | "start.html" | "relay.js" | "page.js",
  string
> {
  const url = new URL(origin);
  const matches = [`${url.protocol}//${url.hostname}/*`];
  const site = JSON.stringify(origin);
  const manifest = {
    manifest_version: 3,
    name: "Dipper Pi",
    description: `Open Ask with Pi on this Mac for ${url.hostname}.`,
    version: "1.2.0",
    key,
    permissions: ["nativeMessaging", "declarativeNetRequestWithHostAccess"],
    host_permissions: matches,
    background: { service_worker: "worker.js" },
    action: { default_title: "Open Dipper Pi on this Mac" },
    content_scripts: [
      { world: "ISOLATED", matches, js: ["relay.js"], run_at: "document_start" },
      { world: "MAIN", matches, js: ["page.js"], run_at: "document_start" },
    ],
  };
  return {
    "manifest.json": JSON.stringify(manifest, null, 2),
    "page.js": `(${connectPage.toString()})(${site},${pageRequests.toString()},${connectEvents.toString()},${record.toString()},${interceptChat.toString()});`,
    "relay.js": `(${relay.toString()})(${site},${record.toString()},${workspaceRead.toString()},${composerSends.toString()},${composerText.toString()},${clickAction.toString()},${editorAction.toString()},${attached.toString()},${gesture.toString()});`,
    "worker.js": `(${worker.toString()})(${site},${JSON.stringify(host)},${record.toString()},${developerTabs.toString()},${acceptPage.toString()},${frames.toString()},${nativePort.toString()},${tabBinding.toString()});`,
    "start.html": '<!doctype html><title>Opening Dipper Pi</title><script src="start.js"></script>',
    "start.js": 'chrome.runtime.sendMessage("start");',
  };
}
