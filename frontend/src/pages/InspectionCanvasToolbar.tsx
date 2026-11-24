import { useReactFlow, useStore } from "@xyflow/react";
import { Button, Dropdown, Radio, Select, type MenuProps } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { AutoLayoutScope } from "./inspectionCanvasAutoLayout";

/** 「更多」選單的一列：分隔線沒有動作，動作列沒有分隔線。 */
type MoreEntry =
  | { kind: "divider" }
  | { kind: "action"; key: string; label: string; disabled?: boolean; run: () => void };

/** Explicit canvas tools: select edits the graph, pan only moves the view. */
export type CanvasTool = "select" | "pan";

export type ToolbarScenarioOption = { value: string; label: string };

export type InspectionCanvasToolbarProps = {
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  commandsBlocked: boolean;
  currentScenarioId: string | null;
  scenarioOptions: ToolbarScenarioOption[];
  onLocateScenario: (scenarioId: string) => void;
  onAutoLayout: (scope: AutoLayoutScope) => void;
  onAddScenario: () => void;
  onOpenRemoved: () => void;
  flowProblemsCount: number;
  flowProblemsExpanded: boolean;
  onToggleFlowProblems: () => void;
  onCompleteInspection: () => void;
  /** A failed save, an invalid draft or a busy request blocks the command. */
  completionBlocked: boolean;
  /** A completed work offers reopening instead of completing again. */
  locked: boolean;
  onReopenInspection: () => void;
};

/** Fixed seven-group toolbar below the canvas (ticket 09).

  Groups render in the spec order and stay on one line: the row keeps its
  natural width and the outer strip scrolls horizontally when space runs out.
  The completion button is always the rightmost primary text button. Zoom reads
  the viewport store directly so panning never re-renders the canvas itself.
*/
export function InspectionCanvasToolbar(props: InspectionCanvasToolbarProps) {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  const [missingScenario, setMissingScenario] = useState(false);
  const blocked = props.commandsBlocked;
  const percent = Math.round(zoom * 100);

  function changeZoom(delta: number): void {
    const next = Math.min(2, Math.max(0.2, Math.round((zoom + delta) * 10) / 10));
    void flow.zoomTo(next);
  }

  function resetZoom(): void {
    void flow.zoomTo(1);
  }

  function handleLayoutCurrent(): void {
    if (props.currentScenarioId === null) {
      setMissingScenario(true);
      return;
    }
    setMissingScenario(false);
    props.onAutoLayout({ kind: "scenario", scenarioId: props.currentScenarioId });
  }

  /** 「更多」選單的唯一清單：外觀與動作寫在一起，選單項目與處理器不會各自
    漂移（票 35；窄畫布時把低頻操作收進來，可見列保留情境定位、新增情境、
    顯示全部與完成檢測）。 */
  const moreEntries: MoreEntry[] = [
    {
      kind: "action",
      key: "select",
      label: t("inspectionWork.canvas.toolSelect"),
      run: () => props.onToolChange("select"),
    },
    {
      kind: "action",
      key: "pan",
      label: t("inspectionWork.canvas.toolPan"),
      run: () => props.onToolChange("pan"),
    },
    { kind: "divider" },
    {
      kind: "action",
      key: "undo",
      label: t("inspectionWork.canvas.undo"),
      disabled: blocked || !props.canUndo,
      run: props.onUndo,
    },
    {
      kind: "action",
      key: "redo",
      label: t("inspectionWork.canvas.redo"),
      disabled: blocked || !props.canRedo,
      run: props.onRedo,
    },
    { kind: "divider" },
    {
      kind: "action",
      key: "zoom-out",
      label: t("inspectionWork.canvas.zoomOut"),
      run: () => changeZoom(-0.1),
    },
    {
      kind: "action",
      key: "zoom-reset",
      label: t("inspectionWork.canvas.zoomReset"),
      run: resetZoom,
    },
    {
      kind: "action",
      key: "zoom-in",
      label: t("inspectionWork.canvas.zoomIn"),
      run: () => changeZoom(0.1),
    },
    { kind: "divider" },
    {
      kind: "action",
      key: "layout-current",
      label: t("inspectionWork.canvas.layoutCurrent"),
      disabled: blocked || props.scenarioOptions.length === 0,
      run: handleLayoutCurrent,
    },
    {
      kind: "action",
      key: "layout-all",
      label: t("inspectionWork.canvas.layoutAll"),
      disabled: blocked || props.scenarioOptions.length === 0,
      run: () => props.onAutoLayout({ kind: "all" }),
    },
    {
      kind: "action",
      key: "removed",
      label: t("inspectionWork.canvas.removedScenarios"),
      run: props.onOpenRemoved,
    },
    {
      kind: "action",
      key: "issues",
      label: t("inspectionWork.flow.countButton", { count: props.flowProblemsCount }),
      run: props.onToggleFlowProblems,
    },
  ];

  const moreItems: MenuProps["items"] = moreEntries.map((entry) =>
    entry.kind === "divider"
      ? { type: "divider" }
      : { key: entry.key, label: entry.label, disabled: entry.disabled },
  );

  function handleMore(key: string): void {
    const entry = moreEntries.find(
      (candidate) => candidate.kind === "action" && candidate.key === key,
    );
    if (entry?.kind === "action") entry.run();
  }

  return (
    <div
      className="inspection-canvas-toolbar"
      role="toolbar"
      aria-label={t("inspectionWork.canvas.toolbarLabel")}
    >
      <div className="inspection-canvas-toolbar__row">
        <div
          className="inspection-canvas-toolbar__group toolbar-secondary"
          role="group"
          aria-label={t("inspectionWork.canvas.toolGroup")}
        >
          <Radio.Group
            name="inspection-canvas-tool"
            value={props.tool}
            onChange={(event) => props.onToolChange(event.target.value as CanvasTool)}
            options={[
              { value: "select", label: t("inspectionWork.canvas.toolSelect") },
              { value: "pan", label: t("inspectionWork.canvas.toolPan") },
            ]}
          />
        </div>
        <div
          className="inspection-canvas-toolbar__group toolbar-secondary"
          role="group"
          aria-label={t("inspectionWork.canvas.historyGroup")}
        >
          <Button
            autoInsertSpace={false}
            disabled={blocked || !props.canUndo}
            onClick={props.onUndo}
          >
            {t("inspectionWork.canvas.undo")}
          </Button>
          <Button
            autoInsertSpace={false}
            disabled={blocked || !props.canRedo}
            onClick={props.onRedo}
          >
            {t("inspectionWork.canvas.redo")}
          </Button>
        </div>
        <div
          className="inspection-canvas-toolbar__group"
          role="group"
          aria-label={t("inspectionWork.canvas.zoomGroup")}
        >
          <Button
            className="toolbar-zoom-secondary"
            autoInsertSpace={false}
            onClick={() => changeZoom(-0.1)}
          >
            {t("inspectionWork.canvas.zoomOut")}
          </Button>
          <Button
            className="inspection-canvas-toolbar__zoom toolbar-zoom-secondary"
            title={t("inspectionWork.canvas.zoomReset")}
            onClick={resetZoom}
          >
            {percent}%
          </Button>
          <Button
            className="toolbar-zoom-secondary"
            autoInsertSpace={false}
            onClick={() => changeZoom(0.1)}
          >
            {t("inspectionWork.canvas.zoomIn")}
          </Button>
          <Button onClick={() => void flow.fitView({ padding: 0.2, duration: 200 })}>
            {t("inspectionWork.canvas.zoomFit")}
          </Button>
        </div>
        <div
          className="inspection-canvas-toolbar__group toolbar-secondary"
          role="group"
          aria-label={t("inspectionWork.canvas.layoutGroup")}
        >
          <Button
            autoInsertSpace={false}
            disabled={blocked || props.scenarioOptions.length === 0}
            onClick={handleLayoutCurrent}
          >
            {t("inspectionWork.canvas.layoutCurrent")}
          </Button>
          <Button
            disabled={blocked || props.scenarioOptions.length === 0}
            onClick={() => props.onAutoLayout({ kind: "all" })}
          >
            {t("inspectionWork.canvas.layoutAll")}
          </Button>
        </div>
        <div
          className="inspection-canvas-toolbar__group scenario-tool-group"
          role="group"
          aria-label={t("inspectionWork.canvas.scenarioGroup")}
        >
          <Select
            aria-label={t("inspectionWork.canvas.scenarioLocateLabel")}
            value={props.currentScenarioId}
            placeholder={t("inspectionWork.canvas.scenarioLocatePlaceholder")}
            options={props.scenarioOptions}
            // Scenario lists are short: a non-virtual list keeps every option
            // a real listbox option for assistive tech and tests.
            virtual={false}
            className="scenario-locator"
            onChange={(value: string) => {
              setMissingScenario(false);
              props.onLocateScenario(value);
            }}
          />
          <Button disabled={blocked} onClick={props.onAddScenario}>
            {t("inspectionWork.canvas.addScenario")}
          </Button>
          <Button className="toolbar-context-secondary" onClick={props.onOpenRemoved}>
            {t("inspectionWork.canvas.removedScenarios")}
          </Button>
        </div>
        <div
          className="inspection-canvas-toolbar__group flow-issue-tool-group toolbar-secondary"
          role="group"
          aria-label={t("inspectionWork.flow.listTitle")}
        >
          <Button
            aria-expanded={props.flowProblemsExpanded}
            danger={props.flowProblemsCount > 0}
            onClick={props.onToggleFlowProblems}
          >
            {t("inspectionWork.flow.countButton", { count: props.flowProblemsCount })}
          </Button>
        </div>
        <Dropdown
          trigger={["click"]}
          menu={{ items: moreItems, onClick: ({ key }) => handleMore(key) }}
        >
          <Button
            className="canvas-toolbar-more"
            aria-label={t("inspectionWork.canvas.moreMenuLabel")}
          >
            {t("inspectionWork.canvas.moreActions")}
          </Button>
        </Dropdown>
        <div
          className="inspection-canvas-toolbar__group inspection-canvas-toolbar__complete"
          role="group"
          aria-label={
            props.locked
              ? t("inspectionWork.complete.reopenAreaLabel")
              : t("inspectionWork.complete.areaLabel")
          }
        >
          {props.locked ? (
            <Button disabled={props.completionBlocked} onClick={props.onReopenInspection}>
              {t("inspectionWork.complete.reopen")}
            </Button>
          ) : (
            <Button
              type="primary"
              disabled={props.completionBlocked}
              onClick={props.onCompleteInspection}
            >
              {t("inspectionWork.complete.button")}
            </Button>
          )}
        </div>
      </div>
      {missingScenario && (
        <p className="inspection-canvas-toolbar__hint" role="status">
          {t("inspectionWork.canvas.selectScenarioForLayout")}
        </p>
      )}
    </div>
  );
}
