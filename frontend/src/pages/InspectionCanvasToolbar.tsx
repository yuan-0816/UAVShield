import {
  ApartmentOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  ExpandOutlined,
  NodeIndexOutlined,
  PartitionOutlined,
  PlusOutlined,
  RedoOutlined,
  UndoOutlined,
  WarningOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@ant-design/icons";
import { useReactFlow, useStore } from "@xyflow/react";
import { Badge, Button, Popover, Select, Tooltip } from "antd";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { BlockingUpload, InspectionFieldsResponse } from "../api/inspectionWork";
import { InspectionUploadWarningContent } from "./InspectionUploadWarningContent";
import { InspectionWorkProblemsContent } from "./InspectionWorkProblemsContent";
import type { AutoLayoutScope } from "./inspectionCanvasAutoLayout";
import type { WorkStructure } from "./inspectionCanvasLayout";
import type { InspectionWorkProblem } from "./inspectionWorkProblems";

export type ToolbarScenarioOption = { value: string; label: string };

/** Unfinished uploads of the current work plus the commands that clear them. */
export type ToolbarUploadWarning = {
  jobs: BlockingUpload[];
  paused: boolean;
  /** Increment to open the warning after a refused completion attempt. */
  openRequest: number;
  onOpenCenter: () => void;
  onTogglePause: () => void;
  onCancelAll: () => void;
  /** Closing the warning abandons the completion attempt and resumes input. */
  onDismiss: () => void;
};

export type InspectionCanvasToolbarProps = {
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
  /** Every live flow problem plus the last completion gaps (ticket 02). */
  workProblems: InspectionWorkProblem[];
  /** Structure supplies the readable scenario context of each problem. */
  structure: WorkStructure;
  /** Field definitions decide whether a field problem still has a target. */
  fields?: InspectionFieldsResponse;
  workProblemsExpanded: boolean;
  onToggleWorkProblems: () => void;
  /** Locate one problem; false means nothing could be found and opened. */
  onLocateWorkProblem: (problem: InspectionWorkProblem) => boolean;
  onCompleteInspection: () => void;
  /** A failed save, an invalid draft or a busy request blocks the command. */
  completionBlocked: boolean;
  /** A completed work offers reopening instead of completing again. */
  locked: boolean;
  onReopenInspection: () => void;
  /** Unfinished uploads of this work; completion itself stays clickable. */
  uploadWarning?: ToolbarUploadWarning;
};

/** Compact toolbar with every canvas command directly visible (ticket 05).

  Every frequent command is an icon button with a translated accessible name
  and a tooltip on hover and keyboard focus. Only the scenario locator, the
  zoom percentage and the completion action keep text or numbers. Groups stay
  intact and wrap into at most two rows when the canvas is narrow; nothing is
  hidden behind a "more" menu and the strip never scrolls horizontally.
*/
export function InspectionCanvasToolbar(props: InspectionCanvasToolbarProps) {
  const { t } = useTranslation();
  const flow = useReactFlow();
  const zoom = useStore((state) => state.transform[2]);
  const [missingScenario, setMissingScenario] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [uploadWarningOpen, setUploadWarningOpen] = useState(false);
  const [flowListMaxHeight, setFlowListMaxHeight] = useState<number | undefined>(undefined);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const blocked = props.commandsBlocked;
  const percent = Math.round(zoom * 100);
  const workProblemCount = props.workProblems.length;
  const workProblemsLabel = t("inspectionWork.workProblems.countButton", {
    count: workProblemCount,
  });
  const uploadWarning = props.uploadWarning;
  const uploadWarningVisible =
    uploadWarning !== undefined && (uploadWarning.jobs.length > 0 || uploadWarning.paused);
  const uploadWarningLabel =
    uploadWarning === undefined
      ? ""
      : uploadWarning.jobs.length > 0
        ? t("inspectionWork.uploadWarning.button", { count: uploadWarning.jobs.length })
        : t("inspectionWork.uploadWarning.pausedButton");

  // Long problem lists scroll inside the popover. Measure the canvas instead
  // of the viewport so the clamped list stays below the header and clear of
  // the toolbar it opens from.
  useEffect(() => {
    if (!props.workProblemsExpanded) {
      return;
    }
    const canvas = toolbarRef.current?.closest(".inspection-work-canvas");
    const height = canvas instanceof HTMLElement ? canvas.clientHeight : 0;
    setFlowListMaxHeight(height > 0 ? Math.round(height * 0.6) : undefined);
  }, [props.workProblemsExpanded]);

  const uploadWarningOpenRequest = props.uploadWarning?.openRequest ?? 0;
  useEffect(() => {
    if (uploadWarningOpenRequest > 0) {
      // A refused completion must surface the warning without a second click.
      // The counter only changes after that user action, so it cannot loop.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUploadWarningOpen(true);
    }
  }, [uploadWarningOpenRequest]);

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

  return (
    <div
      ref={toolbarRef}
      className="inspection-canvas-toolbar"
      role="toolbar"
      aria-label={t("inspectionWork.canvas.toolbarLabel")}
    >
      <div className="inspection-canvas-toolbar__row">
        <div
          className="inspection-canvas-toolbar__group"
          role="group"
          aria-label={t("inspectionWork.canvas.historyGroup")}
        >
          <ToolButton
            label={t("inspectionWork.canvas.undo")}
            icon={<UndoOutlined />}
            disabled={blocked || !props.canUndo}
            onClick={props.onUndo}
          />
          <ToolButton
            label={t("inspectionWork.canvas.redo")}
            icon={<RedoOutlined />}
            disabled={blocked || !props.canRedo}
            onClick={props.onRedo}
          />
        </div>
        <div
          className="inspection-canvas-toolbar__group"
          role="group"
          aria-label={t("inspectionWork.canvas.zoomGroup")}
        >
          <ToolButton
            label={t("inspectionWork.canvas.zoomOut")}
            icon={<ZoomOutOutlined />}
            onClick={() => changeZoom(-0.1)}
          />
          <Tooltip title={t("inspectionWork.canvas.zoomReset")} trigger={["hover", "focus"]}>
            <Button
              className="inspection-canvas-toolbar__zoom"
              aria-label={t("inspectionWork.canvas.zoomPercent", { percent })}
              onClick={resetZoom}
            >
              {percent}%
            </Button>
          </Tooltip>
          <ToolButton
            label={t("inspectionWork.canvas.zoomIn")}
            icon={<ZoomInOutlined />}
            onClick={() => changeZoom(0.1)}
          />
          <ToolButton
            label={t("inspectionWork.canvas.zoomFit")}
            icon={<ExpandOutlined />}
            onClick={() => void flow.fitView({ padding: 0.2, duration: 200 })}
          />
        </div>
        <div
          className="inspection-canvas-toolbar__group"
          role="group"
          aria-label={t("inspectionWork.canvas.layoutGroup")}
        >
          <ToolButton
            label={t("inspectionWork.canvas.layoutCurrent")}
            icon={<ApartmentOutlined />}
            disabled={blocked || props.scenarioOptions.length === 0}
            onClick={handleLayoutCurrent}
          />
          <ToolButton
            label={t("inspectionWork.canvas.layoutAll")}
            icon={<PartitionOutlined />}
            disabled={blocked || props.scenarioOptions.length === 0}
            onClick={() => props.onAutoLayout({ kind: "all" })}
          />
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
            popupMatchSelectWidth={false}
            className="scenario-locator"
            onChange={(value: string) => {
              setMissingScenario(false);
              props.onLocateScenario(value);
            }}
          />
          <ToolButton
            label={t("inspectionWork.canvas.addScenario")}
            icon={<PlusOutlined />}
            disabled={blocked}
            onClick={props.onAddScenario}
          />
          <ToolButton
            label={t("inspectionWork.canvas.removedScenarios")}
            icon={<DeleteOutlined />}
            onClick={props.onOpenRemoved}
          />
        </div>
        <div
          className="inspection-canvas-toolbar__group flow-issue-tool-group"
          role="group"
          aria-label={t("inspectionWork.workProblems.groupLabel")}
        >
          <Popover
            open={legendOpen}
            onOpenChange={setLegendOpen}
            trigger="click"
            placement="topRight"
            destroyOnHidden
            arrow={false}
            getPopupContainer={() => toolbarRef.current ?? document.body}
            title={t("inspectionWork.canvas.pathLegendTitle")}
            content={
              <div
                className="inspection-canvas-toolbar__legend-content"
                role="dialog"
                aria-label={t("inspectionWork.canvas.pathLegendTitle")}
              >
                <ul>
                  <li>
                    <span
                      className="inspection-canvas-toolbar__legend-line inspection-canvas-toolbar__legend-line--active"
                      aria-hidden="true"
                    />
                    {t("inspectionWork.canvas.pathLegendActive")}
                  </li>
                  <li>
                    <span
                      className="inspection-canvas-toolbar__legend-line inspection-canvas-toolbar__legend-line--pending"
                      aria-hidden="true"
                    />
                    {t("inspectionWork.canvas.pathLegendPending")}
                  </li>
                  <li>
                    <span
                      className="inspection-canvas-toolbar__legend-line inspection-canvas-toolbar__legend-line--inactive"
                      aria-hidden="true"
                    />
                    {t("inspectionWork.canvas.pathLegendInactive")}
                  </li>
                  <li>
                    <span
                      className="inspection-canvas-toolbar__legend-line inspection-canvas-toolbar__legend-line--error"
                      aria-hidden="true"
                    />
                    {t("inspectionWork.canvas.pathLegendError")}
                  </li>
                </ul>
              </div>
            }
          >
            {/* 圖例按鈕只作為 popover 的定位錨點；點擊由 popover trigger
                處理，按鈕本身仍是可聚焦、可讀的圖示控制（票 22）。 */}
            <span
              className="inspection-canvas-toolbar__popover-anchor"
              onKeyDown={(event: KeyboardEvent<HTMLSpanElement>) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setLegendOpen(false);
                }
              }}
            >
              <Tooltip
                title={t("inspectionWork.canvas.legend")}
                trigger={["hover", "focus"]}
                open={legendOpen ? false : undefined}
              >
                <Button
                  className="inspection-canvas-toolbar__icon"
                  aria-label={t("inspectionWork.canvas.legend")}
                  aria-expanded={legendOpen}
                  aria-haspopup="dialog"
                  title={t("inspectionWork.canvas.legend")}
                  icon={<NodeIndexOutlined />}
                />
              </Tooltip>
            </span>
          </Popover>
          <Popover
            open={props.workProblemsExpanded}
            onOpenChange={(open) => {
              if (open !== props.workProblemsExpanded) {
                props.onToggleWorkProblems();
              }
            }}
            trigger="click"
            placement="topRight"
            destroyOnHidden
            arrow={false}
            getPopupContainer={() => toolbarRef.current ?? document.body}
            title={t("inspectionWork.workProblems.listTitle")}
            content={
              <InspectionWorkProblemsContent
                structure={props.structure}
                fields={props.fields}
                problems={props.workProblems}
                listMaxHeight={flowListMaxHeight}
                onLocate={(problem) => {
                  if (props.onLocateWorkProblem(problem)) {
                    props.onToggleWorkProblems();
                  }
                }}
              />
            }
          >
            {/* 作業問題按鈕和圖例一樣只作為 popover 的定位錨點；點擊與鍵盤
                開啟由 popover trigger 處理，按鈕仍保留無障礙名稱與展開狀態。 */}
            <span
              className="inspection-canvas-toolbar__popover-anchor"
              onKeyDown={(event: KeyboardEvent<HTMLSpanElement>) => {
                if (event.key === "Escape" && props.workProblemsExpanded) {
                  event.stopPropagation();
                  props.onToggleWorkProblems();
                }
              }}
            >
              <Badge
                count={workProblemCount}
                size="small"
                showZero
                offset={[6, -6]}
                color={workProblemCount > 0 ? "#cf1322" : "#8c8c8c"}
              >
                <ToolButton
                  label={workProblemsLabel}
                  icon={<WarningOutlined />}
                  danger={workProblemCount > 0}
                  expanded={props.workProblemsExpanded}
                  hasPopup="dialog"
                  tooltipOpen={props.workProblemsExpanded ? false : undefined}
                />
              </Badge>
            </span>
          </Popover>
        </div>
        <div
          className="inspection-canvas-toolbar__group inspection-canvas-toolbar__complete"
          role="group"
          aria-label={
            props.locked
              ? t("inspectionWork.complete.reopenAreaLabel")
              : t("inspectionWork.complete.areaLabel")
          }
        >
          {uploadWarningVisible && uploadWarning !== undefined && (
            <Popover
              open={uploadWarningOpen}
              onOpenChange={(open) => {
                setUploadWarningOpen(open);
                if (!open) {
                  uploadWarning.onDismiss();
                }
              }}
              trigger="click"
              placement="topRight"
              destroyOnHidden
              arrow={false}
              getPopupContainer={() => toolbarRef.current ?? document.body}
              title={t("inspectionWork.uploadWarning.title")}
              content={
                <InspectionUploadWarningContent
                  jobs={uploadWarning.jobs}
                  paused={uploadWarning.paused}
                  onOpenCenter={() => {
                    setUploadWarningOpen(false);
                    uploadWarning.onOpenCenter();
                  }}
                  onTogglePause={uploadWarning.onTogglePause}
                  onCancelAll={() => {
                    setUploadWarningOpen(false);
                    uploadWarning.onCancelAll();
                  }}
                />
              }
            >
              <Button
                danger={uploadWarning.jobs.length > 0}
                icon={<CloudUploadOutlined />}
                aria-label={uploadWarningLabel}
                title={uploadWarningLabel}
              >
                {uploadWarningLabel}
              </Button>
            </Popover>
          )}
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

/** One icon-only command: tooltip on hover and keyboard focus plus the same
  text as its accessible name. */
function ToolButton({
  label,
  icon,
  disabled,
  danger,
  expanded,
  hasPopup,
  tooltipOpen,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  /** Popover anchor buttons expose their expanded state. */
  expanded?: boolean;
  hasPopup?: "dialog";
  /** A popover anchor hides its tooltip while the popover is open. */
  tooltipOpen?: boolean;
  onClick?: () => void;
}) {
  const button = (
    <Button
      className="inspection-canvas-toolbar__icon"
      aria-label={label}
      aria-expanded={expanded}
      aria-haspopup={hasPopup}
      title={label}
      danger={danger}
      disabled={disabled}
      icon={icon}
      onClick={onClick}
    />
  );
  return (
    <Tooltip title={label} trigger={["hover", "focus"]} open={tooltipOpen}>
      {button}
    </Tooltip>
  );
}
