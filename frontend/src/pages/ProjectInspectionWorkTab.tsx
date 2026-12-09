import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Checkbox,
  Dropdown,
  Input,
  Modal,
  Radio,
  Spin,
  Tag,
  type MenuProps,
} from "antd";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { ApiRequestError } from "../api/client";
import {
  addInspectionDecisionOption,
  answerInspectionDecision,
  completeInspectionWork,
  createInspectionCommonField,
  createInspectionCommonStep,
  createInspectionFigureGroup,
  createInspectionFigureUsage,
  createInspectionScenario,
  createInspectionScenarioField,
  createInspectionScenarioNode,
  createInspectionScenarioStep,
  deleteInspectionCommonField,
  deleteInspectionDecisionOption,
  deleteInspectionFigureGroup,
  deleteInspectionFigureUsage,
  deleteInspectionScenario,
  deleteInspectionScenarioConnection,
  deleteInspectionScenarioField,
  deleteInspectionScenarioNode,
  excludeInspectionScenario,
  fetchInspectionFields,
  fetchInspectionMaterials,
  fetchInspectionWork,
  fetchInspectionWorkspace,
  fetchScenarioDeleteImpact,
  inspectionMaterialContentUrl,
  orderInspectionScenarios,
  reopenInspectionWork,
  restoreInspectionScenario,
  saveInspectionScenarioConnection,
  saveInspectionWork,
  switchInspectionMode,
  updateInspectionCommonField,
  updateInspectionScenarioField,
  uploadInspectionMaterialFile,
  CompletionBlockedError,
  UploadsPendingError,
  type BlockingUpload,
  type CompletionProblem,
  type InspectionCanvasNode,
  type InspectionFieldsResponse,
  type InspectionFigureGroup,
  type InspectionFigureUsage,
  type InspectionMode,
  type InspectionPeriod,
  type InspectionResultType,
  type InspectionScenario,
  type InspectionTestItemNav,
  type InspectionWorkResponse,
  type InspectionWorkTarget,
  type InspectionWorkToolState,
  type InspectionWorkspaceResponse,
  type ScenarioDeleteImpact,
} from "../api/inspectionWork";
import {
  blockingUploadsForWork,
  cancelProjectUpload,
  fetchProjectUploadJobs,
  pauseUploadReceiving,
  projectUploadJobsQueryKey,
  resumeUploadReceiving,
} from "../api/uploadCenter";
import { PeriodFields } from "../components/PeriodFields";
import { translateApiError, translateApiIssues } from "../api/messages";
import { fetchProjectTools, type ProjectTool } from "../api/projectTools";
import { customPeriodIssue, formatPeriod, periodEquals, type PeriodIssue } from "../period";
import { useAutosave, type AutosaveRecovery } from "../autosave";
import { WIDE_LAYOUT_QUERY } from "../layoutBreakpoints";
import { saveStateTagColor, type SaveState } from "../saveState";
import { useUnsavedChanges } from "../useUnsavedChanges";
import { useMediaQuery } from "../useMediaQuery";
import { ProjectInspectionWorkCopy } from "./ProjectInspectionWorkCopy";
import { legalSources } from "./inspectionCopySources";
import { ProjectInspectionWorkFields } from "./ProjectInspectionWorkFields";
import { ProjectInspectionWorkMaterials } from "./ProjectInspectionWorkMaterials";
import { cancelUploadJobs } from "./materialUploads";
import { useMaterialUploadJobs, useMaterialUploads } from "./MaterialUploadsContext";
import {
  InspectionWorkCanvas,
  type CanvasDeleteSelection,
  type CanvasNodeMove,
  type WorkProblemLocateRequest,
} from "./InspectionWorkCanvas";
import {
  applyLayoutPositions,
  layoutWorkStructure,
  type AutoLayoutScope,
} from "./inspectionCanvasAutoLayout";
import { isScenarioEntryNode, removeCanvasSelection } from "./inspectionCanvasDelete";
import {
  canRedoCanvasHistory,
  canUndoCanvasHistory,
  emptyCanvasHistory,
  recordCanvasHistory,
  redoCanvasHistory,
  undoCanvasHistory,
  type CanvasHistory,
} from "./inspectionCanvasHistory";
import {
  computeWorkingResult,
  judgmentMissing,
  type JudgmentMissing,
  type WorkJudgment,
} from "./inspectionJudgment";
import {
  normalizeWorkStructure,
  type CanvasPoint,
  type CanvasScenario,
  type CanvasSize,
  type WorkStructure,
} from "./inspectionCanvasLayout";
import { collectFlowProblems } from "./inspectionFlowProblems";
import {
  composeInspectionWorkProblems,
  fieldNavigationScope,
  hasCanvasTarget,
  workProblemTarget,
  type FieldNavigationScope,
  type InspectionWorkProblem,
  type WorkProblemTarget,
} from "./inspectionWorkProblems";
import type { NormalizedConnection } from "./inspectionConnections";
import type { FieldValueScope } from "./inspectionFieldTokens";
import { draftInputProps, useNodeTextDraft } from "./inspectionTextDraft";
import { INSPECTOR_CANCELLED_REASON } from "./uploadCenter";
import { requestOpenUploadCenter } from "./uploadCenterBus";
import type { FigureActions, FigureTarget } from "./inspectionFigureNumbers";
import { InspectionImageEditor } from "./InspectionImageEditor";
import type { EditState } from "./imageEditState";
import { useWorkspacePanelsState } from "./workspacePanels";
import {
  MATERIAL_PANEL_WIDTH_MAX,
  MATERIAL_PANEL_WIDTH_MIN,
  useMaterialPanelWidth,
} from "./materialPanelWidth";

/** 規範資料的測項名稱自帶編號（例如「6.2.1 身分鑑別」），而測項列另有編號 span。
  顯示名稱去掉前導編號，同一個編號不會在列上出現兩次；章節標題不受影響。 */
function stripLeadingTestId(testItemId: string, name: string): string {
  if (name === testItemId) {
    return "";
  }
  return name.startsWith(`${testItemId} `) ? name.slice(testItemId.length + 1) : name;
}

type Selection = { testItemId: string; target: InspectionWorkTarget };

/** 右欄頁籤：素材、工具／判定／備註／期間，以及欄位管理。 */
type SideTab = "materials" | "other" | "fields";

type PeriodMode = "inherit" | "custom";

function byNameThenVersion(a: ProjectTool, b: ProjectTool): number {
  const left = a.name.toLowerCase();
  const right = b.name.toLowerCase();
  if (left !== right) {
    return left < right ? -1 : 1;
  }
  const leftVersion = a.version.toLowerCase();
  const rightVersion = b.version.toLowerCase();
  if (leftVersion === rightVersion) {
    return 0;
  }
  return leftVersion < rightVersion ? -1 : 1;
}

function defaultTarget(item: InspectionTestItemNav): InspectionWorkTarget {
  const active = item.works.filter((work) => work.is_active);
  const preferred = active.find((work) => work.target === "UAV") ?? active[0];
  return preferred ? preferred.target : "UAV";
}

const MODE_OPTIONS: { value: InspectionMode; label: string }[] = [
  { value: "separate", label: "inspectionWork.mode.separate" },
  { value: "joint", label: "inspectionWork.mode.joint" },
];

/** 右欄頁籤在視覺與鍵盤順序上都固定為素材、其他、欄位。 */
const SIDE_TABS: { id: SideTab; labelKey: string }[] = [
  { id: "materials", labelKey: "inspectionWork.sidePanelTabMaterials" },
  { id: "other", labelKey: "inspectionWork.sidePanelTabOther" },
  { id: "fields", labelKey: "inspectionWork.sidePanelTabFields" },
];

function sideTabId(tab: SideTab): string {
  return `inspection-side-tab-${tab}`;
}

function sideTabPanelId(tab: SideTab): string {
  return `inspection-side-panel-${tab}`;
}

function ModeSwitcher({
  projectPath,
  item,
  onSwitched,
}: {
  projectPath: string;
  item: InspectionTestItemNav;
  onSwitched: (updated: InspectionTestItemNav) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [pendingMode, setPendingMode] = useState<InspectionMode | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const currentMode: InspectionMode = item.mode ?? "separate";
  const disabling = item.works.filter((work) => work.is_active);
  const enablingTargets: InspectionWorkTarget[] =
    pendingMode === "joint" ? ["UAV_GCS"] : ["UAV", "GCS"];
  const enabling = enablingTargets.map((target) => ({
    target,
    work: item.works.find((summary) => summary.target === target) ?? null,
  }));
  const involvesCompleted = [...disabling, ...enabling.map((entry) => entry.work)].some(
    (work) => work?.status === "completed",
  );

  function openSwitch(mode: InspectionMode): void {
    if (mode === currentMode) return;
    setPendingMode(mode);
    setAcknowledged(false);
    setFailure(null);
  }

  async function confirmSwitch(): Promise<void> {
    if (pendingMode === null || submitting) return;
    setSubmitting(true);
    setFailure(null);
    try {
      const updated = await switchInspectionMode({
        path: projectPath,
        test_item_id: item.test_item_id,
        mode: pendingMode,
      });
      queryClient.setQueryData<InspectionWorkspaceResponse>(
        ["inspection-workspace", projectPath],
        (current) =>
          current === undefined
            ? current
            : {
                ...current,
                chapters: current.chapters.map((chapter) => ({
                  ...chapter,
                  test_items: chapter.test_items.map((testItem) =>
                    testItem.test_item_id === updated.test_item_id ? updated : testItem,
                  ),
                })),
              },
      );
      setPendingMode(null);
      onSwitched(updated);
    } catch (error) {
      setFailure(translateApiError(t, error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      {/* 二態滑桿：兩端完整顯示方式名稱，不使用開關／分段按鈕語意（GLOSSARY.md:126、spec 工作區與導覽）。 */}
      <div
        className="inspection-mode-slider"
        role="radiogroup"
        aria-label={t("inspectionWork.mode.label")}
      >
        <span className="inspection-mode-slider__thumb" aria-hidden="true" />
        {MODE_OPTIONS.map((option) => (
          <label key={option.value} className="inspection-mode-slider__option">
            <input
              type="radio"
              name="inspection-mode"
              className="inspection-mode-slider__input"
              value={option.value}
              checked={currentMode === option.value}
              onChange={() => openSwitch(option.value)}
            />
            <span className="inspection-mode-slider__text">{t(option.label)}</span>
          </label>
        ))}
      </div>
      {pendingMode !== null && (
        <Modal
          open
          title={t("inspectionWork.modeSwitch.title")}
          okText={t("inspectionWork.modeSwitch.confirm")}
          cancelText={t("inspectionWork.modeSwitch.cancel")}
          confirmLoading={submitting}
          okButtonProps={{ disabled: involvesCompleted && !acknowledged }}
          onOk={() => void confirmSwitch()}
          onCancel={() => setPendingMode(null)}
        >
          <p>{t("inspectionWork.modeSwitch.hint")}</p>
          <p>{t("inspectionWork.modeSwitch.willDisable")}</p>
          <ul>
            {disabling.map((work) => (
              <li key={work.target}>
                {`${t(`inspectionWork.targets.${work.target}`)} ${t(`inspectionWork.status.${work.status}`)}`}
              </li>
            ))}
          </ul>
          <p>{t("inspectionWork.modeSwitch.willEnable")}</p>
          <ul>
            {enabling.map(({ target, work }) => (
              <li key={target}>
                {work === null
                  ? `${t(`inspectionWork.targets.${target}`)} ${t("inspectionWork.modeSwitch.createBlank")}`
                  : `${t(`inspectionWork.targets.${target}`)} ${t(`inspectionWork.status.${work.status}`)}`}
              </li>
            ))}
          </ul>
          {involvesCompleted && (
            <Alert
              type="warning"
              message={t("inspectionWork.modeSwitch.completedWarning")}
              showIcon
            />
          )}
          {involvesCompleted && (
            <Checkbox
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            >
              {t("inspectionWork.modeSwitch.acknowledge")}
            </Checkbox>
          )}
          {failure !== null && <Alert type="error" message={failure} showIcon />}
        </Modal>
      )}
    </div>
  );
}

/** 工作台的 portal 目標：頁首控制列、頁首訊息列與右側素材工具面板。

  由工作台層建立、作業層直接讀取，避免同一組 host 沿著 WorkPane → WorkEditor
  逐層轉發（票 35、票 16）。 */
type WorkbenchHosts = {
  controls: HTMLElement | null;
  messages: HTMLElement | null;
  side: HTMLElement | null;
};

const WorkbenchHostsContext = createContext<WorkbenchHosts>({
  controls: null,
  messages: null,
  side: null,
});

export function ProjectInspectionWorkTab({
  projectPath,
  onSelectionChange,
}: {
  projectPath: string;
  onSelectionChange?: (testItemId: string | null, target: InspectionWorkTarget | null) => void;
}) {
  const { t } = useTranslation();
  const workspaceQuery = useQuery({
    queryKey: ["inspection-workspace", projectPath],
    queryFn: () => fetchInspectionWorkspace(projectPath),
    retry: false,
  });
  const projectToolsQuery = useQuery({
    queryKey: ["inspection-tools-project", projectPath],
    queryFn: () => fetchProjectTools(projectPath),
    retry: false,
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [expandedChapters, setExpandedChapters] = useState<ReadonlySet<string>>(new Set());
  const [blocked, setBlocked] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<Selection | null>(null);
  // 右欄的三顆頁籤：素材吃滿面板高度，工具／判定／備註／期間收在其他，
  // 欄位管理直接放在第三顆頁籤。狀態放在工作台層，切換檢測對象時不會被重置。
  const [sideTab, setSideTab] = useState<SideTab>("materials");
  // 右欄容器由工作台層渲染，作業編輯器把面板內容 portal 進去，
  // 讓流程問題、工具、判定、備註、期間與素材固定在畫布右側。
  const [sideHost, setSideHost] = useState<HTMLElement | null>(null);
  // 頁首控制列容器：模式、對象、儲存狀態與低頻操作都收在同一列（票 35）。
  const [controlsHost, setControlsHost] = useState<HTMLElement | null>(null);
  // 頁首訊息列容器：畫布資訊與錯誤訊息改由作業頁首承載（票 16）。
  const [messagesHost, setMessagesHost] = useState<HTMLElement | null>(null);
  const panels = useWorkspacePanelsState();
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const materialPanelWidth = useMaterialPanelWidth();
  const layoutMode = panels.compact ? "compact" : wide ? "wide" : "standard";

  // 專案工具頁籤以目前測項作為新增工具的預設加入測項。
  // 即時外部上傳提示也依此判斷目前是否停留在目的素材區。
  useEffect(() => {
    onSelectionChange?.(selection?.testItemId ?? null, selection?.target ?? null);
  }, [selection, onSelectionChange]);

  function toggleChapter(chapterId: string): void {
    setExpandedChapters((previous) => {
      const next = new Set(previous);
      if (next.has(chapterId)) {
        next.delete(chapterId);
      } else {
        next.add(chapterId);
      }
      return next;
    });
  }

  function requestSelection(next: Selection): void {
    const same = selection?.testItemId === next.testItemId && selection?.target === next.target;
    if (blocked && !same) {
      setPendingSelection(next);
      return;
    }
    setSelection(next);
  }

  function selectItem(chapterId: string, item: InspectionTestItemNav): void {
    // 首次進入測項只展開所在章節、其他章節維持收合（GLOSSARY.md:42、US11）；
    // 之後切換測項只補展開所在章節，不重設使用者自行展開的章節。
    setExpandedChapters((previous) =>
      selection === null
        ? new Set([chapterId])
        : previous.has(chapterId)
          ? previous
          : new Set(previous).add(chapterId),
    );
    // 精簡版選定測項後收起覆蓋式測項導覽，把畫布還給使用者（票 35）。
    panels.onItemSelected();
    requestSelection({ testItemId: item.test_item_id, target: defaultTarget(item) });
  }

  if (workspaceQuery.isPending) {
    return <Spin tip={t("inspectionWork.loading")} />;
  }

  if (workspaceQuery.isError) {
    return (
      <Alert
        type="error"
        message={t("inspectionWork.loadFailed")}
        description={translateApiError(t, workspaceQuery.error)}
        showIcon
      />
    );
  }

  const workspace = workspaceQuery.data;
  const selectedItem = selection
    ? (workspace.chapters
        .flatMap((chapter) => chapter.test_items)
        .find((item) => item.test_item_id === selection.testItemId) ?? null)
    : null;

  const workOpen = selectedItem !== null && selection !== null;
  const itemDisplayName =
    selectedItem === null ? "" : stripLeadingTestId(selectedItem.test_item_id, selectedItem.name);
  const layoutClassName = [
    "workbench-layout-a",
    panels.itemNavigationOpen ? "" : " is-item-navigation-closed",
    panels.materialPanelOpen ? "" : " is-material-panel-closed",
    panels.activeOverlay === "items" ? " is-items-overlay-active" : "",
  ].join("");

  const hosts: WorkbenchHosts = {
    controls: controlsHost,
    messages: messagesHost,
    side: sideHost,
  };
  const targetLabel = selection === null ? "" : t(`inspectionWork.targets.${selection.target}`);
  const heading =
    selectedItem === null
      ? ""
      : itemDisplayName === ""
        ? t("inspectionWork.workHeadingWithoutName", {
            testItemId: selectedItem.test_item_id,
            target: targetLabel,
          })
        : t("inspectionWork.workHeading", {
            testItemId: selectedItem.test_item_id,
            name: itemDisplayName,
            target: targetLabel,
          });

  return (
    <WorkbenchHostsContext.Provider value={hosts}>
      <div className="inspection-workbench" data-layout={layoutMode}>
        {workOpen && selectedItem !== null && selection !== null && (
          <header className="inspection-work-header">
            <h2 className="inspection-work-header__title" title={heading}>
              {heading}
            </h2>
            {/* 模式、對象、儲存狀態與低頻操作由作業層 portal 進這一列。 */}
            <div className="inspection-work-header__controls" ref={setControlsHost} />
            {/* 畫布資訊與錯誤訊息由作業層 portal 進標題／控制列下方的全寬列。 */}
            <div className="inspection-work-header__messages" ref={setMessagesHost} />
          </header>
        )}

        <div
          className={layoutClassName}
          style={{ "--material-panel-width": `${materialPanelWidth.width}px` } as CSSProperties}
        >
          <nav className="item-navigation" aria-label={t("inspectionWork.navLabel")}>
            <div className="item-navigation-heading">
              <strong>{t("inspectionWork.itemNavToggle")}</strong>
            </div>
            {workspace.chapters.length === 0 && <p>{t("inspectionWork.emptyScope")}</p>}
            {workspace.chapters.map((chapter) => {
              const expanded = expandedChapters.has(chapter.chapter_id);
              return (
                <section
                  key={chapter.chapter_id}
                  className="inspection-workbench__chapter"
                  aria-label={`${chapter.chapter_id} ${chapter.name}`}
                >
                  <h3>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => toggleChapter(chapter.chapter_id)}
                    >
                      {`${chapter.chapter_id} ${chapter.name}`}
                    </button>
                  </h3>
                  {expanded && (
                    <ul className="inspection-workbench__items">
                      {chapter.test_items.map((item) => {
                        const selected = selectedItem?.test_item_id === item.test_item_id;
                        const statuses = item.works
                          .filter((work) => work.is_active)
                          .map((work) => ({
                            target: work.target,
                            status: work.status,
                            label: `${t(`inspectionWork.targets.${work.target}`)} ${t(
                              `inspectionWork.status.${work.status}`,
                            )}`,
                          }));
                        const displayName = stripLeadingTestId(item.test_item_id, item.name);
                        const rowLabel = [
                          item.test_item_id,
                          displayName,
                          ...statuses.map((entry) => entry.label),
                        ]
                          .filter((part) => part !== "")
                          .join(" ");
                        return (
                          <li key={item.test_item_id}>
                            <button
                              type="button"
                              className="inspection-test-item"
                              aria-pressed={selected}
                              aria-label={rowLabel}
                              onClick={() => selectItem(chapter.chapter_id, item)}
                            >
                              <span className="inspection-test-item__id">{item.test_item_id}</span>
                              <span className="inspection-test-item__name">{displayName}</span>
                              <span className="inspection-test-item__statuses">
                                {statuses.map((entry) => (
                                  <span
                                    key={entry.target}
                                    className={`inspection-test-item__status inspection-test-item__status--${entry.status}`}
                                  >
                                    {entry.label}
                                  </span>
                                ))}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </nav>

          <div className="inspection-canvas-shell">
            {/* 兩顆切換鈕固定浮在畫布可視區角落，位於 React Flow transform 之外，
              覆蓋面板展開時仍在最上層，可用同一顆按鈕關閉（票 35）。 */}
            <Button
              size="small"
              type={panels.itemNavigationVisible ? "primary" : "default"}
              aria-pressed={panels.itemNavigationVisible}
              aria-label={t("inspectionWork.itemNavToggle")}
              className="canvas-panel-toggle canvas-panel-toggle--start"
              onClick={panels.toggleItemNavigation}
            >
              {t("inspectionWork.itemNavToggle")}
            </Button>
            <Button
              size="small"
              type={panels.materialPanelOpen ? "primary" : "default"}
              aria-pressed={panels.materialPanelOpen}
              aria-label={t("inspectionWork.materialsToggle")}
              className="canvas-panel-toggle canvas-panel-toggle--end"
              onClick={panels.toggleMaterialPanel}
            >
              {t("inspectionWork.materialsToggle")}
            </Button>

            <div className="inspection-workbench__main">
              {selectedItem === null || selection === null ? (
                <p>{t("inspectionWork.selectHint")}</p>
              ) : (
                <WorkPane
                  projectPath={projectPath}
                  item={selectedItem}
                  target={selection.target}
                  projectTools={projectToolsQuery.data?.tools ?? []}
                  toolsLoadFailed={projectToolsQuery.isError}
                  onTargetChange={(target) =>
                    requestSelection({ testItemId: selectedItem.test_item_id, target })
                  }
                  onBlockedChange={setBlocked}
                  sideTab={sideTab}
                  onSideTabChange={setSideTab}
                />
              )}
            </div>
          </div>

          <aside
            className="material-panel"
            aria-label={t("inspectionWork.sidePanelLabel")}
            ref={setSideHost}
          >
            {wide && (
              <div
                className="material-panel-resize"
                role="separator"
                aria-orientation="vertical"
                aria-label={t("inspectionWork.sidePanelResize")}
                aria-valuemin={MATERIAL_PANEL_WIDTH_MIN}
                aria-valuemax={MATERIAL_PANEL_WIDTH_MAX}
                aria-valuenow={materialPanelWidth.width}
                data-active={materialPanelWidth.resizing}
                onPointerDown={(event) => {
                  event.preventDefault();
                  materialPanelWidth.startResize(
                    event.currentTarget.closest<HTMLElement>(".workbench-layout-a"),
                  );
                  // Keep receiving moves while the pointer leaves the window.
                  try {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  } catch {
                    // Pointer capture is an enhancement; window listeners still
                    // track the drag while the pointer stays in the window.
                  }
                }}
                onDoubleClick={materialPanelWidth.resetWidth}
              />
            )}
            {selectedItem === null || selection === null ? (
              <>
                <h3>{t("inspectionWork.sidePanelLabel")}</h3>
                <p>{t("inspectionWork.sidePanelHint")}</p>
              </>
            ) : null}
          </aside>
        </div>
        {pendingSelection !== null && (
          <Modal
            open
            title={t("unsavedGuard.title")}
            okText={t("unsavedGuard.leave")}
            cancelText={t("unsavedGuard.stay")}
            okButtonProps={{ danger: true }}
            onOk={() => {
              setSelection(pendingSelection);
              setPendingSelection(null);
            }}
            onCancel={() => setPendingSelection(null)}
          >
            <p>{t("unsavedGuard.message")}</p>
          </Modal>
        )}
      </div>
    </WorkbenchHostsContext.Provider>
  );
}

function WorkPane({
  projectPath,
  item,
  target,
  projectTools,
  toolsLoadFailed,
  onTargetChange,
  onBlockedChange,
  sideTab,
  onSideTabChange,
}: {
  projectPath: string;
  item: InspectionTestItemNav;
  target: InspectionWorkTarget;
  projectTools: ProjectTool[];
  toolsLoadFailed: boolean;
  onTargetChange: (target: InspectionWorkTarget) => void;
  onBlockedChange: (blocked: boolean) => void;
  sideTab: SideTab;
  onSideTabChange: (tab: SideTab) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { controls: controlsHost, side: sideHost } = useContext(WorkbenchHostsContext);
  const queryKey = ["inspection-work", projectPath, item.test_item_id, target];
  const workQuery = useQuery({
    queryKey,
    queryFn: () => fetchInspectionWork(projectPath, item.test_item_id, target),
    retry: false,
  });
  // Copying replaces the whole work, so it waits for a clean editor and then
  // remounts it to rebuild local state from the copied structure.
  const [editorBlocked, setEditorBlocked] = useState(false);
  const [copyEpoch, setCopyEpoch] = useState(0);
  // 複製流程是低頻操作：按鈕收在頁首「更多」選單，這裡只保存它的開關狀態。
  const [copyOpen, setCopyOpen] = useState(false);

  const activeTargets = item.works.filter((work) => work.is_active);
  const inactiveTargets = item.works.filter((work) => !work.is_active).map((work) => work.target);
  // 有沒有合法複製來源直接問 legalSources：分離的 UAV／GCS 彼此不是來源，
  // 只有共同作業才是（反之亦然），自己推會讓選單出現點了沒反應的入口。
  const copyAvailable = legalSources(item, target).length > 0;

  // 作業查詢完成前右欄不能空白：載入與失敗狀態 portal 進 sideHost，作業編輯器
  // 掛上後由它的面板接管同一個容器（code review 2 第 3 項）。
  const sideStatus = workQuery.isPending ? (
    <Spin tip={t("inspectionWork.loading")} />
  ) : workQuery.isError ? (
    <Alert
      type="error"
      message={t("inspectionWork.loadFailed")}
      description={translateApiError(t, workQuery.error)}
      showIcon
    />
  ) : null;

  // 模式、對象與低頻的流程複製集中在頁首控制列；測項標題已由工作台頁首顯示。
  const controls = (
    <>
      {item.targets.length > 1 && (
        <ModeSwitcher
          projectPath={projectPath}
          item={item}
          onSwitched={(updated) => onTargetChange(defaultTarget(updated))}
        />
      )}
      {activeTargets.length > 1 ? (
        <Radio.Group
          value={target}
          onChange={(event) => onTargetChange(event.target.value as InspectionWorkTarget)}
          options={activeTargets.map((work) => ({
            value: work.target,
            label: t(`inspectionWork.targets.${work.target}`),
          }))}
          optionType="button"
          aria-label={t("inspectionWork.targetLabel")}
        />
      ) : (
        <p className="inspection-work-header__target">{t(`inspectionWork.targets.${target}`)}</p>
      )}

      {/* 複製流程按鈕收在頁首「更多」選單；被擋下時原因仍顯示在同一列。 */}
      {editorBlocked && (
        <p className="inspection-work-header__blocked">{t("inspectionWork.copy.blocked")}</p>
      )}
    </>
  );

  return (
    <section aria-label={t("inspectionWork.workLabel")}>
      {controlsHost !== null ? createPortal(controls, controlsHost) : controls}

      {sideStatus !== null && (sideHost !== null ? createPortal(sideStatus, sideHost) : sideStatus)}
      <ProjectInspectionWorkCopy
        open={copyOpen}
        onOpenChange={setCopyOpen}
        projectPath={projectPath}
        item={item}
        destination={target}
        onCopied={(updated) => {
          queryClient.setQueryData(queryKey, updated);
          setCopyEpoch((epoch) => epoch + 1);
          void queryClient.invalidateQueries({
            queryKey: ["inspection-workspace", projectPath],
          });
          void queryClient.invalidateQueries({
            queryKey: ["inspection-fields", projectPath, item.test_item_id, target],
          });
          void queryClient.invalidateQueries({
            queryKey: ["inspection-materials", projectPath, item.test_item_id, target],
          });
        }}
      />
      {workQuery.isSuccess && (
        <WorkEditor
          key={`${workQuery.data.work_id}-${copyEpoch}`}
          projectPath={projectPath}
          work={workQuery.data}
          projectTools={projectTools}
          toolsLoadFailed={toolsLoadFailed}
          copyControl={
            copyAvailable ? { open: () => setCopyOpen(true), disabled: editorBlocked } : undefined
          }
          copyTargets={activeTargets
            .map((work) => work.target)
            .filter((workTarget) => workTarget !== target)}
          inactiveTargets={inactiveTargets}
          onSaved={(updated) => {
            queryClient.setQueryData(queryKey, updated);
            void queryClient.invalidateQueries({
              queryKey: ["inspection-workspace", projectPath],
            });
          }}
          onBlockedChange={(blocked) => {
            setEditorBlocked(blocked);
            onBlockedChange(blocked);
          }}
          sideTab={sideTab}
          onSideTabChange={onSideTabChange}
        />
      )}
    </section>
  );
}

type WorkSnapshot = {
  note: string;
  period: InspectionPeriod | null;
  common_steps: InspectionCanvasNode[];
  scenarios: CanvasScenario[];
  toolsState: InspectionWorkToolState;
  toolIds: string[];
  common_field_values: Record<string, string>;
  judgment: WorkJudgment;
};

function buildSnapshot(
  note: string,
  period: InspectionPeriod | null,
  structure: WorkStructure,
  toolsState: InspectionWorkToolState,
  toolIds: string[],
  commonFieldValues: Record<string, string>,
  judgment: WorkJudgment,
): WorkSnapshot {
  return {
    note,
    period,
    common_steps: structure.common_steps,
    scenarios: structure.scenarios,
    toolsState,
    toolIds,
    common_field_values: commonFieldValues,
    judgment,
  };
}

/** Compare checkbox state over the bound criteria; missing keys mean unchecked. */
function sameConditionValues(
  local: Record<string, boolean>,
  saved: Record<string, boolean>,
  criteria: string[],
): boolean {
  return criteria.every(
    (_, index) => (local[String(index)] === true) === (saved[String(index)] === true),
  );
}

/** Set equality for the selected tool ids. */
function sameToolIds(a: string[], b: string[]): boolean {
  const other = new Set(b);
  return a.length === b.length && a.every((id) => other.has(id));
}

type SnapshotMerge = {
  body: WorkSnapshot;
  adopted: {
    note: boolean;
    period: boolean;
    structure: boolean;
    tools: boolean;
    fields: boolean;
    judgment: boolean;
  };
};

/** Rebuild one save snapshot after a revision conflict (spec 250).

  Local unsaved edits survive; every field the local copy never touched
  takes the freshly reloaded server value, so resending the snapshot cannot
  silently revert a change the local editor never made. Each flag reports
  whether that field came from the server so the caller can adopt it in the
  editor state as well.
*/
function mergeSnapshotWithServer(
  pending: WorkSnapshot,
  baseline: InspectionWorkResponse,
  fresh: InspectionWorkResponse,
  criteria: string[],
): SnapshotMerge {
  const pendingStructure = {
    common_steps: pending.common_steps,
    scenarios: pending.scenarios,
  };
  const adopted = {
    note: pending.note === baseline.note,
    period: periodEquals(pending.period, baseline.period ?? null),
    structure: sameStructure(pendingStructure, normalizeWorkStructure(baseline)),
    tools:
      pending.toolsState === (baseline.tools_state ?? "unconfirmed") &&
      sameToolIds(pending.toolIds, baseline.tool_ids ?? []),
    fields: sameValues(pending.common_field_values, baseline.common_field_values ?? {}),
    judgment: sameJudgment(pending.judgment, baseline, criteria),
  };
  const structure = adopted.structure ? normalizeWorkStructure(fresh) : pendingStructure;
  const body: WorkSnapshot = {
    note: adopted.note ? (fresh.note ?? "") : pending.note,
    period: adopted.period ? (fresh.period ?? null) : pending.period,
    common_steps: structure.common_steps,
    scenarios: structure.scenarios,
    toolsState: adopted.tools ? (fresh.tools_state ?? "unconfirmed") : pending.toolsState,
    toolIds: adopted.tools ? (fresh.tool_ids ?? []) : pending.toolIds,
    common_field_values: adopted.fields
      ? (fresh.common_field_values ?? {})
      : pending.common_field_values,
    judgment: adopted.judgment
      ? {
          conditionValues: { ...(fresh.condition_values ?? {}) },
          notApplicable: fresh.not_applicable ?? false,
        }
      : pending.judgment,
  };
  return { body, adopted };
}

function sameJudgment(
  local: WorkJudgment,
  work: InspectionWorkResponse,
  criteria: string[],
): boolean {
  return (
    local.notApplicable === (work.not_applicable ?? false) &&
    sameConditionValues(local.conditionValues, work.condition_values ?? {}, criteria)
  );
}

function sameStructure(
  a: { common_steps: InspectionCanvasNode[]; scenarios: InspectionScenario[] },
  b: { common_steps: InspectionCanvasNode[]; scenarios: InspectionScenario[] },
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameValues(a: Record<string, string>, b: Record<string, string>): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Reorder helper preserving stable ids: only the display order changes. */
function moveItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

/** Copy only the server's answers for one scenario into the local structure.

  Used when the inspector kept typing while an answer command was in flight:
  local text edits survive, the stored answer still comes from the server.
*/
function mergeScenarioAnswers(
  local: WorkStructure,
  server: WorkStructure,
  scenarioId: string,
): WorkStructure {
  const serverScenario = server.scenarios.find((scenario) => scenario.scenario_id === scenarioId);
  if (serverScenario === undefined) {
    return local;
  }
  return {
    common_steps: local.common_steps,
    scenarios: local.scenarios.map((scenario) =>
      scenario.scenario_id === scenarioId
        ? { ...scenario, answers: serverScenario.answers }
        : scenario,
    ),
  };
}

/** Re-encode any clipboard image as a PNG file before it is stored.

  The backend keeps exactly the bytes it receives, so non-PNG clipboard
  content is drawn onto a canvas first; a browser without canvas support
  reports a conversion failure instead of storing a mislabelled file.
*/
async function convertClipboardToPng(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("canvas-unavailable");
  }
  context.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob === null) {
    throw new Error("png-encode-failed");
  }
  return new File([blob], "clipboard.png", { type: "image/png" });
}

/** The work note: keystrokes stay in this control, blur commits the note and
  schedules one snapshot; an open IME composition defers that commit until
  compositionend (code review 2, finding one). */
function NoteInput({
  value,
  status,
  onEdit,
  onCommit,
}: {
  value: string;
  status?: "error" | undefined;
  onEdit: (next: string) => void;
  onCommit: (committed: string) => void;
}) {
  const { t } = useTranslation();
  const draft = useNodeTextDraft(value, onEdit, onCommit);
  return (
    <Input
      {...draftInputProps(draft)}
      placeholder={t("inspectionWork.notePlaceholder")}
      status={status}
    />
  );
}

/** One pending problem navigation; `token` retriggers an equal request. */
type WorkProblemNavigationRequest = {
  target: WorkProblemTarget;
  token: number;
};

/** The field value input carrying this exact definition scope (ticket 03).

  The same field id may exist as a common and a scenario definition, so the
  scope marker decides which row is the fix target. The lookup never reads the
  visible label.
*/
function findFieldValueInput(
  fieldId: string,
  scope: Exclude<FieldNavigationScope, null>,
): HTMLElement | null {
  const inputs = document.querySelectorAll<HTMLElement>("input[data-field-id]");
  for (const input of inputs) {
    if (input.dataset.fieldId !== fieldId) {
      continue;
    }
    if (scope.kind === "common") {
      if (input.dataset.fieldScope === "common") {
        return input;
      }
      continue;
    }
    if (input.dataset.fieldScope === "scenario" && input.dataset.scenarioId === scope.scenarioId) {
      return input;
    }
  }
  return null;
}

/** The editable control inside the stable section marker (ticket 03).

  Tools focus their state radio, judgment the first enabled criterion (or the
  not-applicable choice when there is none), and period either the visible
  start date of an invalid custom period or the custom-period checkbox.
*/
function sectionFocusControl(
  section: HTMLElement,
  target: Extract<WorkProblemTarget, { kind: "section" }>,
): HTMLElement | null {
  if (target.section === "tools") {
    const group = section.querySelector<HTMLElement>('[data-section-control="tools"]');
    return group?.querySelector<HTMLElement>('input[type="radio"]:not([disabled])') ?? null;
  }
  if (target.section === "judgment") {
    const group = section.querySelector<HTMLElement>('[data-section-control="judgment"]');
    const criterion = group?.querySelector<HTMLElement>('input[type="checkbox"]:not([disabled])');
    if (criterion !== null && criterion !== undefined) {
      return criterion;
    }
    return section.querySelector<HTMLElement>(
      '[data-section-control="judgment-na"] input, input[data-section-control="judgment-na"]',
    );
  }
  if (target.problemType === "period_invalid") {
    const start = section.querySelector<HTMLElement>('[data-field-path="period.start"] input');
    if (start !== null) {
      return start;
    }
  }
  return section.querySelector<HTMLElement>(
    '[data-section-control="period-custom"] input, input[data-section-control="period-custom"]',
  );
}

/** The control a problem target would focus right now, or null when stale.

  The fields tab panel stays mounted while hidden, so a field target can be
  checked before switching; a field definition that disappeared, a scenario
  that was removed or a section without a focusable control all resolve to
  null instead of a navigation that lands nowhere.
*/
function problemTargetControl(
  target: WorkProblemTarget,
  fields: InspectionFieldsResponse | undefined,
): HTMLElement | null {
  if (target.kind === "field") {
    const scope = fieldNavigationScope(fields, target.fieldId, target.scenarioId);
    if (scope === null) {
      return null;
    }
    return findFieldValueInput(target.fieldId, scope);
  }
  if (target.kind !== "section") {
    return null;
  }
  const section = document.querySelector<HTMLElement>(`[data-section="${target.section}"]`);
  if (section === null) {
    return null;
  }
  return sectionFocusControl(section, target);
}

/** Scroll and focus an already-validated target once its tab is active. */
function revealProblemTarget(
  target: WorkProblemTarget,
  tab: SideTab,
  fields: InspectionFieldsResponse | undefined,
): boolean {
  if (target.kind === "field" && tab !== "fields") {
    return false;
  }
  if (target.kind === "section" && tab !== "other") {
    return false;
  }
  const control = problemTargetControl(target, fields);
  if (control === null) {
    return false;
  }
  control.scrollIntoView?.({ block: "center" });
  control.focus();
  return true;
}

function WorkEditor({
  projectPath,
  work,
  projectTools,
  toolsLoadFailed,
  copyControl,
  copyTargets,
  inactiveTargets,
  onSaved,
  onBlockedChange,
  sideTab,
  onSideTabChange,
}: {
  projectPath: string;
  work: InspectionWorkResponse;
  projectTools: ProjectTool[];
  toolsLoadFailed: boolean;
  /** 低頻的複製流程入口：按鈕收在頁首「更多」選單，由作業層保存開關。 */
  copyControl?: { open: () => void; disabled: boolean };
  copyTargets: InspectionWorkTarget[];
  inactiveTargets: InspectionWorkTarget[];
  onSaved: (work: InspectionWorkResponse) => void;
  onBlockedChange: (blocked: boolean) => void;
  sideTab: SideTab;
  onSideTabChange: (tab: SideTab) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const {
    controls: controlsHost,
    messages: messagesHost,
    side: sideHost,
  } = useContext(WorkbenchHostsContext);
  const [note, setNote] = useState(work.note);
  const [mode, setMode] = useState<PeriodMode>(work.period ? "custom" : "inherit");
  const [periodStart, setPeriodStart] = useState<string | null>(work.period?.start ?? null);
  const [periodEnd, setPeriodEnd] = useState<string | null>(work.period?.end ?? null);
  const locked = work.status === "completed";
  const [structure, setStructure] = useState<WorkStructure>(() => normalizeWorkStructure(work));
  const [toolsState, setToolsState] = useState<InspectionWorkToolState>(
    work.tools_state ?? "unconfirmed",
  );
  const [toolIds, setToolIds] = useState<string[]>(work.tool_ids ?? []);
  const [commonFieldValues, setCommonFieldValues] = useState<Record<string, string>>(
    () => work.common_field_values ?? {},
  );
  const [judgment, setJudgment] = useState<WorkJudgment>(() => ({
    conditionValues: { ...(work.condition_values ?? {}) },
    notApplicable: work.not_applicable ?? false,
  }));
  const [commandError, setCommandError] = useState<string | null>(null);
  const [focusScenarioId, setFocusScenarioId] = useState<string | null>(null);
  const [workProblemsExpanded, setWorkProblemsExpanded] = useState(false);
  const [locateRequest, setLocateRequest] = useState<WorkProblemLocateRequest | null>(null);
  const problemNavigationRef = useRef<WorkProblemNavigationRequest | null>(null);
  const [problemNavigationTick, setProblemNavigationTick] = useState(0);
  /** Every gap the last completion attempt reported (ticket 22). */
  const [completionProblems, setCompletionProblems] = useState<CompletionProblem[]>([]);
  const [completionBusy, setCompletionBusy] = useState(false);
  // Unfinished uploads reported by the last completion attempt (ticket 08).
  // They never enter `completionProblems`: uploads are not inspection issues.
  const [attemptBlockingUploads, setAttemptBlockingUploads] = useState<BlockingUpload[] | null>(
    null,
  );
  const [uploadWarningOpenRequest, setUploadWarningOpenRequest] = useState(0);
  const [receivingPaused, setReceivingPaused] = useState(false);
  const [receivingBusy, setReceivingBusy] = useState(false);
  const [cancelUploadsPending, setCancelUploadsPending] = useState(false);
  const [cancelUploadsBusy, setCancelUploadsBusy] = useState(false);
  const [cancelUploadsError, setCancelUploadsError] = useState<string | null>(null);
  const uploads = useMaterialUploads(projectPath);
  const localUploadJobs = useMaterialUploadJobs(uploads);
  const locateTokenRef = useRef(0);
  const problemNavigationTokenRef = useRef(0);
  const [deleteImpact, setDeleteImpact] = useState<ScenarioDeleteImpact | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const revisionRef = useRef(work.revision);
  const structureRef = useRef(structure);
  const commonFieldValuesRef = useRef(commonFieldValues);
  const lastSentRef = useRef<WorkSnapshot | null>(null);
  const answerInFlightRef = useRef(false);
  // Canvas undo/redo history lives only in this page session: remounting this
  // editor (work switch, reload, navigation) drops it without touching saved data.
  const historyRef = useRef<CanvasHistory<WorkStructure>>(emptyCanvasHistory());
  const [, setHistoryTick] = useState(0);
  // A typing burst becomes one history entry at its commit boundary.
  const pendingTextEditRef = useRef<WorkStructure | null>(null);
  // 圖片編輯器開啟期間畫布凍結（票 12）：編輯器改寫自己的工作副本，存檔成功
  // 先把結果排隊，關閉時才套回畫布；沒有開啟編輯器時仍照舊立即套用。
  const imageEditorOpenRef = useRef(false);
  const imageEditorStructureRef = useRef<WorkStructure | null>(null);
  const queuedSavedWorkRef = useRef<{
    revision: number;
    work: InspectionWorkResponse;
    structure: WorkStructure;
    commonFieldValues: Record<string, string>;
  } | null>(null);

  useEffect(() => {
    structureRef.current = structure;
  }, [structure]);

  useEffect(() => {
    commonFieldValuesRef.current = commonFieldValues;
  }, [commonFieldValues]);

  const fieldsQueryKey = ["inspection-fields", projectPath, work.test_item_id, work.target];
  const fieldsQuery = useQuery({
    queryKey: fieldsQueryKey,
    queryFn: () => fetchInspectionFields(projectPath, work.test_item_id, work.target),
    retry: false,
  });
  // Same cache key as the material area: usage links refresh 已使用 together.
  const materialsQueryKey = ["inspection-materials", projectPath, work.test_item_id, work.target];
  const materialsQuery = useQuery({
    queryKey: materialsQueryKey,
    queryFn: () => fetchInspectionMaterials(projectPath, work.test_item_id, work.target),
    retry: false,
  });
  // The header upload centre already polls this key; this observer only reads
  // the shared cache so the toolbar can warn before the first click. It never
  // starts a second poll of its own.
  const uploadJobsQuery = useQuery({
    queryKey: projectUploadJobsQueryKey(projectPath),
    queryFn: () => fetchProjectUploadJobs(projectPath),
    enabled: false,
    retry: false,
  });
  const proactiveBlockingUploads = blockingUploadsForWork(
    uploadJobsQuery.data?.jobs ?? [],
    work.test_item_id,
    work.target,
  );
  const blockingUploads: BlockingUpload[] = [];
  const blockingById = new Map<string, BlockingUpload>();
  for (const job of proactiveBlockingUploads) {
    blockingById.set(job.upload_id, {
      upload_id: job.upload_id,
      original_filename: job.original_filename,
      status: job.status,
      source: job.source,
    });
  }
  for (const job of attemptBlockingUploads ?? []) {
    blockingById.set(job.upload_id, job);
  }
  blockingUploads.push(...blockingById.values());
  const serverReceivingPaused = (uploadJobsQuery.data?.paused_destinations ?? []).some(
    (destination) =>
      destination.test_item_id === work.test_item_id && destination.target === work.target,
  );
  const receivingPausedRef = useRef(false);
  const pausedInitializedRef = useRef(false);
  const receivingPausedNow = receivingPaused || serverReceivingPaused;
  useEffect(() => {
    receivingPausedRef.current = receivingPausedNow;
  }, [receivingPausedNow]);
  useEffect(() => {
    if (!pausedInitializedRef.current && uploadJobsQuery.data !== undefined) {
      pausedInitializedRef.current = true;
      setReceivingPaused(serverReceivingPaused);
    }
  }, [uploadJobsQuery.data, serverReceivingPaused]);
  // Leaving this work abandons the completion flow: accept new external
  // uploads again instead of leaving the destination paused invisibly.
  useEffect(
    () => () => {
      if (receivingPausedRef.current) {
        void resumeUploadReceiving(projectPath, work.test_item_id, work.target).catch(() => {
          // The project may already be closing; nothing to recover here.
        });
      }
    },
    [projectPath, work.test_item_id, work.target],
  );
  // 每次切換進「欄位」頁籤都重新取得欄位與引用狀態，保留舊入口開啟時的
  // 資料新鮮度保證；切換作業時 WorkEditor 會以新的 work_id 重掛，這個效果
  // 也會再執行一次並只取得目前作業的欄位。
  useEffect(() => {
    if (sideTab !== "fields") {
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: ["inspection-fields", projectPath, work.test_item_id, work.target],
    });
  }, [sideTab, projectPath, work.test_item_id, work.target, queryClient]);

  // 問題導向（票 03）在頁籤狀態提交、目標面板可見且欄位資料就緒後才捲動與
  // 聚焦；在 hidden tabpanel 內聚焦會靜默失敗。請求暫存在 ref，成功聚焦
  // 後就清掉，之後的欄位重新取得或手動切換頁籤不會再把焦點搶回舊問題；
  // tick 只負責在按下問題時觸發這個效果。正式的導向 E2E 證明 Ant Design
  // Popover 關閉不會把焦點從修正位置搶回觸發按鈕，因此不需要計時器或關閉
  // 回呼再補一次聚焦。
  useEffect(() => {
    const request = problemNavigationRef.current;
    if (request === null) {
      return;
    }
    if (revealProblemTarget(request.target, sideTab, fieldsQuery.data)) {
      problemNavigationRef.current = null;
    }
  }, [problemNavigationTick, sideTab, fieldsQuery.data]);

  const workStructure = normalizeWorkStructure(work);
  // Live flow problems drive the canvas marks and are recomputed from the
  // current structure (ticket 08). The toolbar list composes them with the
  // gaps of the last completion attempt under one identity (ticket 02).
  const flowProblems = collectFlowProblems(structure);
  const workProblems = composeInspectionWorkProblems(flowProblems, completionProblems);

  const autosave = useAutosave<WorkSnapshot, InspectionWorkResponse>({
    revision: work.revision,
    send: (expectedRevision, body) => {
      lastSentRef.current = body;
      return saveInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: expectedRevision,
        note: body.note,
        // Completed works keep their stored period; only notes stay editable.
        ...(locked ? {} : { period: body.period }),
        common_steps: body.common_steps,
        scenarios: body.scenarios,
        tools_state: body.toolsState,
        tool_ids: body.toolIds,
        common_field_values: body.common_field_values,
        condition_values: body.judgment.conditionValues,
        not_applicable: body.judgment.notApplicable,
      });
    },
    onSaved: (updated) => {
      revisionRef.current = updated.revision;
      // 圖片編輯器開啟期間凍結畫布：存檔成功只留下最新成功快照，不套用
      // 後端正規化後的結構，也不讓工作區查詢失效；關閉時套用一次。
      // 凍結路徑不會經過 notifySaved，所以在這裡清掉上一次完成檢測的缺漏。
      if (imageEditorOpenRef.current) {
        retireCompletionGaps();
        queuedSavedWorkRef.current = {
          revision: updated.revision,
          work: updated,
          structure: normalizeWorkStructure(updated),
          commonFieldValues: updated.common_field_values ?? {},
        };
        return updated.revision;
      }
      notifySaved(updated);
      const sent = lastSentRef.current;
      // Compare the structure only with the structure part of the snapshot:
      // a snapshot also carries note, period, tools and judgment, so comparing
      // the whole object always failed. The local copy then never adopted the
      // server-normalized edit, and a saved image edit still read as unsaved
      // because the backend serializes `flip_x/flip_y` before `translate`
      // while the editor builds them in the other order.
      const sentStructure =
        sent === null ? null : { common_steps: sent.common_steps, scenarios: sent.scenarios };
      if (
        sent !== null &&
        sentStructure !== null &&
        sameStructure(structureRef.current, sentStructure) &&
        sameValues(commonFieldValuesRef.current, sent.common_field_values)
      ) {
        updateStructure(normalizeWorkStructure(updated));
        applyCommonFieldValues(updated.common_field_values ?? {});
      }
      return updated.revision;
    },
    isRevisionConflict: (error) =>
      error instanceof ApiRequestError && error.code === "inspection_work_revision_conflict",
    recoverConflict: recoverFromConflict,
  });

  /** Spec 250: on an expired revision keep the local changes, reload the
    saved work, adopt the server value wherever the local copy had no
    unsaved edits, and hand the coordinator the fresh revision plus the
    merged snapshot to resend exactly once. */
  async function recoverFromConflict(
    pendingBody: WorkSnapshot,
  ): Promise<AutosaveRecovery<WorkSnapshot>> {
    const fresh = await fetchInspectionWork(projectPath, work.test_item_id, work.target);
    const merge = mergeSnapshotWithServer(pendingBody, work, fresh, work.criteria ?? []);
    if (merge.adopted.note) {
      setNote(merge.body.note);
    }
    if (merge.adopted.period) {
      setMode(fresh.period ? "custom" : "inherit");
      setPeriodStart(fresh.period?.start ?? null);
      setPeriodEnd(fresh.period?.end ?? null);
    }
    if (merge.adopted.structure) {
      const next: WorkStructure = {
        common_steps: merge.body.common_steps,
        scenarios: merge.body.scenarios,
      };
      updateStructure(next);
    }
    if (merge.adopted.tools) {
      setToolsState(merge.body.toolsState);
      setToolIds(merge.body.toolIds);
    }
    if (merge.adopted.fields) {
      commonFieldValuesRef.current = merge.body.common_field_values;
      setCommonFieldValues(merge.body.common_field_values);
    }
    if (merge.adopted.judgment) {
      setJudgment(merge.body.judgment);
    }
    // Keep commands and the cached server baseline on the fresh revision
    // even if the resend that follows fails again. The refetch is a successful
    // server read, so the last completion gaps are stale here too.
    revisionRef.current = fresh.revision;
    onSaved(fresh);
    retireCompletionGaps();
    return { revision: fresh.revision, body: merge.body };
  }

  const { phase, error } = autosave.state;
  const draftPeriod: InspectionPeriod | null =
    mode === "inherit" ? null : { start: periodStart, end: periodEnd };
  const periodDiffers = !periodEquals(draftPeriod, work.period ?? null);
  const issue = issueForPeriod(draftPeriod);
  const workToolIds = new Set(work.tool_ids ?? []);
  const sameToolSelection =
    toolIds.length === workToolIds.size && toolIds.every((id) => workToolIds.has(id));
  const toolsValid = toolsState === "using" ? toolIds.length > 0 : toolIds.length === 0;
  const dirty =
    note !== work.note ||
    periodDiffers ||
    !sameStructure(structure, workStructure) ||
    toolsState !== (work.tools_state ?? "unconfirmed") ||
    !sameToolSelection ||
    !sameValues(commonFieldValues, work.common_field_values ?? {}) ||
    !sameJudgment(judgment, work, work.criteria ?? []) ||
    phase === "unsaved";
  const blocked = !toolsValid || dirty || phase === "saving" || phase === "failed";
  const displayState: SaveState =
    phase === "saving" ? "saving" : phase === "failed" ? "failed" : dirty ? "unsaved" : "saved";
  // Completed works lock scenario lifecycle and canvas edits until reopened.
  const commandsBlocked = phase !== "saved" || work.status === "completed";
  // Completion waits for pending saves itself, so only a failed save, an
  // unsavable draft or a busy request keeps the command unavailable.
  const completionBlocked = phase === "failed" || completionBusy || !toolsValid || issue !== null;
  const failureIssues = translateApiIssues(t, error);

  const candidates = projectTools
    .filter((tool) => (tool.test_item_ids ?? []).includes(work.test_item_id))
    .sort(byNameThenVersion);

  useEffect(() => {
    onBlockedChange(blocked);
    return () => onBlockedChange(false);
  }, [blocked, onBlockedChange]);

  useUnsavedChanges(blocked);

  function issueForPeriod(period: InspectionPeriod | null): PeriodIssue | null {
    if (period === null || periodEquals(period, work.period ?? null)) return null;
    return customPeriodIssue(period.start ?? null, period.end ?? null);
  }

  function applyPeriod(next: { mode: PeriodMode; start: string | null; end: string | null }): void {
    setMode(next.mode);
    setPeriodStart(next.start);
    setPeriodEnd(next.end);
    const nextPeriod = next.mode === "inherit" ? null : { start: next.start, end: next.end };
    if (issueForPeriod(nextPeriod) !== null || periodEquals(nextPeriod, work.period ?? null)) {
      return;
    }
    scheduleSnapshot(note, structure, toolsState, toolIds, nextPeriod, judgment);
  }

  function scheduleSnapshot(
    nextNote: string,
    nextStructure: WorkStructure,
    nextState: InspectionWorkToolState,
    nextIds: string[],
    nextPeriod: InspectionPeriod | null,
    nextJudgment: WorkJudgment,
  ): void {
    const valid = nextState === "using" ? nextIds.length > 0 : nextIds.length === 0;
    if (!valid) {
      return;
    }
    // An invalid period draft stays local with its inline error until fixed.
    if (issueForPeriod(nextPeriod) !== null) {
      return;
    }
    autosave.schedule(
      buildSnapshot(
        nextNote,
        nextPeriod,
        nextStructure,
        nextState,
        nextIds,
        commonFieldValuesRef.current,
        nextJudgment,
      ),
    );
  }

  /** One canvas command becomes one undo entry; equal content is skipped. */
  function recordCanvasCommand(before: WorkStructure, after: WorkStructure): void {
    if (before === after || sameStructure(before, after)) {
      return;
    }
    historyRef.current = recordCanvasHistory(historyRef.current, { before, after });
    setHistoryTick((tick) => tick + 1);
  }

  /** Restore one snapshot and save it; restoring never records a new entry. */
  function restoreFromHistory(next: WorkStructure): void {
    updateStructure(next);
    setHistoryTick((tick) => tick + 1);
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  function undoCanvasCommand(): void {
    if (commandsBlocked) {
      return;
    }
    const step = undoCanvasHistory(historyRef.current);
    if (step === null) {
      return;
    }
    historyRef.current = step.history;
    restoreFromHistory(step.entry.before);
  }

  function redoCanvasCommand(): void {
    if (commandsBlocked) {
      return;
    }
    const step = redoCanvasHistory(historyRef.current);
    if (step === null) {
      return;
    }
    historyRef.current = step.history;
    restoreFromHistory(step.entry.after);
  }

  /** Open a typing burst; its commit later records one history entry. */
  function markTextEdit(): void {
    if (pendingTextEditRef.current === null) {
      pendingTextEditRef.current = structureRef.current;
    }
  }

  function commitTextEdit(): void {
    const before = pendingTextEditRef.current;
    pendingTextEditRef.current = null;
    if (before !== null) {
      recordCanvasCommand(before, structureRef.current);
    }
  }

  /** The one structure write path: `structureRef` is updated in the same tick,
    so a commit that edits and saves together (a draft blur) never reads the
    structure of the previous render. Pass either the new structure or a
    mutator derived from the current one; the returned value is the structure
    that was written. */
  function updateStructure(
    next: WorkStructure | ((current: WorkStructure) => WorkStructure),
  ): WorkStructure {
    const written = typeof next === "function" ? next(structureRef.current) : next;
    structureRef.current = written;
    setStructure(written);
    return written;
  }

  /** One auto-layout run: positions applied once, saved once, one undo entry.
    The canvas hands over React Flow's measured node sizes so stacking uses the
    real heights, not only the estimated constants (ticket 23). */
  async function applyAutoLayout(
    scope: AutoLayoutScope,
    nodeSizes: Record<string, CanvasSize> = {},
  ): Promise<void> {
    if (commandsBlocked) {
      return;
    }
    const before = structureRef.current;
    const positions = await layoutWorkStructure(before, scope, { nodeSizes });
    const next = applyLayoutPositions(before, positions);
    if (next === before) {
      return;
    }
    updateStructure(next);
    recordCanvasCommand(before, next);
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  /** Pause or resume new external uploads for this work (ticket 08). */
  async function toggleUploadReceiving(): Promise<void> {
    if (receivingBusy) {
      return;
    }
    setReceivingBusy(true);
    try {
      if (receivingPausedNow) {
        await resumeUploadReceiving(projectPath, work.test_item_id, work.target);
        setReceivingPaused(false);
      } else {
        await pauseUploadReceiving(projectPath, work.test_item_id, work.target);
        setReceivingPaused(true);
      }
      void queryClient.invalidateQueries({ queryKey: projectUploadJobsQueryKey(projectPath) });
    } catch (caught) {
      setCommandError(translateApiError(t, caught));
    } finally {
      setReceivingBusy(false);
    }
  }

  /** Abandoning the completion flow must not leave the work paused. */
  function resumeReceivingIfPaused(): void {
    if (!receivingPausedNow) {
      return;
    }
    setReceivingPaused(false);
    void resumeUploadReceiving(projectPath, work.test_item_id, work.target).catch(() => {
      // The destination may have been closed with the project; nothing to do.
    });
  }

  function requestCancelUploads(): void {
    setCancelUploadsError(null);
    setCancelUploadsPending(true);
  }

  /** Cancel every unfinished job fixed to this work after one confirmation. */
  async function confirmCancelUploads(): Promise<void> {
    if (cancelUploadsBusy) {
      return;
    }
    setCancelUploadsBusy(true);
    setCancelUploadsError(null);
    try {
      await cancelUploadJobs(blockingUploads, localUploadJobs, uploads, (uploadId) =>
        cancelProjectUpload(projectPath, uploadId, INSPECTOR_CANCELLED_REASON),
      );
      setAttemptBlockingUploads(null);
      setCancelUploadsPending(false);
      void queryClient.invalidateQueries({ queryKey: projectUploadJobsQueryKey(projectPath) });
    } catch (caught) {
      setCancelUploadsError(translateApiError(t, caught));
    } finally {
      setCancelUploadsBusy(false);
    }
  }

  /** One completion attempt (ticket 22): commit local edits first, then ask
    the backend, which re-validates the saved work on its own and returns
    every gap of one structured list. */
  async function completeInspection(): Promise<void> {
    if (completionBusy || locked) {
      return;
    }
    setCommandError(null);
    // 1. The focused text control commits its content on blur.
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    // 2. A failed save blocks completion until it succeeds again.
    if (autosave.state.phase === "failed") {
      setInfoMessage(t("inspectionWork.complete.saveBlocked"));
      return;
    }
    // 3. Drafts that cannot be saved would make validation use older data.
    if (!toolsValid || issue !== null) {
      return;
    }
    setCompletionBusy(true);
    try {
      await autosave.waitUntilSaved();
    } catch {
      // The save-failure alert with its retry button explains itself.
      setCompletionBusy(false);
      return;
    }
    try {
      const updated = await completeInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
      });
      applyWorkUpdate(updated);
      setAttemptBlockingUploads(null);
      resumeReceivingIfPaused();
      setInfoMessage(t("inspectionWork.complete.success"));
    } catch (caught) {
      if (caught instanceof UploadsPendingError) {
        // Uploads are not inspection problems: they stay in their own warning
        // and never change the work problem count.
        setAttemptBlockingUploads(caught.jobs);
        if (caught.jobs.length > 0) {
          setUploadWarningOpenRequest((tick) => tick + 1);
        }
      } else if (caught instanceof CompletionBlockedError) {
        setCompletionProblems(caught.problems);
        // Every blocked completion explains itself in the unified list; the
        // live flow items are already part of it.
        if (caught.problems.length > 0) {
          setWorkProblemsExpanded(true);
        }
      } else {
        setCommandError(translateApiError(t, caught));
      }
    } finally {
      setCompletionBusy(false);
    }
  }

  /** Reopening keeps every saved byte and only clears the completion lock. */
  async function reopenInspection(): Promise<void> {
    if (completionBusy) {
      return;
    }
    setCommandError(null);
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    if (autosave.state.phase === "failed") {
      setInfoMessage(t("inspectionWork.complete.saveBlocked"));
      return;
    }
    setCompletionBusy(true);
    try {
      await autosave.waitUntilSaved();
    } catch {
      setCompletionBusy(false);
      return;
    }
    try {
      const updated = await reopenInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
      });
      applyWorkUpdate(updated);
      setInfoMessage(t("inspectionWork.complete.reopenSuccess"));
    } catch (caught) {
      setCommandError(translateApiError(t, caught));
    } finally {
      setCompletionBusy(false);
    }
  }

  function applyCommonFieldValues(next: Record<string, string>): void {
    commonFieldValuesRef.current = next;
    setCommonFieldValues(next);
  }

  function fieldValueInput(scope: FieldValueScope, fieldId: string, value: string): void {
    if (scope.kind === "common") {
      applyCommonFieldValues({ ...commonFieldValuesRef.current, [fieldId]: value });
      return;
    }
    markTextEdit();
    updateStructure((current) => ({
      ...current,
      scenarios: current.scenarios.map((scenario) =>
        scenario.scenario_id === scope.scenarioId
          ? { ...scenario, field_values: { ...scenario.field_values, [fieldId]: value } }
          : scenario,
      ),
    }));
  }

  function commitFieldValues(): void {
    commitTextEdit();
    const current = structureRef.current;
    if (
      !sameStructure(current, workStructure) ||
      !sameValues(commonFieldValuesRef.current, work.common_field_values ?? {})
    ) {
      scheduleSnapshot(note, current, toolsState, toolIds, draftPeriod, judgment);
    }
  }

  async function createField(scope: FieldValueScope, name: string): Promise<string> {
    if (scope.kind === "common") {
      const updated = await createInspectionCommonField({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        name,
      });
      queryClient.setQueryData(fieldsQueryKey, updated);
      retireCompletionGaps();
      const created = updated.common_fields?.[updated.common_fields.length - 1];
      return created?.field_id ?? "";
    }
    const updated = await createInspectionScenarioField({
      path: projectPath,
      test_item_id: work.test_item_id,
      target: work.target,
      expected_revision: revisionRef.current,
      scenario_id: scope.scenarioId,
      name,
    });
    const next = adoptStructureCommand(updated);
    void queryClient.invalidateQueries({ queryKey: fieldsQueryKey });
    const scenario = next.scenarios.find((entry) => entry.scenario_id === scope.scenarioId);
    const created = Object.keys(scenario?.fields ?? {});
    return created[created.length - 1] ?? "";
  }

  /** Apply a structure command response, syncing revision and local structure. */
  function adoptStructureCommand(updated: InspectionWorkResponse): WorkStructure {
    revisionRef.current = updated.revision;
    autosave.sync(updated.revision);
    const next = normalizeWorkStructure(updated);
    recordCanvasCommand(structureRef.current, next);
    // Written synchronously: a token insert in the same tick must keep up.
    updateStructure(next);
    notifySaved(updated);
    return next;
  }

  async function renameFieldDefinition(
    scope: FieldValueScope,
    fieldId: string,
    name: string,
  ): Promise<void> {
    if (scope.kind === "common") {
      const updated = await updateInspectionCommonField({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        field_id: fieldId,
        name,
      });
      queryClient.setQueryData(fieldsQueryKey, updated);
      retireCompletionGaps();
      return;
    }
    const updated = await updateInspectionScenarioField({
      path: projectPath,
      test_item_id: work.test_item_id,
      target: work.target,
      expected_revision: revisionRef.current,
      scenario_id: scope.scenarioId,
      field_id: fieldId,
      name,
    });
    adoptStructureCommand(updated);
    void queryClient.invalidateQueries({ queryKey: fieldsQueryKey });
  }

  async function deleteFieldDefinition(scope: FieldValueScope, fieldId: string): Promise<void> {
    if (scope.kind === "common") {
      const updated = await deleteInspectionCommonField({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        field_id: fieldId,
        confirm: true,
      });
      queryClient.setQueryData(fieldsQueryKey, updated);
      retireCompletionGaps();
      if (fieldId in commonFieldValuesRef.current) {
        const next = { ...commonFieldValuesRef.current };
        delete next[fieldId];
        applyCommonFieldValues(next);
      }
      return;
    }
    const updated = await deleteInspectionScenarioField({
      path: projectPath,
      test_item_id: work.test_item_id,
      target: work.target,
      expected_revision: revisionRef.current,
      scenario_id: scope.scenarioId,
      field_id: fieldId,
      confirm: true,
    });
    adoptStructureCommand(updated);
    void queryClient.invalidateQueries({ queryKey: fieldsQueryKey });
  }

  /** The note keeps its keystrokes local and commits on blur (code review 2):
    a page-level state change per keystroke rebuilds the whole canvas, and a
    blur inside an open IME composition has to wait for compositionend. */
  function scheduleNoteValue(committed: string): void {
    if (committed !== work.note) {
      scheduleSnapshot(committed, structureRef.current, toolsState, toolIds, draftPeriod, judgment);
    }
  }

  function renameScenario(scenarioId: string, name: string): void {
    markTextEdit();
    updateStructure((current) => ({
      ...current,
      scenarios: current.scenarios.map((scenario) =>
        scenario.scenario_id === scenarioId ? { ...scenario, name } : scenario,
      ),
    }));
  }

  function commitScenarioRename(): void {
    commitTextEdit();
    const current = structureRef.current;
    if (!sameStructure(current, workStructure)) {
      scheduleSnapshot(note, current, toolsState, toolIds, draftPeriod, judgment);
    }
  }

  /** Pan, zoom and select the canvas elements of one clicked problem.

    Canvas, figure and scenario problems keep the existing canvas locate path.
    Fields switch to the fields tab and tools/judgment/period to their section
    in the other tab; the focus effect runs after that tab state commits. The
    return value tells the toolbar whether a real target was found, so a stale
    field or a missing control neither closes the popover nor switches tabs.
  */
  function locateWorkProblem(entry: InspectionWorkProblem): boolean {
    const target = workProblemTarget(entry.problem);
    if (target.kind === "canvas") {
      if (!hasCanvasTarget(structureRef.current, entry.problem)) {
        return false;
      }
      // A pending side-panel focus must not land after a canvas locate.
      problemNavigationRef.current = null;
      locateTokenRef.current += 1;
      setLocateRequest({ problem: entry.problem, token: locateTokenRef.current });
      return true;
    }
    if (target.kind === "none") {
      return false;
    }
    if (problemTargetControl(target, fieldsQuery.data) === null) {
      return false;
    }
    problemNavigationTokenRef.current += 1;
    problemNavigationRef.current = { target, token: problemNavigationTokenRef.current };
    setProblemNavigationTick((tick) => tick + 1);
    onSideTabChange(target.kind === "field" ? "fields" : "other");
    return true;
  }

  function lifecycleCommand(
    endpoint: (request: {
      path: string;
      test_item_id: string;
      target: InspectionWorkTarget;
      expected_revision: number;
      scenario_id: string;
    }) => Promise<InspectionWorkResponse>,
    scenarioId: string,
  ): void {
    void runCommand(() =>
      endpoint({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
      }),
    );
  }

  function excludeScenario(scenarioId: string): void {
    lifecycleCommand(excludeInspectionScenario, scenarioId);
  }

  function restoreScenario(scenarioId: string): void {
    lifecycleCommand(restoreInspectionScenario, scenarioId);
  }

  function reorderScenarios(scenarioIds: string[]): void {
    void runCommand(() =>
      orderInspectionScenarios({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_ids: scenarioIds,
      }),
    );
  }

  function applyWorkUpdate(updated: InspectionWorkResponse): void {
    revisionRef.current = updated.revision;
    autosave.sync(updated.revision);
    const next = normalizeWorkStructure(updated);
    recordCanvasCommand(structureRef.current, next);
    updateStructure(next);
    notifySaved(updated);
  }

  /** One saved revision reaches the query cache; a saved edit also retires
    the stale gaps of the last blocked completion attempt (ticket 22). */
  function notifySaved(updated: InspectionWorkResponse): void {
    onSaved(updated);
    retireCompletionGaps();
  }

  /** Clear every completion gap in one batch after a successful save/change.

    Live flow problems are not state: they recompute from the current
    structure, so they stay. Completion API failures never call this.
  */
  function retireCompletionGaps(): void {
    setCompletionProblems((current) => (current.length === 0 ? current : []));
  }

  function openScenarioDelete(scenarioId: string): void {
    setCommandError(null);
    setDeleteFailure(null);
    void (async () => {
      try {
        const impact = await fetchScenarioDeleteImpact(
          projectPath,
          work.test_item_id,
          work.target,
          scenarioId,
        );
        if (impact.empty) {
          await runCommand(() =>
            deleteInspectionScenario({
              path: projectPath,
              test_item_id: work.test_item_id,
              target: work.target,
              expected_revision: revisionRef.current,
              scenario_id: scenarioId,
              confirm: false,
            }),
          );
          return;
        }
        setDeleteImpact(impact);
      } catch (caught) {
        setCommandError(translateApiError(t, caught));
      }
    })();
  }

  function closeScenarioDelete(): void {
    setDeleteImpact(null);
    setDeleteFailure(null);
  }

  async function confirmScenarioDelete(): Promise<void> {
    if (deleteImpact === null || deleteSubmitting) {
      return;
    }
    setDeleteSubmitting(true);
    setDeleteFailure(null);
    try {
      const updated = await deleteInspectionScenario({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: deleteImpact.scenario_id,
        confirm: true,
      });
      applyWorkUpdate(updated);
      setDeleteImpact(null);
    } catch (caught) {
      setDeleteFailure(translateApiError(t, caught));
    } finally {
      setDeleteSubmitting(false);
    }
  }

  function deleteCommonStep(nodeId: string): void {
    const before = structureRef.current;
    const next = updateStructure((current) => ({
      ...current,
      common_steps: current.common_steps.filter((step) => step.node_id !== nodeId),
    }));
    recordCanvasCommand(before, next);
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  /** One Delete action over a multi-selection: one local structure write, one
    history entry and one auto-save snapshot (ticket 17). No per-item backend
    delete request can leave the selection half-applied. */
  function deleteCanvasSelection({ ids, skipped }: CanvasDeleteSelection): void {
    if (ids.length > 0) {
      const before = structureRef.current;
      const next = removeCanvasSelection(before, new Set(ids));
      updateStructure(next);
      recordCanvasCommand(before, next);
      scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
    }
    if (skipped > 0) {
      setInfoMessage(t("inspectionWork.canvas.deleteSelectionSkipped", { count: skipped }));
    }
  }

  async function runCommand(
    command: () => Promise<InspectionWorkResponse>,
    onSuccess?: (updated: WorkStructure) => void,
  ): Promise<void> {
    setCommandError(null);
    try {
      const updated = await command();
      applyWorkUpdate(updated);
      const next = normalizeWorkStructure(updated);
      if (onSuccess !== undefined) {
        onSuccess(next);
      }
    } catch (caught) {
      setCommandError(translateApiError(t, caught));
    }
  }

  function addScenario(): void {
    void runCommand(
      () =>
        createInspectionScenario({
          path: projectPath,
          test_item_id: work.test_item_id,
          target: work.target,
          expected_revision: revisionRef.current,
        }),
      (next) => {
        const created = next.scenarios[next.scenarios.length - 1];
        setFocusScenarioId(created === undefined ? null : created.scenario_id);
      },
    );
  }

  function addCommonStep(): void {
    void runCommand(() =>
      createInspectionCommonStep({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
      }),
    );
  }

  function addFirstStep(scenarioId: string): void {
    void runCommand(() =>
      createInspectionScenarioStep({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
      }),
    );
  }

  function editNodeText(nodeId: string, text: string): void {
    markTextEdit();
    // updateStructure writes the ref synchronously so an insert can edit and
    // commit in one tick without the commit seeing the pre-edit structure.
    updateStructure((current) => ({
      common_steps: current.common_steps.map((step) =>
        step.node_id === nodeId ? { ...step, text } : step,
      ),
      scenarios: current.scenarios.map((scenario) => ({
        ...scenario,
        nodes: scenario.nodes.map((node) => (node.node_id === nodeId ? { ...node, text } : node)),
      })),
    }));
  }

  function commitNodeText(): void {
    commitTextEdit();
    if (!sameStructure(structureRef.current, workStructure)) {
      scheduleSnapshot(note, structureRef.current, toolsState, toolIds, draftPeriod, judgment);
    }
  }

  function addNode(
    scenarioId: string,
    sourceNodeId: string,
    kind: "operation" | "decision" | "result",
    resultType: InspectionResultType | null,
    sourceOptionId: string | null,
  ): void {
    void runCommand(() =>
      createInspectionScenarioNode({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
        source_node_id: sourceNodeId,
        kind,
        result_type: resultType,
        source_option_id: sourceOptionId,
        source_handle: "right",
        target_handle: "left",
      }),
    );
  }

  /** A Delete attempt on a scenario entry stays in the frontend (ticket 18).
    The entry is not deletable, so no node-delete request is sent and the header
    explains the two real options instead of a generic validation error. */
  function blockEntryDelete(): void {
    setCommandError(null);
    setInfoMessage(t("inspectionWork.canvas.entryDeleteBlocked"));
  }

  function deleteNode(scenarioId: string, nodeId: string): void {
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
    const node = scenario?.nodes.find((entry) => entry.node_id === nodeId);
    if (scenario === undefined || node === undefined) {
      return;
    }
    if (isScenarioEntryNode(structure, nodeId)) {
      blockEntryDelete();
      return;
    }
    const affectedConnections = scenario.connections.filter(
      (connection) => connection.source_node_id === nodeId || connection.target_node_id === nodeId,
    ).length;
    const run = (): void => {
      void runCommand(() =>
        deleteInspectionScenarioNode({
          path: projectPath,
          test_item_id: work.test_item_id,
          target: work.target,
          expected_revision: revisionRef.current,
          scenario_id: scenarioId,
          node_id: nodeId,
        }),
      );
    };
    const hasContent =
      node.kind === "decision"
        ? (node.question ?? "").trim() !== "" ||
          (node.options ?? []).some((option) => option.text.trim() !== "")
        : node.text.trim() !== "";
    if (!hasContent) {
      run();
      return;
    }
    Modal.confirm({
      title: t("inspectionWork.canvas.deleteNode"),
      content: (
        <ul>
          <li>{t("inspectionWork.canvas.deleteNodeHasText")}</li>
          {affectedConnections > 0 && (
            <li>
              {t("inspectionWork.canvas.deleteNodeConnections", { count: affectedConnections })}
            </li>
          )}
        </ul>
      ),
      okText: t("inspectionWork.canvas.deleteNodeConfirm"),
      cancelText: t("inspectionWork.canvas.cancel"),
      onOk: run,
    });
  }

  function connectNode(scenarioId: string, candidate: NormalizedConnection): void {
    void runCommand(() =>
      saveInspectionScenarioConnection({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
        source_node_id: candidate.source,
        target_node_id: candidate.target,
        source_option_id: candidate.sourceOptionId,
        source_handle: candidate.sourceHandle,
        target_handle: candidate.targetHandle,
      }),
    );
  }

  function reconnectNode(
    scenarioId: string,
    connectionId: string,
    candidate: NormalizedConnection,
  ): void {
    void runCommand(() =>
      saveInspectionScenarioConnection({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
        connection_id: connectionId,
        source_node_id: candidate.source,
        target_node_id: candidate.target,
        source_option_id: candidate.sourceOptionId,
        source_handle: candidate.sourceHandle,
        target_handle: candidate.targetHandle,
      }),
    );
  }

  function deleteConnection(scenarioId: string, connectionId: string): void {
    void runCommand(() =>
      deleteInspectionScenarioConnection({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
        connection_id: connectionId,
      }),
    );
  }

  function editQuestion(nodeId: string, question: string): void {
    markTextEdit();
    // Same synchronous ref write as editNodeText: blur commits in one tick.
    updateStructure((current) => ({
      common_steps: current.common_steps,
      scenarios: current.scenarios.map((scenario) => ({
        ...scenario,
        nodes: scenario.nodes.map((node) =>
          node.node_id === nodeId ? { ...node, question } : node,
        ),
      })),
    }));
  }

  function editOptionText(nodeId: string, optionId: string, text: string): void {
    markTextEdit();
    // Same synchronous ref write as editQuestion: blur commits in one tick.
    updateStructure((current) => ({
      common_steps: current.common_steps,
      scenarios: current.scenarios.map((scenario) => ({
        ...scenario,
        nodes: scenario.nodes.map((node) =>
          node.node_id === nodeId
            ? {
                ...node,
                options: (node.options ?? []).map((option) =>
                  option.option_id === optionId ? { ...option, text } : option,
                ),
              }
            : node,
        ),
      })),
    }));
  }

  function addOption(scenarioId: string, nodeId: string): void {
    void runCommand(() =>
      addInspectionDecisionOption({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
        node_id: nodeId,
      }),
    );
  }

  function deleteOption(scenarioId: string, nodeId: string, optionId: string): void {
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
    const node = scenario?.nodes.find((entry) => entry.node_id === nodeId);
    const option = node?.options?.find((entry) => entry.option_id === optionId);
    if (scenario === undefined || node === undefined || option === undefined) {
      return;
    }
    const branchCount = scenario.connections.filter(
      (link) => link.source_node_id === nodeId && link.source_option_id === optionId,
    ).length;
    const isCurrentAnswer = scenario.answers[nodeId] === optionId;
    const run = (): void => {
      void runCommand(() =>
        deleteInspectionDecisionOption({
          path: projectPath,
          test_item_id: work.test_item_id,
          target: work.target,
          expected_revision: revisionRef.current,
          scenario_id: scenarioId,
          node_id: nodeId,
          option_id: optionId,
        }),
      );
    };
    const hasText = option.text.trim() !== "";
    if (!hasText && branchCount === 0 && !isCurrentAnswer) {
      run();
      return;
    }
    Modal.confirm({
      title: t("inspectionWork.canvas.deleteOptionTitle"),
      content: (
        <ul>
          {hasText && <li>{t("inspectionWork.canvas.deleteOptionHasText")}</li>}
          {branchCount > 0 && (
            <li>{t("inspectionWork.canvas.deleteOptionBranches", { count: branchCount })}</li>
          )}
          {isCurrentAnswer && <li>{t("inspectionWork.canvas.deleteOptionAnswer")}</li>}
        </ul>
      ),
      okText: t("inspectionWork.canvas.deleteOptionConfirm"),
      cancelText: t("inspectionWork.canvas.cancel"),
      onOk: run,
    });
  }

  function reorderOption(
    scenarioId: string,
    nodeId: string,
    fromIndex: number,
    toIndex: number,
  ): void {
    const before = structureRef.current;
    const next = updateStructure((current) => ({
      common_steps: current.common_steps,
      scenarios: current.scenarios.map((scenario) =>
        scenario.scenario_id === scenarioId
          ? {
              ...scenario,
              nodes: scenario.nodes.map((node) =>
                node.node_id === nodeId
                  ? { ...node, options: moveItem(node.options ?? [], fromIndex, toIndex) }
                  : node,
              ),
            }
          : scenario,
      ),
    }));
    recordCanvasCommand(before, next);
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  /** Switch the single active path only after local edits are safely saved. */
  async function answerDecision(
    scenarioId: string,
    nodeId: string,
    optionId: string,
  ): Promise<void> {
    if (answerInFlightRef.current) {
      return;
    }
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
    const previous = scenario?.answers[nodeId] ?? null;
    if (previous === optionId) {
      return;
    }
    answerInFlightRef.current = true;
    setCommandError(null);
    try {
      // A failing pending save surfaces its own error; leaving both the saved
      // answer and the drawn path untouched is exactly the required behaviour.
      await autosave.waitUntilSaved();
    } catch {
      answerInFlightRef.current = false;
      return;
    }
    try {
      const before = structureRef.current;
      const updated = await answerInspectionDecision({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: scenarioId,
        node_id: nodeId,
        option_id: optionId,
      });
      revisionRef.current = updated.revision;
      autosave.sync(updated.revision);
      notifySaved(updated);
      const serverStructure = normalizeWorkStructure(updated);
      if (sameStructure(structureRef.current, before)) {
        recordCanvasCommand(before, serverStructure);
        updateStructure(serverStructure);
      } else {
        const merged = mergeScenarioAnswers(structureRef.current, serverStructure, scenarioId);
        recordCanvasCommand(before, merged);
        updateStructure(merged);
      }
      if (previous !== null) {
        setInfoMessage(t("inspectionWork.canvas.pathSwitchHint"));
      }
    } catch (caught) {
      setCommandError(
        `${t("inspectionWork.canvas.answerSaveFailed")}：${translateApiError(t, caught)}`,
      );
    } finally {
      answerInFlightRef.current = false;
    }
  }

  /** Pure position update for one node; returns the input when unchanged. */
  function nodeMoved(
    source: WorkStructure,
    nodeId: string,
    position: CanvasPoint,
    scenarioId: string | null,
  ): WorkStructure {
    const current =
      scenarioId === null
        ? source.common_steps.find((step) => step.node_id === nodeId)?.position
        : source.scenarios
            .find((scenario) => scenario.scenario_id === scenarioId)
            ?.nodes.find((node) => node.node_id === nodeId)?.position;
    if (
      current !== undefined &&
      current !== null &&
      current.x === position.x &&
      current.y === position.y
    ) {
      return source;
    }
    return {
      common_steps:
        scenarioId === null
          ? source.common_steps.map((step) =>
              step.node_id === nodeId ? { ...step, position } : step,
            )
          : source.common_steps,
      scenarios:
        scenarioId === null
          ? source.scenarios
          : source.scenarios.map((scenario) =>
              scenario.scenario_id === scenarioId
                ? {
                    ...scenario,
                    nodes: scenario.nodes.map((node) =>
                      node.node_id === nodeId ? { ...node, position } : node,
                    ),
                  }
                : scenario,
            ),
    };
  }

  /** Pure width update for one node; returns the input when unchanged. */
  function nodeResized(source: WorkStructure, nodeId: string, width: number): WorkStructure {
    let changed = false;
    const rewrite = (node: InspectionCanvasNode): InspectionCanvasNode => {
      if (node.node_id !== nodeId || node.width === width) {
        return node;
      }
      changed = true;
      return { ...node, width };
    };
    const commonSteps = source.common_steps.map(rewrite);
    const scenarios = source.scenarios.map((scenario) => {
      let scenarioChanged = false;
      const nodes = scenario.nodes.map((node) => {
        const next = rewrite(node);
        if (next !== node) {
          scenarioChanged = true;
        }
        return next;
      });
      return scenarioChanged ? { ...scenario, nodes } : scenario;
    });
    return changed ? { common_steps: commonSteps, scenarios } : source;
  }

  /** One released resize: one save, one undo entry. */
  function resizeNode(nodeId: string, width: number): void {
    const before = structureRef.current;
    const next = nodeResized(before, nodeId, width);
    if (next === before) {
      return;
    }
    recordCanvasCommand(before, next);
    updateStructure(next);
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  /** One drag gesture, however many nodes it moved: one save, one undo entry. */
  function moveNodes(moves: readonly CanvasNodeMove[]): void {
    if (moves.length === 0) {
      return;
    }
    const before = structureRef.current;
    let next = before;
    for (const move of moves) {
      next = nodeMoved(next, move.nodeId, move.position, move.scenarioId);
    }
    if (next === before) {
      return;
    }
    recordCanvasCommand(before, next);
    updateStructure(next);
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  /** Rewrite one node's figure groups in place and return the new structure. */
  function updateFigureGroupsIn(
    base: WorkStructure,
    target: FigureTarget,
    update: (groups: InspectionFigureGroup[]) => InspectionFigureGroup[],
  ): WorkStructure {
    const rewriteNode = (node: InspectionCanvasNode): InspectionCanvasNode =>
      node.node_id === target.nodeId
        ? { ...node, figure_groups: update(node.figure_groups ?? []) }
        : node;
    const next: WorkStructure = {
      common_steps:
        target.scenarioId === null ? base.common_steps.map(rewriteNode) : base.common_steps,
      scenarios:
        target.scenarioId === null
          ? base.scenarios
          : base.scenarios.map((scenario) =>
              scenario.scenario_id === target.scenarioId
                ? { ...scenario, nodes: scenario.nodes.map(rewriteNode) }
                : scenario,
            ),
    };
    return next;
  }

  function updateFigureGroups(
    target: FigureTarget,
    update: (groups: InspectionFigureGroup[]) => InspectionFigureGroup[],
  ): WorkStructure {
    return updateStructure(updateFigureGroupsIn(structureRef.current, target, update));
  }

  /** 圖片編輯器的工作副本：只改寫編輯器自己的結構，不動畫布狀態。 */
  function updateEditorFigureGroups(
    target: FigureTarget,
    update: (groups: InspectionFigureGroup[]) => InspectionFigureGroup[],
  ): WorkStructure {
    const next = updateFigureGroupsIn(
      imageEditorStructureRef.current ?? structureRef.current,
      target,
      update,
    );
    imageEditorStructureRef.current = next;
    return next;
  }

  function scheduleFigureSnapshot(next: WorkStructure): void {
    scheduleSnapshot(note, next, toolsState, toolIds, draftPeriod, judgment);
  }

  function figureCaptionInput(target: FigureTarget, groupId: string, caption: string): void {
    updateFigureGroups(target, (groups) =>
      groups.map((group) => (group.group_id === groupId ? { ...group, caption } : group)),
    );
  }

  function figureCaptionCommit(): void {
    if (!sameStructure(structureRef.current, workStructure)) {
      scheduleFigureSnapshot(structureRef.current);
    }
  }

  function figureLayoutChange(
    target: FigureTarget,
    groupId: string,
    layout: "single" | "double",
  ): void {
    const next = updateFigureGroups(target, (groups) =>
      groups.map((group) => (group.group_id === groupId ? { ...group, layout } : group)),
    );
    scheduleFigureSnapshot(next);
  }

  function moveFigureGroup(target: FigureTarget, groupId: string, direction: -1 | 1): void {
    const next = updateFigureGroups(target, (groups) => {
      const index = groups.findIndex((group) => group.group_id === groupId);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= groups.length) {
        return groups;
      }
      const reordered = [...groups];
      const moved = reordered[index];
      const other = reordered[swap];
      if (moved === undefined || other === undefined) {
        return groups;
      }
      reordered[index] = other;
      reordered[swap] = moved;
      return reordered;
    });
    scheduleFigureSnapshot(next);
  }

  function addFigureGroup(target: FigureTarget): void {
    void runCommand(() =>
      createInspectionFigureGroup({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: revisionRef.current,
        scenario_id: target.scenarioId,
        node_id: target.nodeId,
      }),
    );
  }

  function deleteFigureGroup(target: FigureTarget, groupId: string): void {
    void (async () => {
      setCommandError(null);
      try {
        const updated = await deleteInspectionFigureGroup({
          path: projectPath,
          test_item_id: work.test_item_id,
          target: work.target,
          expected_revision: revisionRef.current,
          scenario_id: target.scenarioId,
          node_id: target.nodeId,
          group_id: groupId,
        });
        applyWorkUpdate(updated);
        void queryClient.invalidateQueries({ queryKey: materialsQueryKey });
      } catch (caught) {
        setCommandError(describeCommandError(caught));
      }
    })();
  }

  function addFigureUsage(target: FigureTarget, groupId: string, materialId: string): void {
    void (async () => {
      try {
        await autosave.waitUntilSaved();
      } catch {
        // The save state already shows why local edits are not safe to leave.
        return;
      }
      await runCommand(
        () =>
          createInspectionFigureUsage({
            path: projectPath,
            test_item_id: work.test_item_id,
            target: work.target,
            expected_revision: revisionRef.current,
            scenario_id: target.scenarioId,
            node_id: target.nodeId,
            group_id: groupId,
            material_id: materialId,
          }),
        () => {
          void queryClient.invalidateQueries({ queryKey: materialsQueryKey });
        },
      );
    })();
  }

  function removeFigureUsage(_target: FigureTarget, usageId: string): void {
    void runCommand(
      () =>
        deleteInspectionFigureUsage({
          path: projectPath,
          test_item_id: work.test_item_id,
          target: work.target,
          expected_revision: revisionRef.current,
          usage_id: usageId,
        }),
      () => {
        void queryClient.invalidateQueries({ queryKey: materialsQueryKey });
      },
    );
  }

  function reorderFigureUsage(
    target: FigureTarget,
    groupId: string,
    usageId: string,
    direction: -1 | 1,
  ): void {
    const next = updateFigureGroups(target, (groups) =>
      groups.map((group) => {
        if (group.group_id !== groupId) {
          return group;
        }
        const usages = group.usages ?? [];
        const index = usages.findIndex((usage) => usage.usage_id === usageId);
        const swap = index + direction;
        if (index < 0 || swap < 0 || swap >= usages.length) {
          return group;
        }
        const reordered = [...usages];
        const moved = reordered[index];
        const other = reordered[swap];
        if (moved === undefined || other === undefined) {
          return group;
        }
        reordered[index] = other;
        reordered[swap] = moved;
        return { ...group, usages: reordered };
      }),
    );
    scheduleFigureSnapshot(next);
  }

  /** Move one usage position to another group of the same work, keeping its
    identity so any future edit state travels with the picture. */
  function moveFigureUsage(usageId: string, destination: FigureTarget, groupId: string): void {
    const current = structureRef.current;
    const holder: { usage: InspectionFigureUsage | null } = { usage: null };
    let inserted = false;
    const stripNode = (node: InspectionCanvasNode): InspectionCanvasNode => {
      let found = false;
      const groups = (node.figure_groups ?? []).map((group) => {
        const usages = group.usages ?? [];
        const index = usages.findIndex((usage) => usage.usage_id === usageId);
        if (index < 0) {
          return group;
        }
        found = true;
        holder.usage = usages[index] ?? null;
        return { ...group, usages: usages.filter((_, position) => position !== index) };
      });
      return found ? { ...node, figure_groups: groups } : node;
    };
    const stripped: WorkStructure = {
      common_steps: current.common_steps.map(stripNode),
      scenarios: current.scenarios.map((scenario) => ({
        ...scenario,
        nodes: scenario.nodes.map(stripNode),
      })),
    };
    if (holder.usage === null) {
      return;
    }
    const usage = holder.usage;
    const insertNode = (node: InspectionCanvasNode): InspectionCanvasNode => {
      if (node.node_id !== destination.nodeId) {
        return node;
      }
      const groups = (node.figure_groups ?? []).map((group) =>
        group.group_id === groupId ? { ...group, usages: [...(group.usages ?? []), usage] } : group,
      );
      if (!groups.some((group) => group.group_id === groupId)) {
        return node;
      }
      inserted = true;
      return { ...node, figure_groups: groups };
    };
    const next: WorkStructure = {
      common_steps: stripped.common_steps.map(insertNode),
      scenarios: stripped.scenarios.map((scenario) => ({
        ...scenario,
        nodes: scenario.nodes.map(insertNode),
      })),
    };
    if (!inserted) {
      return;
    }
    updateStructure(next);
    scheduleFigureSnapshot(next);
  }

  /** Clipboard paste: store the PNG as a photo first, then link it (ticket 17). */
  function pasteFigureUsage(target: FigureTarget, groupId: string, file: File): void {
    void (async () => {
      setCommandError(null);
      try {
        await autosave.waitUntilSaved();
      } catch {
        return;
      }
      let png: File;
      try {
        png = file.type === "image/png" ? file : await convertClipboardToPng(file);
      } catch {
        setCommandError(t("inspectionWork.figures.pasteConvertFailed"));
        return;
      }
      let materialId: string;
      try {
        const record = await uploadInspectionMaterialFile({
          path: projectPath,
          testItemId: work.test_item_id,
          target: work.target,
          file: png,
        });
        materialId = record.material_id;
      } catch (caught) {
        setCommandError(describeCommandError(caught));
        return;
      }
      await runCommand(
        () =>
          createInspectionFigureUsage({
            path: projectPath,
            test_item_id: work.test_item_id,
            target: work.target,
            expected_revision: revisionRef.current,
            scenario_id: target.scenarioId,
            node_id: target.nodeId,
            group_id: groupId,
            material_id: materialId,
          }),
        () => {
          void queryClient.invalidateQueries({ queryKey: materialsQueryKey });
        },
      );
    })();
  }

  function describeCommandError(caught: unknown): string {
    const issues = translateApiIssues(t, caught);
    return issues.length > 0
      ? `${translateApiError(t, caught)}：${issues.join("；")}`
      : translateApiError(t, caught);
  }

  /** One usage opened in the non-destructive image editor (ticket 18).

    The captured usage keeps only identity plus the edit state stored at open
    time: the editor owns the working copy while it is open, and every commit
    rewrites just this usage inside the structure before the snapshot is
    scheduled, so the same photo in another usage keeps its own state.
  */
  const [imageEdit, setImageEdit] = useState<{
    target: FigureTarget;
    groupId: string;
    usage: InspectionFigureUsage;
  } | null>(null);

  function editFigureUsage(
    target: FigureTarget,
    groupId: string,
    usage: InspectionFigureUsage,
  ): void {
    // 凍結期間的編輯只改寫這份工作副本，畫布結構保持開啟時的內容。
    imageEditorOpenRef.current = true;
    imageEditorStructureRef.current = structureRef.current;
    queuedSavedWorkRef.current = null;
    setImageEdit({ target, groupId, usage });
  }

  /** Persist one committed edit state of the open usage through autosave. */
  function commitImageEdit(edit: EditState): void {
    if (imageEdit === null) {
      return;
    }
    const { target, groupId, usage } = imageEdit;
    const next = updateEditorFigureGroups(target, (groups) =>
      groups.map((group) =>
        group.group_id === groupId
          ? {
              ...group,
              usages: (group.usages ?? []).map((entry) =>
                entry.usage_id === usage.usage_id ? { ...entry, edit } : entry,
              ),
            }
          : group,
      ),
    );
    scheduleFigureSnapshot(next);
  }

  /** Closing waits for the last scheduled save; a failure keeps the editor
    open with its local state and the retry affordance instead of dropping
    the unsaved edit. On success the frozen canvas takes the latest saved
    result once, then the outer cache is notified once. */
  async function closeImageEditor(): Promise<boolean> {
    if (autosave.state.phase === "failed") {
      return false;
    }
    try {
      await autosave.waitUntilSaved();
    } catch {
      return false;
    }
    const queued = queuedSavedWorkRef.current;
    // 只套用最後一次成功存檔；較舊的回應已被後續存檔覆蓋，版本若被其他
    // 指令推進也不套用。
    const applicable = queued !== null && queued.revision === revisionRef.current ? queued : null;
    if (applicable !== null) {
      updateStructure(applicable.structure);
      applyCommonFieldValues(applicable.commonFieldValues);
    }
    imageEditorOpenRef.current = false;
    imageEditorStructureRef.current = null;
    queuedSavedWorkRef.current = null;
    setImageEdit(null);
    if (applicable !== null) {
      notifySaved(applicable.work);
    }
    return true;
  }

  const materialById = new Map(
    (materialsQuery.data?.photos ?? []).map((entry) => [entry.material_id, entry]),
  );
  const figureActions: FigureActions = {
    contentUrl: (materialId) =>
      inspectionMaterialContentUrl(
        projectPath,
        work.test_item_id,
        work.target,
        materialId,
        materialById.get(materialId)?.content_version ?? null,
      ),
    thumbnailUrl: (materialId) =>
      inspectionMaterialContentUrl(
        projectPath,
        work.test_item_id,
        work.target,
        materialId,
        materialById.get(materialId)?.content_version ?? null,
        "thumb",
      ),
    materialName: (materialId) => materialById.get(materialId)?.display_name ?? materialId,
    blocked: commandsBlocked,
    onAddGroup: addFigureGroup,
    onDeleteGroup: deleteFigureGroup,
    onCaptionInput: figureCaptionInput,
    onCaptionCommit: figureCaptionCommit,
    onLayoutChange: figureLayoutChange,
    onMoveGroup: moveFigureGroup,
    onAddUsage: addFigureUsage,
    onRemoveUsage: removeFigureUsage,
    onReorderUsage: reorderFigureUsage,
    onMoveUsage: moveFigureUsage,
    onPasteUsage: pasteFigureUsage,
    onEditUsage: editFigureUsage,
  };

  const fieldErrors: Record<string, string> = {};
  const deleteUsages = deleteImpact?.material_usages ?? [];
  if (phase === "failed" && error instanceof ApiRequestError) {
    for (const issue of error.issues) {
      if (issue.field_path !== undefined && issue.field_path !== null) {
        fieldErrors[issue.field_path] = t(issue.message_key, issue.params ?? {});
      }
    }
  }

  function handleStateChange(next: InspectionWorkToolState): void {
    if (next === toolsState) {
      return;
    }
    if (next === "using") {
      setToolsState("using");
      if (toolIds.length > 0) {
        scheduleSnapshot(note, structure, "using", toolIds, draftPeriod, judgment);
      }
      return;
    }
    // 未確認與 N/A 都清空工具選擇。
    setToolsState(next);
    setToolIds([]);
    scheduleSnapshot(note, structure, next, [], draftPeriod, judgment);
  }

  function handleToolToggle(next: string[]): void {
    setToolIds(next);
    if (toolsState === "using" && next.length > 0) {
      scheduleSnapshot(note, structure, "using", next, draftPeriod, judgment);
    }
  }

  const scenarioFieldValues: Record<string, Record<string, string>> = {};
  for (const scenario of structure.scenarios) {
    scenarioFieldValues[scenario.scenario_id] = scenario.field_values;
  }

  const criteria = work.criteria ?? [];
  const criteriaLogic = work.criteria_logic ?? "AND";
  const workingResult = computeWorkingResult(criteria, criteriaLogic, judgment);
  const missingItems = judgmentMissing(criteria, criteriaLogic, judgment, structure.scenarios);

  function scenarioLabelOf(scenarioId: string): string {
    const scenario = structure.scenarios.find((entry) => entry.scenario_id === scenarioId);
    const name = scenario?.name.trim() ?? "";
    return name === "" ? t("inspectionWork.canvas.unnamedScenario") : name;
  }

  function formatMissing(item: JudgmentMissing): string {
    switch (item.kind) {
      case "no_scenario":
        return t("inspectionWork.judgment.naScenarioRequired");
      case "unchecked_conditions":
        return t("inspectionWork.judgment.missingConditions", { count: item.count });
      case "scenario_pending":
        return t("inspectionWork.judgment.naScenarioPathIncomplete", {
          name: scenarioLabelOf(item.scenarioId),
        });
      case "scenario_other_result":
        return item.resultType === "fail"
          ? t("inspectionWork.judgment.naScenarioResultFail", {
              name: scenarioLabelOf(item.scenarioId),
            })
          : t("inspectionWork.judgment.naScenarioResultPass", {
              name: scenarioLabelOf(item.scenarioId),
            });
      case "scenario_blank":
        return t("inspectionWork.judgment.naScenarioResultBlank", {
          name: scenarioLabelOf(item.scenarioId),
        });
      case "single_mismatch":
        return t("inspectionWork.judgment.singleScenarioMismatch");
    }
  }

  const missingTexts = missingItems.map(formatMissing);
  // 最終作業結果節點只列尚未到達不適用的原因；條件是否成立由判定區顯示。
  const canvasMissing = judgment.notApplicable ? missingTexts : [];

  function handleConditionToggle(checked: (string | number | boolean)[]): void {
    const selected = new Set(checked.map(String));
    const conditionValues: Record<string, boolean> = {};
    criteria.forEach((_, index) => {
      conditionValues[String(index)] = selected.has(String(index));
    });
    const nextJudgment: WorkJudgment = {
      conditionValues,
      notApplicable: judgment.notApplicable,
    };
    setJudgment(nextJudgment);
    scheduleSnapshot(note, structure, toolsState, toolIds, draftPeriod, nextJudgment);
  }

  function handleNotApplicableToggle(checked: boolean): void {
    const nextJudgment: WorkJudgment = {
      conditionValues: judgment.conditionValues,
      notApplicable: checked,
    };
    setJudgment(nextJudgment);
    scheduleSnapshot(note, structure, toolsState, toolIds, draftPeriod, nextJudgment);
  }

  /** APG tabs：左右鍵循環、Home/End 跳到第一／最後一顆，選取與焦點一起移動。 */
  function handleSideTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number): void {
    let nextIndex = index;
    switch (event.key) {
      case "ArrowLeft":
        nextIndex = (index - 1 + SIDE_TABS.length) % SIDE_TABS.length;
        break;
      case "ArrowRight":
        nextIndex = (index + 1) % SIDE_TABS.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = SIDE_TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = SIDE_TABS[nextIndex];
    if (next === undefined) {
      return;
    }
    onSideTabChange(next.id);
    document.getElementById(sideTabId(next.id))?.focus();
  }

  // 儲存狀態與複製流程入口固定在頁首控制列；欄位管理已移到右欄第三顆頁籤。
  /** 頁首「更多」：只剩低頻的複製流程；沒有複製來源時整個選單不出現。 */
  const headerMenuItems: MenuProps["items"] =
    copyControl === undefined
      ? []
      : [{ key: "copy", label: t("inspectionWork.copy.open"), disabled: copyControl.disabled }];

  const headerControls = (
    <>
      <Tag
        color={saveStateTagColor(displayState)}
        title={t("inspectionWork.revisionHint", { revision: work.revision })}
      >
        {t(`inspectionWork.saveState.${displayState}`)}
      </Tag>
      {headerMenuItems.length > 0 && (
        <Dropdown
          trigger={["click"]}
          menu={{
            items: headerMenuItems,
            onClick: ({ key }) => {
              if (key === "copy") copyControl?.open();
            },
          }}
        >
          <Button aria-label={t("inspectionWork.headerMoreLabel")}>
            {t("inspectionWork.headerMore")}
          </Button>
        </Dropdown>
      )}
    </>
  );

  // 畫布層級的資訊與錯誤訊息：顯示在作業頁首的全寬緊湊列，不再佔用畫布底部
  // 而被浮動工具列遮住（票 16）。沿用既有 Alert 語意與 i18n 文字。
  const headerMessages = (
    <>
      {infoMessage !== null && (
        <Alert
          type="info"
          message={infoMessage}
          showIcon
          closable
          onClose={() => setInfoMessage(null)}
        />
      )}
      {commandError !== null && (
        <Alert
          type="error"
          message={commandError}
          showIcon
          closable
          onClose={() => setCommandError(null)}
        />
      )}
    </>
  );

  return (
    <div className="inspection-work-editor">
      {controlsHost !== null ? createPortal(headerControls, controlsHost) : headerControls}
      {messagesHost !== null ? createPortal(headerMessages, messagesHost) : null}
      {phase === "failed" && error !== null && (
        <Alert
          type="error"
          message={translateApiError(t, error)}
          description={
            failureIssues.length > 0 ? (
              <ul>
                {failureIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            ) : undefined
          }
          showIcon
          action={
            <Button size="small" onClick={() => autosave.retry()}>
              {t("inspectionWork.retrySave")}
            </Button>
          }
        />
      )}
      <InspectionWorkCanvas
        structure={structure}
        testItemId={work.test_item_id}
        fieldErrors={fieldErrors}
        commandsBlocked={commandsBlocked}
        focusScenarioId={focusScenarioId}
        flowProblems={flowProblems}
        workProblems={workProblems}
        fields={fieldsQuery.data}
        workProblemsExpanded={workProblemsExpanded}
        onToggleWorkProblems={() => setWorkProblemsExpanded((open) => !open)}
        onLocateWorkProblem={locateWorkProblem}
        locateRequest={locateRequest}
        commonFields={fieldsQuery.data?.common_fields ?? []}
        commonFieldValues={commonFieldValues}
        figureActions={figureActions}
        judgment={{ result: workingResult, missing: canvasMissing }}
        onFieldValueInput={fieldValueInput}
        onFieldValueCommit={commitFieldValues}
        onCreateField={createField}
        onAddScenario={addScenario}
        onRenameScenario={renameScenario}
        onCommitScenarioRename={commitScenarioRename}
        onExcludeScenario={excludeScenario}
        onRestoreScenario={restoreScenario}
        onDeleteScenario={openScenarioDelete}
        onReorderScenarios={reorderScenarios}
        onAddCommonStep={addCommonStep}
        onDeleteCommonStep={deleteCommonStep}
        onAddFirstStep={addFirstStep}
        onEditText={editNodeText}
        onCommitText={commitNodeText}
        onAddNode={addNode}
        onEditQuestion={editQuestion}
        onEditOption={editOptionText}
        onAddOption={addOption}
        onDeleteOption={deleteOption}
        onReorderOption={reorderOption}
        onAnswer={(scenarioId, nodeId, optionId) => {
          void answerDecision(scenarioId, nodeId, optionId);
        }}
        onDeleteNode={deleteNode}
        onConnect={connectNode}
        onReconnect={reconnectNode}
        onDeleteConnection={deleteConnection}
        onDeleteSelection={deleteCanvasSelection}
        onEntryDeleteBlocked={blockEntryDelete}
        onMoveNodes={moveNodes}
        onResizeNode={resizeNode}
        canUndo={canUndoCanvasHistory(historyRef.current)}
        canRedo={canRedoCanvasHistory(historyRef.current)}
        onUndo={undoCanvasCommand}
        onRedo={redoCanvasCommand}
        onAutoLayout={(scope, nodeSizes) => void applyAutoLayout(scope, nodeSizes)}
        onCompleteInspection={completeInspection}
        completionBlocked={completionBlocked}
        locked={locked}
        onReopenInspection={() => void reopenInspection()}
        uploadWarning={{
          jobs: blockingUploads,
          paused: receivingPausedNow,
          openRequest: uploadWarningOpenRequest,
          onOpenCenter: () => {
            // The centre is the place to act; its own polling becomes the
            // source of truth for what is still unfinished.
            setAttemptBlockingUploads(null);
            requestOpenUploadCenter();
          },
          onTogglePause: () => void toggleUploadReceiving(),
          onCancelAll: requestCancelUploads,
          onDismiss: resumeReceivingIfPaused,
        }}
      />
      <Modal
        open={cancelUploadsPending}
        title={t("inspectionWork.uploadWarning.cancelTitle")}
        okText={t("inspectionWork.uploadWarning.cancelConfirm")}
        cancelText={t("inspectionWork.uploadWarning.cancelKeep")}
        okButtonProps={{ danger: true, autoInsertSpace: false }}
        cancelButtonProps={{ autoInsertSpace: false }}
        confirmLoading={cancelUploadsBusy}
        onOk={() => void confirmCancelUploads()}
        onCancel={() => setCancelUploadsPending(false)}
      >
        <p>{t("inspectionWork.uploadWarning.cancelBody", { count: blockingUploads.length })}</p>
        {cancelUploadsError !== null && (
          <Alert type="error" message={cancelUploadsError} showIcon />
        )}
      </Modal>
      {imageEdit !== null && (
        <InspectionImageEditor
          key={imageEdit.usage.usage_id}
          name={figureActions.materialName(imageEdit.usage.material_id)}
          contentUrl={figureActions.contentUrl(imageEdit.usage.material_id)}
          initialEdit={imageEdit.usage.edit ?? null}
          saveState={displayState}
          onCommit={commitImageEdit}
          onRetrySave={() => autosave.retry()}
          onClose={closeImageEditor}
        />
      )}
      {deleteImpact !== null && (
        <Modal
          open
          title={t("inspectionWork.canvas.deleteScenarioTitle")}
          okText={t("inspectionWork.canvas.deleteScenarioConfirm")}
          cancelText={t("inspectionWork.canvas.deleteScenarioCancel")}
          okButtonProps={{
            danger: true,
            autoInsertSpace: false,
            loading: deleteSubmitting,
          }}
          cancelButtonProps={{ autoInsertSpace: false, disabled: deleteSubmitting }}
          onOk={() => void confirmScenarioDelete()}
          onCancel={closeScenarioDelete}
        >
          <p>
            {t("inspectionWork.canvas.deleteScenarioLead", {
              name: deleteImpact.name,
            })}
          </p>
          <ul>
            <li>{t("inspectionWork.canvas.impactNodes", { count: deleteImpact.node_count })}</li>
            <li>
              {t("inspectionWork.canvas.impactConnections", {
                count: deleteImpact.connection_count,
              })}
            </li>
            <li>
              {t("inspectionWork.canvas.impactResults", { count: deleteImpact.result_count })}
            </li>
            <li>
              {t("inspectionWork.canvas.impactFields", { count: deleteImpact.field_value_count })}
            </li>
            <li>
              {t("inspectionWork.canvas.impactAnswers", { count: deleteImpact.answer_count })}
            </li>
            <li>
              {t("inspectionWork.canvas.impactFigureGroups", {
                count: deleteImpact.figure_group_count,
              })}
            </li>
            <li>
              {t("inspectionWork.canvas.impactMaterials", {
                count: deleteUsages.reduce((total, usage) => total + usage.usage_count, 0),
              })}
            </li>
          </ul>
          {deleteUsages.length > 0 && (
            <ul>
              {deleteUsages.map((usage) => (
                <li key={usage.material_id}>
                  {t("inspectionWork.canvas.materialUsageRow", {
                    name: usage.display_name,
                    count: usage.usage_count,
                  })}
                </li>
              ))}
            </ul>
          )}
          <p>{t("inspectionWork.canvas.deleteScenarioMaterialsNote")}</p>
          {deleteFailure !== null && <Alert type="error" message={deleteFailure} showIcon />}
        </Modal>
      )}
      {sideHost !== null &&
        createPortal(
          <>
            <div
              className="material-panel-tabs"
              role="tablist"
              aria-label={t("inspectionWork.sidePanelTabs")}
            >
              {SIDE_TABS.map((tab, index) => (
                <button
                  key={tab.id}
                  id={sideTabId(tab.id)}
                  type="button"
                  role="tab"
                  aria-selected={sideTab === tab.id}
                  aria-controls={sideTabPanelId(tab.id)}
                  tabIndex={sideTab === tab.id ? 0 : -1}
                  onClick={() => onSideTabChange(tab.id)}
                  onKeyDown={(event) => handleSideTabKeyDown(event, index)}
                >
                  {t(tab.labelKey)}
                </button>
              ))}
            </div>
            <div
              className="material-panel-tabpanel"
              role="tabpanel"
              id={sideTabPanelId("other")}
              aria-labelledby={sideTabId("other")}
              hidden={sideTab !== "other"}
            >
              <section
                id="inspection-work-tools"
                data-section="tools"
                aria-label={t("inspectionWork.tools.areaLabel")}
              >
                <h4>{t("inspectionWork.tools.title")}</h4>
                <div
                  id="inspection-work-tools-control"
                  data-section-control="tools"
                  role="group"
                  aria-label={t("inspectionWork.tools.stateLabel")}
                >
                  <Radio.Group
                    name="work-tools-state"
                    value={toolsState}
                    disabled={locked}
                    onChange={(event) =>
                      handleStateChange(event.target.value as InspectionWorkToolState)
                    }
                    options={[
                      { value: "unconfirmed", label: t("inspectionWork.tools.states.unconfirmed") },
                      { value: "using", label: t("inspectionWork.tools.states.using") },
                      { value: "na", label: t("inspectionWork.tools.states.na") },
                    ]}
                  />
                </div>
                {toolsState === "using" && (
                  <div>
                    {toolsLoadFailed ? (
                      <Alert type="error" message={t("inspectionWork.tools.loadFailed")} showIcon />
                    ) : candidates.length === 0 ? (
                      <p role="alert">{t("inspectionWork.tools.noCandidates")}</p>
                    ) : (
                      <Checkbox.Group
                        aria-label={t("inspectionWork.tools.candidatesLabel")}
                        value={toolIds}
                        disabled={locked}
                        onChange={(checked) => handleToolToggle(checked as string[])}
                        options={candidates.map((tool) => ({
                          value: tool.tool_id,
                          label: `${tool.name}／${tool.version}`,
                        }))}
                      />
                    )}
                    {toolIds.length === 0 && (
                      <p role="alert">{t("inspectionWork.tools.usingRequiresOne")}</p>
                    )}
                  </div>
                )}
                {toolsState === "na" && <p>{t("inspectionWork.tools.naHint")}</p>}
                {toolsState === "unconfirmed" && <p>{t("inspectionWork.tools.unconfirmedHint")}</p>}
              </section>
              <section
                id="inspection-work-judgment"
                data-section="judgment"
                aria-label={t("inspectionWork.judgment.areaLabel")}
              >
                <h4>{t("inspectionWork.judgment.title")}</h4>
                <div>
                  <Checkbox
                    checked={judgment.notApplicable}
                    disabled={locked}
                    data-section-control="judgment-na"
                    onChange={(event) => handleNotApplicableToggle(event.target.checked)}
                  >
                    {t("inspectionWork.judgment.notApplicable")}
                  </Checkbox>
                </div>
                <div
                  data-section-control="judgment"
                  role="group"
                  aria-label={t("inspectionWork.judgment.conditionsLabel")}
                >
                  {criteria.length === 0 ? (
                    <p>{t("inspectionWork.judgment.noCriteria")}</p>
                  ) : (
                    <Checkbox.Group
                      value={criteria
                        .map((_, index) => String(index))
                        .filter((key) => judgment.conditionValues[key] === true)}
                      onChange={(checked) =>
                        handleConditionToggle(checked as (string | number | boolean)[])
                      }
                      disabled={locked || judgment.notApplicable}
                      options={criteria.map((criterion, index) => ({
                        value: String(index),
                        label: criterion,
                      }))}
                    />
                  )}
                </div>
                {judgment.notApplicable && <p>{t("inspectionWork.judgment.naHint")}</p>}
                {missingTexts.length > 0 && (
                  <ul>
                    {missingTexts.map((reason, index) => (
                      <li key={`${index}-${reason}`}>{reason}</li>
                    ))}
                  </ul>
                )}
                <p>
                  {t("inspectionWork.judgment.resultLabel")}：
                  {t(`inspectionWork.canvas.result.${workingResult}`)}
                </p>
                {work.formal_result !== null && work.formal_result !== undefined && (
                  <p>
                    {t("inspectionWork.judgment.formalLabel")}：
                    {t(`inspectionWork.canvas.result.${work.formal_result}`)}
                  </p>
                )}
                <p>{t("inspectionWork.judgment.workingHint")}</p>
              </section>
              <div data-field-path="note">
                <label>
                  <span>{t("inspectionWork.note")}</span>
                  <NoteInput
                    value={note}
                    status={displayState === "failed" ? "error" : undefined}
                    onEdit={setNote}
                    onCommit={scheduleNoteValue}
                  />
                </label>
              </div>
              <div id="inspection-work-period" data-section="period" data-field-path="period">
                <h4>{t("inspectionPeriod.workTitle")}</h4>
                <Checkbox
                  checked={mode === "custom"}
                  data-section-control="period-custom"
                  onChange={(event) =>
                    applyPeriod({
                      mode: event.target.checked ? "custom" : "inherit",
                      start: null,
                      end: null,
                    })
                  }
                  disabled={locked}
                >
                  {t("inspectionPeriod.custom")}
                </Checkbox>
                {mode === "inherit" ? (
                  <p>
                    {work.effective_period?.start != null && work.effective_period?.end != null
                      ? t("inspectionPeriod.inheritEffective", {
                          start: formatPeriod(work.effective_period.start),
                          end: formatPeriod(work.effective_period.end),
                        })
                      : t("inspectionPeriod.inheritMissing")}
                  </p>
                ) : (
                  <div>
                    <PeriodFields
                      start={periodStart}
                      end={periodEnd}
                      onChange={(start, end) => applyPeriod({ mode: "custom", start, end })}
                      fieldPath="period"
                      disabled={locked}
                      issue={issue}
                    />
                    <Button
                      size="small"
                      onClick={() => applyPeriod({ mode: "inherit", start: null, end: null })}
                      disabled={locked}
                    >
                      {t("inspectionPeriod.restoreDefault")}
                    </Button>
                  </div>
                )}
                {locked && <p>{t("inspectionPeriod.locked")}</p>}
              </div>
            </div>
            <div
              className="material-panel-tabpanel material-panel-tabpanel--fill"
              role="tabpanel"
              id={sideTabPanelId("materials")}
              aria-labelledby={sideTabId("materials")}
              hidden={sideTab !== "materials"}
            >
              <ProjectInspectionWorkMaterials
                projectPath={projectPath}
                testItemId={work.test_item_id}
                target={work.target}
                copyTargets={copyTargets}
                inactiveTargets={inactiveTargets}
                locked={locked}
              />
            </div>
            <div
              className="material-panel-tabpanel"
              role="tabpanel"
              id={sideTabPanelId("fields")}
              aria-labelledby={sideTabId("fields")}
              hidden={sideTab !== "fields"}
            >
              <ProjectInspectionWorkFields
                fields={fieldsQuery.data}
                loading={fieldsQuery.isPending}
                loadFailed={fieldsQuery.isError}
                blocked={commandsBlocked}
                commonFieldValues={commonFieldValues}
                scenarioFieldValues={scenarioFieldValues}
                onValueInput={fieldValueInput}
                onValueCommit={commitFieldValues}
                onCreate={(scope, name) => createField(scope, name).then(() => undefined)}
                onRename={renameFieldDefinition}
                onDelete={deleteFieldDefinition}
              />
            </div>
          </>,
          sideHost,
        )}
    </div>
  );
}
