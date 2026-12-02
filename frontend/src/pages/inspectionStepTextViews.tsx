/** React views for the step text atoms: the inline field value and figure number.

  The views are React components rendered through Tiptap's node view portals,
  so they read the work context from a React context instead of holding a copy.
  The atom itself stores only the stable id.
*/

import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Button, Input, Popover } from "antd";
import type { InputRef } from "antd";
import { createContext, useContext, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { FieldOption, FieldValueScope } from "./inspectionFieldTokens";
import type { FigureContext } from "./inspectionFigureNumbers";

/** Definitions, values and scopes visible from one node's text editor. */
export type StepTextFieldContext = {
  definitions: Record<string, string>;
  values: Record<string, string>;
  scopes: Record<string, FieldValueScope>;
  options: FieldOption[];
  allowCreateScenario: boolean;
  scenarioId: string | null;
};

/** Everything a node view needs from the work that owns the sentence. */
export type StepTextAtomContext = {
  fields: StepTextFieldContext;
  figures: FigureContext | null;
  /** A completed work locks values; save phases keep the editor typeable. */
  locked: boolean;
  onFieldValueInput: (scope: FieldValueScope, fieldId: string, value: string) => void;
  onFieldValueCommit: () => void;
  /** Emit the sentence and save it after one discrete atom command. */
  onDiscreteChange: () => void;
};

const StepTextAtomContextValue = createContext<StepTextAtomContext | null>(null);

export function StepTextAtomProvider({
  value,
  children,
}: {
  value: StepTextAtomContext;
  children: React.ReactNode;
}) {
  return (
    <StepTextAtomContextValue.Provider value={value}>{children}</StepTextAtomContextValue.Provider>
  );
}

function useAtomContext(): StepTextAtomContext {
  const context = useContext(StepTextAtomContextValue);
  if (context === null) {
    throw new Error("step text atom rendered outside its editor");
  }
  return context;
}

export function FieldRefView({ node, editor, getPos }: NodeViewProps) {
  const { t } = useTranslation();
  const context = useAtomContext();
  const fieldId = String(node.attrs["fieldId"] ?? "");
  const name = context.fields.definitions[fieldId] ?? fieldId;
  const value = context.fields.values[fieldId] ?? "";
  const scope = context.fields.scopes[fieldId];
  const empty = value.trim() === "";
  const [open, setOpen] = useState(false);
  const inputRef = useRef<InputRef>(null);
  const composingRef = useRef(false);
  const blurPendingRef = useRef(false);

  function commitValue(): void {
    if (composingRef.current) {
      blurPendingRef.current = true;
      return;
    }
    context.onFieldValueCommit();
  }

  function remove(): void {
    const position = getPos();
    if (typeof position !== "number") {
      return;
    }
    setOpen(false);
    editor
      .chain()
      .focus()
      .deleteRange({ from: position, to: position + node.nodeSize })
      .run();
    context.onDiscreteChange();
  }

  const label = empty
    ? t("inspectionWork.fields.emptyReferenceLabel", { name })
    : t("inspectionWork.fields.referenceLabel", { name, value });

  return (
    <NodeViewWrapper as="span" className="inspection-step-text__atom" contentEditable={false}>
      <Popover
        open={open}
        trigger="click"
        placement="bottomLeft"
        destroyOnHidden
        onOpenChange={(next) => {
          setOpen(next);
        }}
        content={
          <div className="inspection-step-text__popover">
            <span className="inspection-step-text__popover-name">{name}</span>
            <Input
              ref={inputRef}
              size="small"
              autoFocus
              value={value}
              disabled={context.locked || scope === undefined}
              aria-label={t("inspectionWork.fields.valueLabel", { name })}
              placeholder={t("inspectionWork.fields.valuePlaceholder")}
              onChange={(event) => {
                if (scope !== undefined) {
                  context.onFieldValueInput(scope, fieldId, event.target.value);
                }
              }}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={() => {
                composingRef.current = false;
                if (blurPendingRef.current) {
                  blurPendingRef.current = false;
                  context.onFieldValueCommit();
                }
              }}
              onBlur={commitValue}
              onPressEnter={() => inputRef.current?.blur()}
            />
            <p className="inspection-step-text__popover-hint">
              {t("inspectionWork.fields.popoverHint")}
            </p>
            <Button
              size="small"
              danger
              block
              autoInsertSpace={false}
              disabled={context.locked}
              aria-label={t("inspectionWork.fields.removeReference", { name })}
              onClick={remove}
            >
              {t("inspectionWork.fields.remove")}
            </Button>
          </div>
        }
      >
        <button
          type="button"
          className={`inspection-step-text__field${
            empty ? " inspection-step-text__field--empty" : ""
          }`}
          aria-label={label}
          title={label}
          disabled={context.locked}
        >
          {empty ? name : value}
        </button>
      </Popover>
    </NodeViewWrapper>
  );
}

export function FigureRefView({ node }: NodeViewProps) {
  const { t } = useTranslation();
  const context = useAtomContext();
  const groupId = String(node.attrs["groupId"] ?? "");
  const number = context.figures?.numbers[groupId];
  const unresolved = context.figures === null || context.figures.unresolved.has(groupId);
  const label = unresolved
    ? t("inspectionWork.figures.unresolved")
    : number !== undefined
      ? t("inspectionWork.figures.number", { number })
      : t("inspectionWork.figures.unnumbered");
  return (
    <NodeViewWrapper as="span" className="inspection-step-text__atom" contentEditable={false}>
      <span
        className={`inspection-figure-token${
          unresolved ? " inspection-figure-token--unresolved" : ""
        }`}
        aria-label={t("inspectionWork.figures.referenceLabel", { label })}
        title={label}
      >
        <span className="inspection-figure-token__label">{label}</span>
      </span>
    </NodeViewWrapper>
  );
}
