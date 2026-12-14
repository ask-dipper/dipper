// Only a native Mac confirmation can start a chat or approve the exact draft. Untrusted
// workspace data is stdin for a fixed program, never shell text, argv or a browser dialog.
import { toolEnv } from "@dipper/core";
import { spawn } from "node:child_process";
import type { Target } from "./site.ts";
import type { Dialogs } from "./window.ts";

const dialog = `
ObjC.import("AppKit");
const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const data = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding)));
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
const alert = $.NSAlert.alloc.init;
alert.messageText = data.title;
alert.informativeText = data.info;
alert.addButtonWithTitle("Cancel");
alert.addButtonWithTitle(data.button);
const scroll = $.NSScrollView.alloc.initWithFrame($.NSMakeRect(0, 0, 460, 165));
scroll.hasVerticalScroller = true;
const text = $.NSTextView.alloc.initWithFrame(scroll.contentView.bounds);
text.editable = false;
text.richText = false;
text.verticallyResizable = true;
text.string = data.preview;
scroll.documentView = text;
alert.accessoryView = scroll;
app.activateIgnoringOtherApps(true);
Number(alert.runModal) === Number($.NSAlertSecondButtonReturn) ? "allow" : "deny";
`;

interface Prompt {
  readonly title: string;
  readonly info: string;
  readonly button: string;
  readonly preview: string;
}

async function confirm(prompt: Prompt): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", dialog], {
      stdio: ["pipe", "pipe", "ignore"],
      env: toolEnv("chromium"),
      timeout: 110_000,
    });
    let result = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      result += chunk;
    });
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.once("close", (code) => {
      resolve(code === 0 && result.trim() === "allow");
    });
    child.stdin.end(JSON.stringify(prompt));
  });
}

export function macDialogs(target: Target, model: string, show = confirm): Dialogs {
  const who = `${target.email}\n${target.origin}`;
  const notice =
    "To rank commands, your TypeSafe account receives only the opening text shown below and standard command summaries.";
  let busy = false;
  async function ask(prompt: Prompt): Promise<boolean> {
    if (busy) {
      return false;
    }
    busy = true;
    try {
      return await show(prompt);
    } catch {
      console.error("Could not open the Mac confirmation. Nothing was approved.");
      return false;
    } finally {
      busy = false;
    }
  }
  return {
    approve: async (preview, jev, selected) =>
      ask({
        title: "Use Pi for this chat on this Mac?",
        info: `${
          who
        }\n\nOpenAI receives this question, your follow-ups, workspace context, results, images and CSV samples under your personal subscription (${
          selected ?? model
        }). You won’t be asked again in this chat. Drafts still need approval.${jev === true ? `\n\n${notice}` : ""}\n\nOnly continue if this workspace permits that.`,
        button: "Start chat",
        preview,
      }),
    approveDraft: async (name, preview) =>
      ask({
        title: `Allow ${name} in this workspace?`,
        info: `${
          who
        }\n\nDipper will save the draft on the workspace server. Review the exact input below.`,
        button: "Save draft",
        preview,
      }),
  };
}
