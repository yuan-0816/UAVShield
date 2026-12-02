/** Single rich text editor for operation, result and common step sentences.

  The sentence the inspector sees is the sentence the report will contain: a
  field reference shows its current value inline, a figure reference keeps the
  current `圖 N` style until ticket 02 replaces it. The stored contract stays
  the plain token string (ADR-0036); conversion happens only at this boundary.

  Typing is local to the editor until blur, like the old text control, so one
  keystroke never rebuilds the canvas. Discrete atom commands (insert, remove,
  paste) emit and save immediately because they cannot wait for a blur.
*/

import { Editor, Extension } from "@tiptap/core";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorContent, useEditor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import { Button, Dropdown, Input, Modal } from "antd";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { translateApiError, translateApiIssues } from "../api/messages";
import { MAX_FIELD_NAME_LENGTH, type FieldValueScope } from "./inspectionFieldTokens";
import type { FigureContext } from "./inspectionFigureNumbers";
import {
  docToStepText,
  STEP_TEXT_FIELD_NODE,
  STEP_TEXT_FIGURE_NODE,
  stepTextToDoc,
} from "./inspectionStepText";
import {
  buildInsertEntries,
  fieldDropdownItems,
  figureDropdownItems,
  insertEntryForKey,
  type InsertEntry,
  type InsertEntryGroups,
} from "./inspectionStepTextInsert";
import { StepTextFieldRef, StepTextFigureRef } from "./inspectionStepTextNodes";
import { caretParagraphStart, slashAnchorPosition } from "./inspectionStepTextSlash";
import { StepTextAtomProvider } from "./inspectionStepTextViews";
import type { StepTextFieldContext } from "./inspectionStepTextViews";
import { StepTextSlashMenu, type SlashMenuPosition } from "./StepTextSlashMenu";

export type { StepTextFieldContext } from "./inspectionStepTextViews";

/** Editor-local undo/redo: the canvas keeps its own history (ticket US92). */
const StepTextHistory = Extension.create({
  name: "stepTextHistory",

  addKeyboardShortcuts() {
    return {
      "Mod-z": () => undo(this.editor.state, this.editor.view.dispatch),
      "Shift-Mod-z": () => redo(this.editor.state, this.editor.view.dispatch),
      "Mod-y": () => redo(this.editor.state, this.editor.view.dispatch),
    };
  },

  addProseMirrorPlugins() {
    return [history()];
  },
});

const STEP_TEXT_EXTENSIONS = [
  Document,
  Paragraph,
  Text,
  StepTextHistory,
  StepTextFieldRef,
  StepTextFigureRef,
];

/** Our atom markup marks a copy that came from this editor; plain external
  HTML never carries it even when a generic `data-pm-slice` attribute is there. */
function carriesStepTextAtoms(html: string): boolean {
  return /\bdata-(?:field|group)-id\s*=/.test(html);
}

/** Last-resort plain text when a clipboard provides HTML but no text flavor. */
function htmlToPlainText(html: string): string {
  const container = document.createElement("div");
  container.innerHTML = html;
  const parts: string[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? "");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    const element = node as HTMLElement;
    if (element.tagName === "BR") {
      parts.push("\n");
      return;
    }
    const block = /^(P|DIV|LI|TR|H[1-6]|BLOCKQUOTE|PRE|UL|OL|TABLE)$/.test(element.tagName);
    if (block && parts.length > 0 && !parts[parts.length - 1]?.endsWith("\n")) {
      parts.push("\n");
    }
    element.childNodes.forEach(visit);
    if (block && !parts[parts.length - 1]?.endsWith("\n")) {
      parts.push("\n");
    }
  };
  container.childNodes.forEach(visit);
  return parts
    .join("")
    .replace(/\n{2,}/g, "\n")
    .replace(/\n+$/, "");
}

export type StepTextEditorProps = {
  text: string;
  /** Accessible name of the editor, e.g. 操作內容 or 結果敘述. */
  label: string;
  placeholder: string;
  /** Command surface (insert menu) stays disabled while a command runs. */
  blocked: boolean;
  /** A completed work locks the sentence and its values. */
  textBlocked: boolean;
  fieldContext: StepTextFieldContext;
  figureContext?: FigureContext | null;
  onEdit: (text: string) => void;
  onCommit: () => void;
  onFieldValueInput: (scope: FieldValueScope, fieldId: string, value: string) => void;
  onFieldValueCommit: () => void;
  /** Create one field definition in place and resolve its stable id. */
  onCreateField: (scope: FieldValueScope, name: string) => Promise<string>;
};

export function StepTextEditor({
  text,
  label,
  placeholder,
  blocked,
  textBlocked,
  fieldContext,
  figureContext = null,
  onEdit,
  onCommit,
  onFieldValueInput,
  onFieldValueCommit,
  onCreateField,
}: StepTextEditorProps) {
  const { t } = useTranslation();
  const editorRef = useRef<Editor | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const slashMenuRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef(text);
  const callbacksRef = useRef({ onEdit, onCommit });
  const composingRef = useRef(false);
  const blurPendingRef = useRef(false);
  const [createScope, setCreateScope] = useState<FieldValueScope | null>(null);
  const [createName, setCreateName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [slash, setSlash] = useState<SlashMenuPosition | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashOpenRef = useRef(false);
  const slashIndexRef = useRef(0);
  const slashEntriesRef = useRef<InsertEntry[]>([]);
  /** Document position of the slash that opened the menu. */
  const slashAnchorRef = useRef<number | null>(null);
  /** Paragraph start at open time; moving to another line closes the menu. */
  const slashParagraphRef = useRef<number | null>(null);

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    callbacksRef.current = { onEdit, onCommit };
  }, [onEdit, onCommit]);

  function currentText(instance: Editor): string {
    return docToStepText(instance.getJSON());
  }

  /** Emit the sentence and save it now: used after one discrete command. */
  function emitAndSave(): void {
    const instance = editorRef.current;
    if (instance === null || instance.isDestroyed) {
      return;
    }
    callbacksRef.current.onEdit(currentText(instance));
    callbacksRef.current.onCommit();
  }

  function commitNow(): void {
    const instance = editorRef.current;
    if (instance === null || instance.isDestroyed) {
      return;
    }
    const next = currentText(instance);
    if (next !== textRef.current) {
      callbacksRef.current.onEdit(next);
    }
    callbacksRef.current.onCommit();
  }

  /** Backspace/Delete next to an inline atom deletes the whole atom. */
  function handleAtomKeyDown(view: EditorView, event: KeyboardEvent): boolean {
    if (event.key !== "Backspace" && event.key !== "Delete") {
      return false;
    }
    const { selection } = view.state;
    if (!selection.empty) {
      return false;
    }
    const position = event.key === "Backspace" ? selection.from - 1 : selection.from;
    if (position < 0) {
      return false;
    }
    const node = view.state.doc.nodeAt(position);
    if (
      node === null ||
      (node.type.name !== STEP_TEXT_FIELD_NODE && node.type.name !== STEP_TEXT_FIGURE_NODE)
    ) {
      return false;
    }
    event.preventDefault();
    view.dispatch(view.state.tr.delete(position, position + node.nodeSize));
    emitAndSave();
    return true;
  }

  /** Only an internal copy keeps its atoms; external HTML becomes plain text. */
  function handlePaste(_view: EditorView, event: ClipboardEvent): boolean {
    const html = event.clipboardData?.getData("text/html") ?? "";
    if (html !== "" && carriesStepTextAtoms(html)) {
      return false;
    }
    const plain = event.clipboardData?.getData("text/plain") ?? "";
    const text = plain !== "" ? plain : html !== "" ? htmlToPlainText(html) : "";
    const instance = editorRef.current;
    if (instance === null) {
      return false;
    }
    event.preventDefault();
    if (text === "") {
      return true;
    }
    const blocks = stepTextToDoc(text).content ?? [];
    if (blocks.length === 1) {
      instance
        .chain()
        .focus()
        .insertContent(blocks[0]?.content ?? [])
        .run();
    } else {
      instance.chain().focus().insertContent(blocks).run();
    }
    emitAndSave();
    return true;
  }

  /** Where the inline slash menu should appear, relative to this editor. */
  function slashMenuPosition(instance: Editor): SlashMenuPosition {
    const container = containerRef.current;
    const rect = container?.getBoundingClientRect();
    try {
      const coords = instance.view.coordsAtPos(instance.state.selection.from);
      return {
        left: Math.max(0, coords.left - (rect?.left ?? 0)),
        top: Math.max(0, coords.bottom - (rect?.top ?? 0) + 4),
      };
    } catch {
      return { left: 0, top: container?.clientHeight ?? 0 };
    }
  }

  function moveSlashSelection(delta: number): void {
    setSlashIndex((current) => {
      const count = slashEntriesRef.current.length;
      if (count === 0) {
        return 0;
      }
      return (current + delta + count) % count;
    });
  }

  /** Up/Down/Enter/Esc belong to the slash menu while it is open. */
  function handleEditorKeyDown(view: EditorView, event: KeyboardEvent): boolean {
    if (slashOpenRef.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        setSlash(null);
        return true;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        moveSlashSelection(event.key === "ArrowDown" ? 1 : -1);
        return true;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const entry = slashEntriesRef.current[slashIndexRef.current];
        if (entry === undefined) {
          setSlash(null);
        } else {
          chooseSlashEntry(entry);
        }
        return true;
      }
    }
    return handleAtomKeyDown(view, event);
  }

  const editor = useEditor({
    extensions: STEP_TEXT_EXTENSIONS,
    content: stepTextToDoc(text),
    editable: !textBlocked,
    editorProps: {
      attributes: {
        class: "inspection-step-text__content nodrag",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        "data-placeholder": placeholder,
        spellcheck: "false",
      },
      handleKeyDown: handleEditorKeyDown,
      handlePaste,
      // The node grows with its content (no internal scrolling), so ProseMirror
      // never needs to measure and scroll the caret into view.
      handleScrollToSelection: () => true,
      handleDOMEvents: {
        compositionstart: () => {
          composingRef.current = true;
          return false;
        },
        compositionend: () => {
          composingRef.current = false;
          if (blurPendingRef.current) {
            blurPendingRef.current = false;
            commitNow();
          }
          return false;
        },
      },
    },
    onUpdate: ({ editor: instance }) => {
      const anchor = slashAnchorPosition(instance);
      if (anchor === null) {
        slashAnchorRef.current = null;
        slashParagraphRef.current = null;
        setSlash(null);
        return;
      }
      slashAnchorRef.current = anchor;
      slashParagraphRef.current = caretParagraphStart(instance);
      setSlashIndex(0);
      setSlash(slashMenuPosition(instance));
    },
    onSelectionUpdate: ({ editor: instance }) => {
      if (!slashOpenRef.current) {
        return;
      }
      const anchor = slashAnchorRef.current;
      const paragraph = slashParagraphRef.current;
      const { selection } = instance.state;
      if (
        anchor === null ||
        paragraph === null ||
        !selection.empty ||
        selection.$from.start() !== paragraph
      ) {
        slashAnchorRef.current = null;
        slashParagraphRef.current = null;
        setSlash(null);
        return;
      }
      setSlash(slashMenuPosition(instance));
    },
    onBlur: () => {
      if (composingRef.current) {
        blurPendingRef.current = true;
        return;
      }
      commitNow();
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    if (editor === null) {
      return;
    }
    editor.setEditable(!textBlocked);
  }, [editor, textBlocked]);

  useEffect(() => {
    if (editor === null || editor.isDestroyed || editor.isFocused) {
      return;
    }
    if (text === docToStepText(editor.getJSON())) {
      return;
    }
    editor.commands.setContent(stepTextToDoc(text), { emitUpdate: false });
  }, [editor, text]);

  // The editor blurs before a menu item's click reaches React, so the menu
  // stays open across that blur and closes on an outside mousedown instead.
  useEffect(() => {
    if (slash === null) {
      return;
    }
    function handleOutside(event: MouseEvent): void {
      const target = event.target;
      if (target instanceof Node && slashMenuRef.current?.contains(target)) {
        return;
      }
      setSlash(null);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
    };
  }, [slash]);

  function insertField(fieldId: string): void {
    const instance = editorRef.current;
    if (instance === null) {
      return;
    }
    instance
      .chain()
      .focus()
      .insertContent({ type: STEP_TEXT_FIELD_NODE, attrs: { fieldId } })
      .run();
    emitAndSave();
  }

  function insertFigure(groupId: string): void {
    const instance = editorRef.current;
    if (instance === null) {
      return;
    }
    let chain = instance.chain().focus();
    const { selection } = instance.state;
    if (selection.empty) {
      const { $from } = selection;
      // The figure atom renders "如圖"; if the author typed it already (with
      // optional trailing spaces), remove that copy so the sentence never
      // reads "如圖如圖6.2.1-1".
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
      const typedPrefix = /如圖[ \t\u00a0\u3000]*$/.exec(textBefore);
      if (typedPrefix !== null) {
        chain = chain.deleteRange({
          from: $from.pos - typedPrefix[0].length,
          to: $from.pos,
        });
      }
    }
    chain.insertContent({ type: STEP_TEXT_FIGURE_NODE, attrs: { groupId } }).run();
    emitAndSave();
  }

  /** Remove the slash that opened the menu, wherever the caret has moved. */
  function removeSlash(): void {
    const instance = editorRef.current;
    const position = slashAnchorRef.current;
    slashAnchorRef.current = null;
    slashParagraphRef.current = null;
    if (instance === null || position === null) {
      return;
    }
    if (instance.state.doc.textBetween(position, position + 1, undefined, "\ufffc") !== "/") {
      return;
    }
    instance
      .chain()
      .focus()
      .deleteRange({ from: position, to: position + 1 })
      .run();
  }

  function runInsertEntry(entry: InsertEntry): void {
    if (entry.kind === "field") {
      insertField(entry.fieldId);
      return;
    }
    if (entry.kind === "figure") {
      insertFigure(entry.groupId);
      return;
    }
    beginCreateField(entry.scope);
  }

  function chooseSlashEntry(entry: InsertEntry): void {
    setSlash(null);
    removeSlash();
    runInsertEntry(entry);
  }

  function beginCreateField(scope: "common" | "scenario"): void {
    setCreateName("");
    setCreateError(null);
    if (scope === "scenario" && fieldContext.scenarioId !== null) {
      setCreateScope({ kind: "scenario", scenarioId: fieldContext.scenarioId });
      return;
    }
    setCreateScope({ kind: "common" });
  }

  function handleMenuKey(key: string): void {
    const entry = insertEntryForKey(insertEntries, key);
    if (entry !== undefined) {
      runInsertEntry(entry);
    }
  }

  function handleCreateCancel(): void {
    setCreateScope(null);
    setCreateName("");
    setCreateError(null);
  }

  async function handleCreateSubmit(): Promise<void> {
    if (createScope === null || creating) {
      return;
    }
    const name = createName.trim();
    if (name === "") {
      setCreateError(t("errors.inspectionWork.fieldNameRequired"));
      return;
    }
    if (name.length > MAX_FIELD_NAME_LENGTH) {
      setCreateError(t("errors.inspectionWork.fieldNameTooLong"));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const fieldId = await onCreateField(createScope, name);
      setCreateScope(null);
      setCreateName("");
      insertField(fieldId);
    } catch (error) {
      const issues = translateApiIssues(t, error);
      setCreateError(issues.length > 0 ? issues.join("；") : translateApiError(t, error));
    } finally {
      setCreating(false);
    }
  }

  const insertEntries: InsertEntryGroups = buildInsertEntries({
    fieldContext,
    figureContext,
    labels: {
      createCommon: t("inspectionWork.fields.createCommon"),
      createScenario: t("inspectionWork.fields.createScenario"),
    },
  });
  const slashEntries = insertEntries.all;

  useEffect(() => {
    slashEntriesRef.current = slashEntries;
    slashIndexRef.current = slashIndex;
    slashOpenRef.current = slash !== null;
  });

  const fieldMenuItems = fieldDropdownItems(insertEntries);
  const figureMenuItems = figureDropdownItems(
    insertEntries,
    t("inspectionWork.figures.emptyOptions"),
  );

  return (
    <div ref={containerRef} className="inspection-canvas-node__content">
      <StepTextAtomProvider
        value={{
          fields: fieldContext,
          figures: figureContext,
          locked: textBlocked,
          onFieldValueInput,
          onFieldValueCommit,
          onDiscreteChange: emitAndSave,
        }}
      >
        <EditorContent editor={editor} />
      </StepTextAtomProvider>
      {slash !== null && (
        <StepTextSlashMenu
          menuRef={slashMenuRef}
          position={slash}
          groups={insertEntries}
          activeKey={slashEntries[slashIndex]?.key ?? null}
          labels={{
            menu: t("inspectionWork.fields.slashMenuLabel"),
            fields: t("inspectionWork.fields.slashFieldsGroup"),
            figures: t("inspectionWork.figures.slashFiguresGroup"),
            create: t("inspectionWork.fields.slashCreateGroup"),
          }}
          onChoose={chooseSlashEntry}
        />
      )}
      <div className="inspection-step-text__actions">
        <Dropdown
          trigger={["click"]}
          disabled={blocked}
          menu={{ items: fieldMenuItems, onClick: ({ key }) => handleMenuKey(key) }}
        >
          <Button
            size="small"
            disabled={blocked}
            className="nodrag"
            aria-label={t("inspectionWork.fields.insert")}
          >
            {t("inspectionWork.fields.insert")}
          </Button>
        </Dropdown>
        {figureContext !== null && (
          <Dropdown
            trigger={["click"]}
            disabled={blocked}
            menu={{ items: figureMenuItems, onClick: ({ key }) => handleMenuKey(key) }}
          >
            <Button
              size="small"
              disabled={blocked}
              className="nodrag"
              aria-label={t("inspectionWork.figures.insert")}
            >
              {t("inspectionWork.figures.insert")}
            </Button>
          </Dropdown>
        )}
      </div>
      <Modal
        open={createScope !== null}
        title={t("inspectionWork.fields.createTitle")}
        okText={t("inspectionWork.fields.submitCreate")}
        cancelText={t("inspectionWork.fields.cancel")}
        confirmLoading={creating}
        okButtonProps={{ autoInsertSpace: false }}
        cancelButtonProps={{ autoInsertSpace: false }}
        onOk={() => void handleCreateSubmit()}
        onCancel={handleCreateCancel}
      >
        <label className="inspection-canvas-field-create">
          <span>{t("inspectionWork.fields.nameLabel")}</span>
          <Input
            value={createName}
            placeholder={t("inspectionWork.fields.namePlaceholder")}
            status={createError === null ? undefined : "error"}
            onChange={(event) => setCreateName(event.target.value)}
            onPressEnter={() => void handleCreateSubmit()}
          />
        </label>
        {createError !== null && (
          <p className="inspection-canvas-field-create__error" role="alert">
            {createError}
          </p>
        )}
      </Modal>
    </div>
  );
}
