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
  type InspectionPeriod,
  type InspectionTestItemNav,
  type InspectionWorkResponse,
  type InspectionWorkTarget,
  type InspectionWorkspaceResponse,
} from "../api/inspectionWork";
import { PeriodFields } from "../components/PeriodFields";
import { translateApiError } from "../api/messages";
import { customPeriodIssue, formatPeriod, periodEquals, type PeriodIssue } from "../period";
import { useAutosave } from "../autosave";
import { useUnsavedChanges } from "../useUnsavedChanges";

type SaveState = "unsaved" | "saving" | "saved" | "failed";

type Selection = { testItemId: string; target: InspectionWorkTarget };

type PeriodMode = "inherit" | "custom";

type WorkDraft = {
  note: string;
  period: InspectionPeriod | null;
};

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

export function ProjectInspectionWorkTab({ projectPath }: { projectPath: string }) {
  const { t } = useTranslation();
  const workspaceQuery = useQuery({
    queryKey: ["inspection-workspace", projectPath],
    queryFn: () => fetchInspectionWorkspace(projectPath),
    retry: false,
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [expandedChapters, setExpandedChapters] = useState<ReadonlySet<string>>(new Set());
  const [blocked, setBlocked] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<Selection | null>(null);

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
  onTargetChange,
  onBlockedChange,
}: {
  projectPath: string;
  item: InspectionTestItemNav;
  target: InspectionWorkTarget;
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
          onSaved={(updated) => {
            queryClient.setQueryData(queryKey, updated);
            void queryClient.invalidateQueries({
              queryKey: ["inspection-workspace", projectPath],
            });
          }}
          onBlockedChange={onBlockedChange}
        />
      )}
    </section>
  );
}

function WorkEditor({
  projectPath,
  work,
  onSaved,
  onBlockedChange,
}: {
  projectPath: string;
  work: InspectionWorkResponse;
  onSaved: (work: InspectionWorkResponse) => void;
  onBlockedChange: (blocked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState(work.note);
  const [mode, setMode] = useState<PeriodMode>(work.period ? "custom" : "inherit");
  const [periodStart, setPeriodStart] = useState<string | null>(work.period?.start ?? null);
  const [periodEnd, setPeriodEnd] = useState<string | null>(work.period?.end ?? null);
  const locked = work.status === "completed";
  const autosave = useAutosave<WorkDraft, InspectionWorkResponse>({
    revision: work.revision,
    send: (expectedRevision, body) =>
      saveInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: expectedRevision,
        note: body.note,
        // Completed works keep their stored period; only notes stay editable.
        ...(locked ? {} : { period: body.period }),
      }),
    onSaved: (updated) => {
      onSaved(updated);
      return updated.revision;
    },
  });

  const { phase, error } = autosave.state;
  const draftPeriod: InspectionPeriod | null =
    mode === "inherit" ? null : { start: periodStart, end: periodEnd };
  const periodDiffers = !periodEquals(draftPeriod, work.period ?? null);
  const issue = issueForPeriod(draftPeriod);
  const dirty = note !== work.note || periodDiffers || phase === "unsaved";
  const blocked = dirty || phase === "saving" || phase === "failed";
  const displayState: SaveState =
    phase === "saving" ? "saving" : phase === "failed" ? "failed" : dirty ? "unsaved" : "saved";

  useEffect(() => {
    onBlockedChange(blocked);
    return () => onBlockedChange(false);
  }, [blocked, onBlockedChange]);

  useUnsavedChanges(blocked);

  function issueForPeriod(period: InspectionPeriod | null): PeriodIssue | null {
    if (period === null || periodEquals(period, work.period ?? null)) return null;
    return customPeriodIssue(period.start ?? null, period.end ?? null);
  }

  function scheduleDraft(period: InspectionPeriod | null): void {
    // An invalid draft stays local with its inline error until it is fixed.
    if (issueForPeriod(period) !== null) return;
    if (note === work.note && periodEquals(period, work.period ?? null)) return;
    autosave.schedule({ note, period });
  }

  function applyPeriod(next: { mode: PeriodMode; start: string | null; end: string | null }): void {
    setMode(next.mode);
    setPeriodStart(next.start);
    setPeriodEnd(next.end);
    scheduleDraft(next.mode === "inherit" ? null : { start: next.start, end: next.end });
  }

  function scheduleNote(): void {
    scheduleDraft(draftPeriod);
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
          showIcon
          action={
            <Button size="small" onClick={() => autosave.retry()}>
              {t("inspectionWork.retrySave")}
            </Button>
          }
        />
      )}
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
      <div data-field-path="period">
        <h4>{t("inspectionPeriod.workTitle")}</h4>
        <Checkbox
          checked={mode === "custom"}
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
  );
}
