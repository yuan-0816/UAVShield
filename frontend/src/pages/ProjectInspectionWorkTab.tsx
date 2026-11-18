import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Input, Modal, Radio, Segmented, Spin, Tag } from "antd";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  fetchInspectionWork,
  fetchInspectionWorkspace,
  saveInspectionWork,
  switchInspectionMode,
  type InspectionMode,
  type InspectionTestItemNav,
  type InspectionWorkResponse,
  type InspectionWorkTarget,
  type InspectionWorkToolState,
  type InspectionWorkspaceResponse,
} from "../api/inspectionWork";
import { translateApiError, translateApiIssues } from "../api/messages";
import { fetchProjectTools, type ProjectTool } from "../api/projectTools";
import { useAutosave } from "../autosave";
import { useUnsavedChanges } from "../useUnsavedChanges";
import { ProjectInspectionWorkMaterials } from "./ProjectInspectionWorkMaterials";

type SaveState = "unsaved" | "saving" | "saved" | "failed";

type Selection = { testItemId: string; target: InspectionWorkTarget };

type WorkDraft = {
  note: string;
  toolsState: InspectionWorkToolState;
  toolIds: string[];
};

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
      <Segmented
        aria-label={t("inspectionWork.mode.label")}
        name="inspection-mode"
        value={currentMode}
        options={MODE_OPTIONS.map((option) => ({
          value: option.value,
          label: t(option.label),
        }))}
        onChange={(value) => openSwitch(value)}
      />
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

export function ProjectInspectionWorkTab({
  projectPath,
  onSelectionChange,
}: {
  projectPath: string;
  onSelectionChange?: (testItemId: string | null) => void;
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

  // 專案工具頁籤以目前測項作為新增工具的預設加入測項。
  useEffect(() => {
    onSelectionChange?.(selection?.testItemId ?? null);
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
    setExpandedChapters((previous) =>
      previous.has(chapterId) ? previous : new Set(previous).add(chapterId),
    );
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

  return (
    <div>
      <nav aria-label={t("inspectionWork.navLabel")}>
        {workspace.chapters.length === 0 && <p>{t("inspectionWork.emptyScope")}</p>}
        {workspace.chapters.map((chapter) => {
          const expanded = expandedChapters.has(chapter.chapter_id);
          return (
            <section key={chapter.chapter_id} aria-label={`${chapter.chapter_id} ${chapter.name}`}>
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
                <ul>
                  {chapter.test_items.map((item) => {
                    const selected = selectedItem?.test_item_id === item.test_item_id;
                    return (
                      <li key={item.test_item_id}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => selectItem(chapter.chapter_id, item)}
                        >
                          <span>{item.name}</span>
                          <span>{item.test_item_id}</span>
                          {item.works
                            .filter((work) => work.is_active)
                            .map((work) => (
                              <span key={work.target}>
                                {`${t(`inspectionWork.targets.${work.target}`)} ${t(
                                  `inspectionWork.status.${work.status}`,
                                )}`}
                              </span>
                            ))}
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
        />
      )}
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
}: {
  projectPath: string;
  item: InspectionTestItemNav;
  target: InspectionWorkTarget;
  projectTools: ProjectTool[];
  toolsLoadFailed: boolean;
  onTargetChange: (target: InspectionWorkTarget) => void;
  onBlockedChange: (blocked: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = ["inspection-work", projectPath, item.test_item_id, target];
  const workQuery = useQuery({
    queryKey,
    queryFn: () => fetchInspectionWork(projectPath, item.test_item_id, target),
    retry: false,
  });

  const activeTargets = item.works.filter((work) => work.is_active);

  return (
    <section aria-label={t("inspectionWork.workLabel")}>
      <h3>
        {t("inspectionWork.workTitle", {
          testItemId: item.test_item_id,
          target: t(`inspectionWork.targets.${target}`),
        })}
      </h3>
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
        <p>{t(`inspectionWork.targets.${target}`)}</p>
      )}

      {workQuery.isPending && <Spin tip={t("inspectionWork.loading")} />}
      {workQuery.isError && (
        <Alert
          type="error"
          message={t("inspectionWork.loadFailed")}
          description={translateApiError(t, workQuery.error)}
          showIcon
        />
      )}
      {workQuery.isSuccess && (
        <WorkEditor
          key={workQuery.data.work_id}
          projectPath={projectPath}
          work={workQuery.data}
          projectTools={projectTools}
          toolsLoadFailed={toolsLoadFailed}
          onSaved={(updated) => {
            queryClient.setQueryData(queryKey, updated);
            void queryClient.invalidateQueries({
              queryKey: ["inspection-workspace", projectPath],
            });
          }}
          onBlockedChange={onBlockedChange}
        />
      )}
      <ProjectInspectionWorkMaterials
        projectPath={projectPath}
        testItemId={item.test_item_id}
        target={target}
      />
    </section>
  );
}

function WorkEditor({
  projectPath,
  work,
  projectTools,
  toolsLoadFailed,
  onSaved,
  onBlockedChange,
}: {
  projectPath: string;
  work: InspectionWorkResponse;
  projectTools: ProjectTool[];
  toolsLoadFailed: boolean;
  onSaved: (work: InspectionWorkResponse) => void;
  onBlockedChange: (blocked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState(work.note);
  const [toolsState, setToolsState] = useState<InspectionWorkToolState>(
    work.tools_state ?? "unconfirmed",
  );
  const [toolIds, setToolIds] = useState<string[]>(work.tool_ids ?? []);
  const autosave = useAutosave<WorkDraft, InspectionWorkResponse>({
    revision: work.revision,
    send: (expectedRevision, draft) =>
      saveInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: expectedRevision,
        note: draft.note,
        tools_state: draft.toolsState,
        tool_ids: draft.toolIds,
      }),
    onSaved: (updated) => {
      onSaved(updated);
      return updated.revision;
    },
  });

  const { phase, error } = autosave.state;
  const workToolIds = new Set(work.tool_ids ?? []);
  const sameToolSelection =
    toolIds.length === workToolIds.size && toolIds.every((id) => workToolIds.has(id));
  const toolsValid = toolsState === "using" ? toolIds.length > 0 : toolIds.length === 0;
  const dirty =
    note !== work.note ||
    toolsState !== (work.tools_state ?? "unconfirmed") ||
    !sameToolSelection ||
    phase === "unsaved";
  const blocked = !toolsValid || dirty || phase === "saving" || phase === "failed";
  const displayState: SaveState =
    phase === "saving" ? "saving" : phase === "failed" ? "failed" : dirty ? "unsaved" : "saved";
  const failureIssues = translateApiIssues(t, error);

  const candidates = projectTools
    .filter((tool) => (tool.test_item_ids ?? []).includes(work.test_item_id))
    .sort(byNameThenVersion);

  useEffect(() => {
    onBlockedChange(blocked);
    return () => onBlockedChange(false);
  }, [blocked, onBlockedChange]);

  useUnsavedChanges(blocked);

  function scheduleSnapshot(
    nextNote: string,
    nextState: InspectionWorkToolState,
    nextIds: string[],
  ): void {
    const valid = nextState === "using" ? nextIds.length > 0 : nextIds.length === 0;
    if (!valid) {
      return;
    }
    autosave.schedule({ note: nextNote, toolsState: nextState, toolIds: nextIds });
  }

  function scheduleNote(): void {
    if (note !== work.note) {
      scheduleSnapshot(note, toolsState, toolIds);
    }
  }

  function handleStateChange(next: InspectionWorkToolState): void {
    if (next === toolsState) {
      return;
    }
    if (next === "using") {
      setToolsState("using");
      if (toolIds.length > 0) {
        scheduleSnapshot(note, "using", toolIds);
      }
      return;
    }
    // 未確認與 N/A 都清空工具選擇。
    setToolsState(next);
    setToolIds([]);
    scheduleSnapshot(note, next, []);
  }

  function handleToolToggle(next: string[]): void {
    setToolIds(next);
    if (toolsState === "using" && next.length > 0) {
      scheduleSnapshot(note, "using", next);
    }
  }

  return (
    <div>
      <Tag
        color={
          displayState === "saved"
            ? "success"
            : displayState === "failed"
              ? "error"
              : displayState === "saving"
                ? "processing"
                : "warning"
        }
      >
        {t(`inspectionWork.saveState.${displayState}`)}
      </Tag>
      <p>{t("inspectionWork.revision", { revision: work.revision })}</p>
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
      <section aria-label={t("inspectionWork.tools.areaLabel")}>
        <h4>{t("inspectionWork.tools.title")}</h4>
        <div role="group" aria-label={t("inspectionWork.tools.stateLabel")}>
          <Radio.Group
            name="work-tools-state"
            value={toolsState}
            onChange={(event) => handleStateChange(event.target.value as InspectionWorkToolState)}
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
      <div data-field-path="note">
        <label>
          <span>{t("inspectionWork.note")}</span>
          <Input
            value={note}
            placeholder={t("inspectionWork.notePlaceholder")}
            onChange={(event) => setNote(event.target.value)}
            onBlur={scheduleNote}
            status={displayState === "failed" ? "error" : undefined}
          />
        </label>
      </div>
    </div>
  );
}
