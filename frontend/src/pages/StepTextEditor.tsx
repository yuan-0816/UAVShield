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
import type { MenuProps } from "antd";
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
import { StepTextFieldRef, StepTextFigureRef } from "./inspectionStepTextNodes";
import { StepTextAtomProvider } from "./inspectionStepTextViews";
import type { StepTextFieldContext } from "./inspectionStepTextViews";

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
  const textRef = useRef(text);
  const callbacksRef = useRef({ onEdit, onCommit });
  const composingRef = useRef(false);
  const blurPendingRef = useRef(false);
  const [createScope, setCreateScope] = useState<FieldValueScope | null>(null);
  const [createName, setCreateName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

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
    if (html.includes("data-pm-slice")) {
      return false;
    }
    const plain = event.clipboardData?.getData("text/plain") ?? "";
    const instance = editorRef.current;
    if (plain === "" || instance === null) {
      return false;
    }
    event.preventDefault();
    const blocks = stepTextToDoc(plain).content ?? [];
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
      handleKeyDown: handleAtomKeyDown,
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
    instance
      .chain()
      .focus()
      .insertContent({ type: STEP_TEXT_FIGURE_NODE, attrs: { groupId } })
      .run();
    emitAndSave();
  }

  function handleMenuKey(key: string): void {
    if (key.startsWith("field:")) {
      insertField(key.slice("field:".length));
      return;
    }
    if (key.startsWith("figure:")) {
      insertFigure(key.slice("figure:".length));
      return;
    }
    setCreateName("");
    setCreateError(null);
    if (key === "create-scenario" && fieldContext.scenarioId !== null) {
      setCreateScope({ kind: "scenario", scenarioId: fieldContext.scenarioId });
      return;
    }
    setCreateScope({ kind: "common" });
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

  const figureMenuItems = (figureContext?.options ?? []).map((option) => ({
    key: `figure:${option.group_id}`,
    label: option.label,
  }));
  const menuItems: NonNullable<MenuProps["items"]> = [
    ...fieldContext.options.map((option) => ({
      key: `field:${option.field_id}`,
      label: option.name,
    })),
    ...(figureMenuItems.length > 0
      ? [
          { type: "divider" as const },
          {
            type: "group" as const,
            label: t("inspectionWork.figures.insertReference"),
            children: figureMenuItems,
          },
        ]
      : []),
    { type: "divider" },
    { key: "create-common", label: t("inspectionWork.fields.createCommon") },
    ...(fieldContext.allowCreateScenario
      ? [{ key: "create-scenario", label: t("inspectionWork.fields.createScenario") }]
      : []),
  ];

  return (
    <div className="inspection-canvas-node__content">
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
      <Dropdown
        trigger={["click"]}
        disabled={blocked}
        menu={{ items: menuItems, onClick: ({ key }) => handleMenuKey(key) }}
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
