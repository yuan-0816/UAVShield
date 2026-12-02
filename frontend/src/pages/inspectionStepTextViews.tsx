/** React views for the step text atoms: the inline field value and figure number.

  The views are React components rendered through Tiptap's node view portals,
  so they read the work context from a React context instead of holding a copy.
  The atom itself stores only the stable id.
*/

import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { CheckOutlined } from "@ant-design/icons";
import type { Editor } from "@tiptap/core";
import { Button, Input, Popover } from "antd";
import type { InputRef } from "antd";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { FieldOption, FieldValueScope } from "./inspectionFieldTokens";
import { figureRunPosition, type FigureRunPosition } from "./inspectionFigureRuns";
import type { FigureContext } from "./inspectionFigureNumbers";
import { STEP_TEXT_FIGURE_NODE } from "./inspectionStepText";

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

type FigureDisplayPosition = FigureRunPosition & {
  /** The previous figure atom resolves to a number, so this one is not the lead. */
  previousNumbered: boolean;
  /** The next figure atom resolves to a number, so this one carries the "、". */
  nextNumbered: boolean;
};

function numberedFigure(
  node: ProseMirrorNode | null | undefined,
  numbers: Record<string, string> | undefined,
): boolean {
  return (
    node !== null &&
    node !== undefined &&
    node.type.name === STEP_TEXT_FIGURE_NODE &&
    numbers !== undefined &&
    numbers[String(node.attrs["groupId"] ?? "")] !== undefined
  );
}

/** Run position plus whether the siblings on each side show a real number. */
function figureDisplayPosition(
  editor: Editor,
  position: number,
  nodeSize: number,
  numbers: Record<string, string> | undefined,
): FigureDisplayPosition {
  const resolved = editor.state.doc.resolve(position);
  const after = editor.state.doc.resolve(position + nodeSize);
  const previous = resolved.nodeBefore;
  const next = after.nodeAfter;
  return {
    ...figureRunPosition(previous?.type.name ?? null, next?.type.name ?? null),
    previousNumbered: numberedFigure(previous, numbers),
    nextNumbered: numberedFigure(next, numbers),
  };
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

export function FigureRefView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const { t } = useTranslation();
  const context = useAtomContext();
  const figures = context.figures;
  const groupId = String(node.attrs["groupId"] ?? "");
  const number = figures?.numbers[groupId];
  const missing = figures === null || figures.unresolved.has(groupId);
  const unresolved = missing || number === undefined;
  const label =
    number !== undefined
      ? number
      : missing
        ? t("inspectionWork.figures.unresolved")
        : t("inspectionWork.figures.unnumbered");
  const referenceLabel =
    number !== undefined
      ? t("inspectionWork.figures.referenceNumber", { number })
      : t("inspectionWork.figures.referenceLabel", { label });
  const ariaLabel =
    number !== undefined
      ? t("inspectionWork.figures.referenceLabel", { label: referenceLabel })
      : referenceLabel;
  const [runPosition, setRunPosition] = useState<FigureDisplayPosition>(() => {
    const position = getPos();
    if (typeof position !== "number") {
      return {
        first: true,
        trailingSeparator: false,
        previousNumbered: false,
        nextNumbered: false,
      };
    }
    return figureDisplayPosition(editor, position, node.nodeSize, figures?.numbers);
  });

  // Sibling atoms can be inserted or deleted without this node changing at
  // all, so follow editor transactions instead of relying on own attributes.
  useEffect(() => {
    const sync = (): void => {
      const position = getPos();
      if (typeof position !== "number") {
        return;
      }
      setRunPosition(figureDisplayPosition(editor, position, node.nodeSize, figures?.numbers));
    };
    sync();
    editor.on("transaction", sync);
    return () => {
      editor.off("transaction", sync);
    };
  }, [editor, getPos, node.nodeSize, figures]);

  // The first numbered figure of a run carries "如圖"; an unnumbered previous
  // atom does not take the lead, so this one starts the readable phrase.
  const firstOfRun = number !== undefined && !runPosition.previousNumbered;
  const showSeparator = number !== undefined && runPosition.nextNumbered;

  function remove(): void {
    const position = getPos();
    if (typeof position !== "number") {
      return;
    }
    editor
      .chain()
      .focus()
      .deleteRange({ from: position, to: position + node.nodeSize })
      .run();
    context.onDiscreteChange();
  }

  function changeGroup(nextGroupId: string): void {
    updateAttributes({ groupId: nextGroupId });
    context.onDiscreteChange();
  }

  const options = figures?.options ?? [];

  return (
    <NodeViewWrapper
      as="span"
      className="inspection-step-text__atom inspection-step-text__figure-atom"
      contentEditable={false}
      style={{ whiteSpace: "nowrap" }}
    >
      {firstOfRun && (
        <span className="inspection-figure-token__prefix">
          {t("inspectionWork.figures.prefix")}
        </span>
      )}
      <Popover
        trigger="click"
        placement="bottomLeft"
        destroyOnHidden
        content={
          <div className="inspection-step-text__popover">
            <span className="inspection-step-text__popover-name">
              {t("inspectionWork.figures.referenceTitle")}
            </span>
            <div className="inspection-step-text__figure-options">
              {options.map((option) => {
                const optionNumber = figures?.numbers[option.group_id];
                const optionLabel =
                  optionNumber !== undefined
                    ? t("inspectionWork.figures.referenceNumber", { number: optionNumber })
                    : option.label;
                const active = option.group_id === groupId;
                return (
                  <button
                    key={option.group_id}
                    type="button"
                    className={`inspection-step-text__figure-option${
                      active ? " inspection-step-text__figure-option--active" : ""
                    }`}
                    aria-current={active ? "true" : undefined}
                    disabled={context.locked}
                    onClick={() => changeGroup(option.group_id)}
                  >
                    <span>{optionLabel}</span>
                    {active && <CheckOutlined aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <Button
              size="small"
              danger
              block
              autoInsertSpace={false}
              disabled={context.locked}
              onClick={remove}
            >
              {t("inspectionWork.figures.removeReference")}
            </Button>
          </div>
        }
      >
        <button
          type="button"
          className={`inspection-figure-token${
            firstOfRun ? " inspection-figure-token--first" : ""
          }${runPosition.trailingSeparator ? " inspection-figure-token--trailing" : ""}${
            unresolved ? " inspection-figure-token--unresolved" : ""
          }`}
          aria-label={ariaLabel}
          title={ariaLabel}
        >
          <span className="inspection-figure-token__label">{label}</span>
        </button>
      </Popover>
      {showSeparator && (
        <span className="inspection-figure-token__separator" aria-hidden="true">
          {t("inspectionWork.figures.separator")}
        </span>
      )}
    </NodeViewWrapper>
  );
}
