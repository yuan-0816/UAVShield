import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Radio, Spin, Tag } from "antd";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  fetchInspectionWork,
  fetchInspectionWorkspace,
  saveInspectionWork,
  type InspectionTestItemNav,
  type InspectionWorkResponse,
  type InspectionWorkTarget,
} from "../api/inspectionWork";
import { translateApiError } from "../api/messages";
import { useAutosave } from "../autosave";
import { useUnsavedChanges } from "../useUnsavedChanges";

type SaveState = "unsaved" | "saving" | "saved" | "failed";

type Selection = { testItemId: string; target: InspectionWorkTarget };

function defaultTarget(item: InspectionTestItemNav): InspectionWorkTarget {
  const active = item.works.filter((work) => work.is_active);
  const preferred = active.find((work) => work.target === "UAV") ?? active[0];
  return preferred ? preferred.target : "UAV";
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
  const autosave = useAutosave<string, InspectionWorkResponse>({
    revision: work.revision,
    send: (expectedRevision, body) =>
      saveInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: expectedRevision,
        note: body,
      }),
    onSaved: (updated) => {
      onSaved(updated);
      return updated.revision;
    },
  });

  const { phase, error } = autosave.state;
  const dirty = note !== work.note || phase === "unsaved";
  const blocked = dirty || phase === "saving" || phase === "failed";
  const displayState: SaveState =
    phase === "saving" ? "saving" : phase === "failed" ? "failed" : dirty ? "unsaved" : "saved";

  useEffect(() => {
    onBlockedChange(blocked);
    return () => onBlockedChange(false);
  }, [blocked, onBlockedChange]);

  useUnsavedChanges(blocked);

  function scheduleNote(): void {
    if (note !== work.note) {
      autosave.schedule(note);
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
    </div>
  );
}
