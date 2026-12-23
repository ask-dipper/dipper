// The box for asking Dipper (prototypes/look-and-feel/src/chat/AskBox.tsx). Enter sends and
// Shift+Enter starts a new line. The box grows with its text up to six lines, then scrolls. While
// the agent works, the round button stops it instead. As the person types, words that name a
// metric or dimension are tagged, and a word that names several opens a "Did you mean" menu
// (concept/chat.md#metric-names-while-typing). Typing @ lists the open app's components and the
// apps, hubs, metrics, and pages the person can open, and the one picked becomes a chip, as does
// the component "Ask about this" was chosen on. Typing / at the start
// lists the skills the person can run, and picking one runs it (concept/skills.md#how-they-run).
// Where the box can start a new chat, /new does that instead of being sent.
import { useCurrent } from "../data/current.ts";
import { useChatCatalog } from "./chat-catalog.ts";
import { phraseOf } from "@dipper/core/browser";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Message } from "./chat-api.ts";
import {
  askExtensions,
  atChip,
  chip,
  componentChip,
  mentionAt,
  placeholderOf,
  questionOf,
  READING,
  skillChip,
  typedIn,
  unsureAt,
  type Reading,
} from "./ask-editor.ts";
import { AttachButton, AttachmentStrip } from "./attachments.tsx";
import { BarChip, NodeChip } from "./selection-chip.tsx";
import type { BarSelection, DriverNodeSelection } from "@dipper/agent/browser";
import { AtMenu, DidYouMean, SlashMenu } from "./did-you-mean.tsx";
import { atOptions, type AtOption } from "./at-menu.ts";
import { useMentionables, type Mentionable } from "./mentions.ts";
import { useListedMetrics } from "../components/metric-card.tsx";
import { choicesIn, vocabularyOf, type Choices, type Meaning } from "./names.ts";
import { runSkill, slashOptions, slashTyped, startsNew, type SlashOption } from "./skills.ts";
import { useAttachments } from "./use-attachments.ts";
import type { Shrink } from "./shrink-image.ts";
import { ThinkingPicker } from "./thinking-picker.tsx";
import { useMenu, type Key } from "./use-menu.ts";
import { ModelPicker } from "./model-picker.tsx";
import type { ModelControl, ThinkingControl } from "./chat-controller.ts";

interface AskBoxProps {
  readonly placeholder: string;
  /** Live workbook context is separate from the editable message. */
  readonly context?: ReactNode;
  /** Sends the text, with the images and CSV files added to the box when there are any. */
  readonly onSend: (message: Message) => void;
  /** Starts a new chat, which /new then does. Left out where the box has no chat to leave. */
  readonly onNew?: (() => void) | undefined;
  /** Shows Stop instead of Send. */
  readonly onStop?: () => void;
  /** Keeps a follow-up in the box while the first message or a setting change is pending. */
  readonly blocked?: boolean;
  readonly className?: string;
  /** The person's earlier questions in the conversation, whose tags hold what they chose. */
  readonly said?: readonly string[] | undefined;
  /** A component, chart selection or driver-tree node to put in the box as a chip. */
  readonly about?: About | undefined;
  /** Puts the keyboard in the box when it first shows, and each time this changes. */
  readonly focusOn?: string | undefined;
  /** What makes a pasted image ready to send. Left out, the browser's own drawing. */
  readonly shrink?: Shrink;
  /** Escape in the box with no menu open over it, which takes the keyboard out of the box. */
  readonly onEscape?: (() => void) | undefined;
  /** Thinking level picker, shown in the box's toolbar when the AI model supports choices. */
  readonly model?: ModelControl | undefined;
  readonly thinking?: ThinkingControl | undefined;
}

/** Takes the images and CSV files among pasted or dropped files. True when it took any. */
type OnFiles = (files: FileList | undefined) => boolean;

const ROUND = "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors";

/**
 * Six lines of text, then the box scrolls. The empty box shows its placeholder.
 * `!` overrides Tiptap's unlayered `.ProseMirror { word-wrap: break-word }` rule so long pasted URLs
 * wrap inside the box.
 */
const EDITOR =
  "my-2 max-h-[7.5rem] min-h-5 overflow-x-hidden overflow-y-auto text-[14px] leading-5 wrap-anywhere! whitespace-pre-wrap text-foreground outline-none [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-fg-3 [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]";

const NO_QUESTIONS: readonly string[] = [];
const NO_CHOICES: Choices = new Map();

/** The newest handlers of what the editor is given: a key, and pasted or dropped files. */
interface Handlers {
  readonly onKey: { readonly current: Key };
  readonly onFiles: { readonly current: OnFiles };
}

/** The editor, which is told each new `reading` and hands each key and file to the handlers. */
function useAskEditor(reading: Reading, { onKey, onFiles }: Handlers): Editor {
  const [extensions] = useState(() => askExtensions(reading));
  const editor = useEditor({
    extensions,
    // The box draws again on every change, to place the menu and to know when it is empty.
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: (state) => ({
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": placeholderOf(state),
        class: EDITOR,
      }),
      handleKeyDown: (_view, event) => onKey.current(event),
      // An image goes to the strip above the box, and anything else is pasted as text.
      handlePaste: (_view, event) => onFiles.current(event.clipboardData?.files),
      handleDrop: (_view, event) => onFiles.current(event.dataTransfer?.files),
    },
  });
  useLayoutEffect(() => {
    editor.view.dispatch(editor.state.tr.setMeta(READING, reading));
  }, [reading, editor]);
  return editor;
}

/** What the box reads words against: the client's names, and what the person chose so far. */
function useReading(placeholder: string, said: readonly string[]) {
  const metrics = useListedMetrics();
  const vocabulary = useMemo(() => vocabularyOf(metrics.values()), [metrics]);
  const [picks, setPicks] = useState(NO_CHOICES);
  const reading = useMemo(
    () => ({ vocabulary, choices: new Map([...choicesIn(said), ...picks]), placeholder }),
    [vocabulary, said, picks, placeholder],
  );
  return { reading, picks, setPicks };
}

/** A page selection and what to call once the ask box holds it. */
export type About = (
  | { readonly component: Mentionable }
  | {
      readonly bar: BarSelection;
      /** A question to draft beside the selection, for the person to edit and send. */
      readonly question?: string | undefined;
    }
  | { readonly node: DriverNodeSelection }
) & {
  readonly taken: () => void;
};

type AttachedSelection =
  | { readonly kind: "bar"; readonly bar: BarSelection }
  | { readonly kind: "node"; readonly node: DriverNodeSelection };

function attachmentFrom(about: About | undefined): AttachedSelection | undefined {
  if (about === undefined) {
    return undefined;
  }
  if ("bar" in about) {
    return { kind: "bar", bar: about.bar };
  }
  return "node" in about ? { kind: "node", node: about.node } : undefined;
}

function metroStarter(metro: NonNullable<BarSelection["metro"]>): string {
  const level = metro.level ?? "metro";
  const gap = "index" in metro ? metro.index.score - 1 : metro.value - metro.average;
  if (metro.markets === 1 || gap === 0) {
    return `What explains this ${level}’s performance?`;
  }
  return gap > 0
    ? `Why is this ${level} above the mapped average?`
    : `Why is this ${level} below the mapped average?`;
}

/** The question to draft beside a selection: the one the person picked, or a metro's own. */
function starterFor(about: About): string | undefined {
  if (!("bar" in about)) {
    return undefined;
  }
  const { metro } = about.bar;
  return about.question ?? (metro === undefined ? undefined : metroStarter(metro));
}

// Only retract text we supplied. A person's edits belong to them even if they change the chip.
function useSuggestedQuestion(editor: Editor) {
  const starter = useRef<string | undefined>(undefined);
  function retract() {
    if (starter.current !== undefined && typedIn(editor.state.doc) === starter.current) {
      editor.commands.clearContent();
    }
    starter.current = undefined;
  }
  function replace(about: About) {
    retract();
    const question = starterFor(about);
    if (question !== undefined && typedIn(editor.state.doc) === "") {
      starter.current = question;
      editor.chain().focus("end").insertContent(question).run();
    } else {
      editor.chain().focus("end").run();
    }
  }
  return { retract, replace };
}

/**
 * Component mentions go in the editor; chart or driver-node data stays with the unsent question as
 * an attachment. A component asked about after a data selection leaves the chip intact, while a
 * new bar or node replaces the previous one.
 */
function useAbout(editor: Editor, about: About | undefined) {
  const [selection, setSelection] = useState<AttachedSelection>();
  const [received, setReceived] = useState<About>();
  if (about !== received) {
    setReceived(about);
    const next = attachmentFrom(about);
    if (next !== undefined) {
      setSelection(next);
    }
  }
  const suggestion = useSuggestedQuestion(editor);
  const last = useRef<About>(undefined);
  useEffect(() => {
    if (about === undefined || about === last.current) {
      return;
    }
    last.current = about;
    if ("component" in about) {
      editor.chain().focus("end").insertContent(componentChip(about.component)).run();
    } else {
      suggestion.replace(about);
    }
    about.taken();
  }, [editor, about, suggestion]);
  const clearSelection = (): void => {
    suggestion.retract();
    setSelection(undefined);
  };
  return {
    bar: selection?.kind === "bar" ? selection.bar : undefined,
    node: selection?.kind === "node" ? selection.node : undefined,
    clearSelection,
  };
}

/** Puts the keyboard at the end of the box when it first shows and when `on` changes. */
function useFocus(editor: Editor, on: string | undefined): void {
  useEffect(() => {
    if (on !== undefined && !editor.isFocused) {
      editor.commands.focus("end");
    }
  }, [editor, on]);
}

/** What the person can name, while the caret types after an @: components, apps, hubs, and more. */
function useMentions(editor: Editor) {
  const components = useMentionables();
  const { places: known, mentions } = useChatCatalog();
  const metrics = useListedMetrics();
  const at = mentionAt(editor.state);
  const open = at !== undefined;
  // A fresh read for each opening. Never show a past title while its access is being rechecked.
  const read = useMemo(
    () => (open && mentions ? async (signal: AbortSignal) => mentions(signal) : undefined),
    [open, mentions],
  );
  const current = useCurrent(read);
  const places = current.state === "loaded" ? { ...known, ...current.value } : known;
  const options = at === undefined ? [] : atOptions({ components, places, metrics }, at.typed);
  const pick = (option: AtOption): void => {
    if (at !== undefined) {
      editor.chain().focus().insertContentAt({ from: at.from, to: at.to }, atChip(option)).run();
    }
  };
  // Named by where the @ is, so Escape keeps the menu closed as the words go on.
  const id = at === undefined ? "" : `@${String(at.from)}`;
  const menu = useMenu({ id, options, onPick: pick, first: 0 });
  return { menu, options, pick };
}

/** What the / menu does with a pick: a skill is sent, and /new starts a new chat where it can. */
interface SlashActions {
  readonly send: (text: string) => void;
  readonly startNew: (() => void) | undefined;
}

/**
 * /new and the skills to run, while the box holds only a / and the start of a name. Picking a
 * skill sends it, and picking /new starts a new chat. Tab puts the skill in the box as a chip
 * instead, with the caret after it for the words to send with it.
 */
function useSlashMenu(editor: Editor, { send, startNew }: SlashActions) {
  const typed = slashTyped(typedIn(editor.state.doc));
  const options = slashOptions(useChatCatalog().skills, typed ?? "", startNew !== undefined);
  const pick = (option: SlashOption): void => {
    if (option.kind === "skill") {
      send(runSkill(option.skill.name));
      return;
    }
    startNew?.();
  };
  const onTab = (option: SlashOption): void => {
    if (option.kind === "skill") {
      editor.chain().focus().selectAll().insertContent(skillChip(option.skill.name)).run();
      return;
    }
    pick(option);
  };
  const id = typed === undefined ? "" : `/${typed}`;
  const menu = useMenu({ id, options, onPick: pick, first: 0, onTab });
  return { menu, options, pick };
}

/** "Did you mean" for the words at the caret, unless `off`, and the choices made in it. */
function useNames(editor: Editor, read: ReturnType<typeof useReading>, off: boolean) {
  const { picks, setPicks } = read;
  const unsure = off ? undefined : unsureAt(editor.state);
  const pick = (meaning: Meaning): void => {
    if (unsure === undefined) {
      return;
    }
    const { from, to, words } = unsure;
    setPicks(new Map([...picks, [phraseOf(words), meaning.name]]));
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, chip("metric", meaning.name, words))
      .run();
  };
  const id = unsure === undefined ? "" : `${String(unsure.from)} ${unsure.words}`;
  const menu = useMenu({ id, options: unsure?.candidates ?? [], onPick: pick });
  return { menu, unsure, pick };
}

interface MenusProps {
  readonly skills: ReturnType<typeof useSlashMenu>;
  readonly mentions: ReturnType<typeof useMentions>;
  readonly names: ReturnType<typeof useNames>;
}

/** The menus over the box, each drawn while it is open. */
function Menus({ skills, mentions, names }: MenusProps): ReactNode {
  return (
    <>
      {skills.menu.open ? (
        <SlashMenu options={skills.options} active={skills.menu.active} onPick={skills.pick} />
      ) : null}
      {mentions.menu.open ? (
        <AtMenu options={mentions.options} active={mentions.menu.active} onPick={mentions.pick} />
      ) : null}
      {names.menu.open && names.unsure !== undefined ? (
        <DidYouMean
          words={names.unsure.words}
          candidates={names.unsure.candidates}
          active={names.menu.active}
          onPick={names.pick}
        />
      ) : null}
    </>
  );
}

/** The images and CSV files waiting in the box, and the newest way to add pasted ones. */
function useFiles(shrink: Shrink | undefined) {
  const attached = useAttachments(shrink);
  const onFiles = useRef<OnFiles>(() => false);
  useLayoutEffect(() => {
    onFiles.current = (files) => attached.add([...(files ?? [])]);
  });
  return { attached, onFiles };
}

/**
 * Takes an image dropped anywhere on the box, such as beside the text, where the editor doesn't
 * see it. Without this the browser would leave the page to show the file.
 */
function dropOn(add: (files: readonly File[]) => boolean) {
  return {
    onDragOver: (event: DragEvent): void => {
      if (event.dataTransfer.types.includes("Files")) {
        event.preventDefault();
      }
    },
    onDrop: (event: DragEvent): void => {
      // The editor has already taken a drop it prevented.
      if (!event.defaultPrevented && add([...event.dataTransfer.files])) {
        event.preventDefault();
      }
    },
  };
}

interface SendingParts {
  readonly props: AskBoxProps;
  readonly editor: Editor;
  readonly attached: ReturnType<typeof useAttachments>;
  readonly words: ReturnType<typeof useReading>;
  readonly selection: ReturnType<typeof useAbout>;
}

/** What leaves the box: a message with its images and files, or /new, which starts a new chat. */
function sending({ props, editor, attached, words, selection }: SendingParts) {
  const { onSend, onNew } = props;
  const clear = (): void => {
    editor.commands.clearContent();
    // The question's tags hold the choices from here on.
    words.setPicks(NO_CHOICES);
    selection.clearSelection();
  };
  const sendText = (sent: string, original?: string): void => {
    if (attached.preparing || props.blocked === true) {
      return;
    }
    onSend({
      text: sent,
      ...(original !== undefined && original !== "" ? { typed: original } : {}),
      ...(attached.images.length === 0 ? {} : { images: attached.images }),
      ...(attached.files.length === 0 ? {} : { files: attached.files }),
      ...(selection.bar === undefined ? {} : { bar: selection.bar }),
      ...(selection.node === undefined ? {} : { node: selection.node }),
    });
    attached.clear();
    clear();
  };
  // /new leaves the chat and discards this draft, including images still being prepared.
  const startNew =
    onNew === undefined
      ? undefined
      : (): void => {
          onNew();
          attached.clear();
          clear();
        };
  // Each chip is a character of what is typed, so a box holding only a chip isn't empty.
  const typed = typedIn(editor.state.doc);
  const empty = typed.trim() === "" && attached.images.length + attached.files.length === 0;
  const send = (): void => {
    if (startNew !== undefined && startsNew(typed)) {
      startNew();
    } else if (!empty) {
      const doc = editor.state.doc;
      // Do not expand chips into app titles or metric IDs for discovery.
      sendText(
        questionOf(doc, words.reading),
        doc.textBetween(0, doc.content.size, "\n", " ").trim(),
      );
    }
  };
  return { sendText, startNew, send, empty };
}

interface OwnKeyParts {
  readonly editor: Editor;
  readonly send: () => void;
  readonly onEscape: (() => void) | undefined;
}

/** A key no menu took: Escape leaves the box, Enter sends, and Shift+Enter starts a new line. */
function ownKey(event: KeyboardEvent, { editor, send, onEscape }: OwnKeyParts): boolean {
  // isComposing: an Enter that confirms an IME word (Japanese, Chinese) must not send.
  if (event.isComposing) {
    return false;
  }
  // The editor keeps every Escape from the browser's own handling, so nothing above the box can
  // tell an Escape a menu took from one that leaves the box. The box says so itself.
  if (event.key === "Escape" && onEscape !== undefined) {
    onEscape();
    return true;
  }
  if (event.key !== "Enter") {
    return false;
  }
  if (!event.shiftKey) {
    send();
  }
  return event.shiftKey ? editor.commands.splitBlock() : true;
}

interface AskInputRowProps {
  readonly editor: Editor;
  readonly addFile: (files: readonly File[]) => boolean;
  readonly empty: boolean;
  readonly onSend: () => void;
  readonly onStop: (() => void) | undefined;
  readonly model: ModelControl | undefined;
  readonly thinking: ThinkingControl | undefined;
}

function AskInputRow({
  editor,
  addFile,
  empty,
  onSend,
  onStop,
  model,
  thinking,
}: AskInputRowProps): ReactNode {
  const withToolbar = model !== undefined || thinking !== undefined;
  return (
    <div className={withToolbar ? "flex min-w-0 flex-col" : "flex min-w-0 items-end gap-2"}>
      <EditorContent
        editor={editor}
        className={withToolbar ? "min-w-0 pr-2.5" : "min-w-0 flex-1 self-center"}
      />
      <div
        className={
          withToolbar
            ? "mt-1 flex min-w-0 items-center justify-between gap-2"
            : "flex shrink-0 items-center gap-2"
        }
      >
        {withToolbar ? (
          <div className="flex min-w-0 items-center">
            {model && <ModelPicker {...model} />}
            {thinking && <ThinkingPicker {...thinking} />}
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <AttachButton add={addFile} />
          <RoundButton empty={empty} onSend={onSend} onStop={onStop} />
        </div>
      </div>
    </div>
  );
}

export function AskBox(props: AskBoxProps): ReactNode {
  const { placeholder, onStop, className, said = NO_QUESTIONS, about, focusOn, onEscape } = props;
  const words = useReading(placeholder, said);
  const { reading } = words;
  const onKey = useRef<Key>(() => false);
  const { attached, onFiles } = useFiles(props.shrink);
  const editor = useAskEditor(reading, { onKey, onFiles });
  useFocus(editor, focusOn);
  const selection = useAbout(editor, about);
  const mentions = useMentions(editor);
  const names = useNames(editor, words, mentions.menu.open);
  const { sendText, startNew, send, empty } = sending({
    props,
    editor,
    attached,
    words,
    selection,
  });
  const skills = useSlashMenu(editor, { send: sendText, startNew });
  useLayoutEffect(() => {
    onKey.current = (event) =>
      skills.menu.key(event) ||
      mentions.menu.key(event) ||
      names.menu.key(event) ||
      ownKey(event, { editor, send, onEscape });
  });
  return (
    <div
      data-dipper-composer=""
      {...dropOn(attached.add)}
      className={cn(
        "relative flex min-w-0 flex-col rounded-[22px] border bg-card p-1.5 pl-4 shadow-card focus-within:border-line-strong",
        className,
      )}
    >
      <Menus skills={skills} mentions={mentions} names={names} />
      {props.context}
      <AttachmentStrip attached={attached} />
      {selection.bar === undefined ? null : (
        <div className="min-w-0 pt-1.5 pb-1">
          <BarChip bar={selection.bar} onRemove={selection.clearSelection} />
        </div>
      )}
      {selection.node === undefined ? null : (
        <div className="min-w-0 pt-1.5 pb-1">
          <NodeChip node={selection.node} onRemove={selection.clearSelection} />
        </div>
      )}
      <AskInputRow
        editor={editor}
        addFile={attached.add}
        empty={empty || attached.preparing || props.blocked === true}
        onSend={send}
        onStop={onStop}
        model={props.model}
        thinking={props.thinking}
      />
    </div>
  );
}

interface RoundButtonProps {
  readonly empty: boolean;
  readonly onSend: () => void;
  readonly onStop: (() => void) | undefined;
}

/**
 * Send, or Stop while the agent works. Once the box has words while it works, Send shows beside
 * Stop, and what it sends waits for the agent to read it.
 */
function RoundButton({ empty, onSend, onStop }: RoundButtonProps): ReactNode {
  if (onStop === undefined) {
    return <SendButton empty={empty} onSend={onSend} />;
  }
  return (
    <div className="flex shrink-0 gap-1.5">
      {empty ? null : <SendButton empty={false} onSend={onSend} />}
      <button
        type="button"
        aria-label="Stop"
        onClick={onStop}
        className={cn(ROUND, "border bg-card text-foreground hover:bg-hover")}
      >
        <SquareIcon className="size-3.5 fill-current" />
      </button>
    </div>
  );
}

function SendButton({ empty, onSend }: Omit<RoundButtonProps, "onStop">): ReactNode {
  return (
    <button
      type="button"
      aria-label="Send"
      disabled={empty}
      onClick={onSend}
      // Quiet grey while there is nothing to send, and the accent once there is.
      className={cn(
        ROUND,
        "bg-brand text-brand-foreground hover:bg-brand-strong disabled:bg-sunken disabled:text-fg-3",
      )}
    >
      <ArrowUpIcon className="size-[18px]" strokeWidth={2.5} />
    </button>
  );
}
