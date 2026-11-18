import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Checkbox, Input, Modal, Radio, Segmented, Spin, Tag } from "antd";
import { useState } from "react";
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
  type InspectionWorkspaceResponse,
} from "../api/inspectionWork";
import { translateApiError } from "../api/messages";

type SaveState = "unsaved" | "saving" | "saved" | "failed";
type EditorState = "idle" | "saving" | "failed";

type Selection = { testItemId: string; target: InspectionWorkTarget };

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
        {workspace.chapters.map((chapter) => (
          <section key={chapter.chapter_id} aria-label={`${chapter.chapter_id} ${chapter.name}`}>
            <h3>{`${chapter.chapter_id} ${chapter.name}`}</h3>
            <ul>
              {chapter.test_items.map((item) => {
                const selected = selectedItem?.test_item_id === item.test_item_id;
                return (
                  <li key={item.test_item_id}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        setSelection({
                          testItemId: item.test_item_id,
                          target: defaultTarget(item),
                        })
                      }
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
          </section>
        ))}
      </nav>

      {selectedItem === null || selection === null ? (
        <p>{t("inspectionWork.selectHint")}</p>
      ) : (
        <WorkPane
          projectPath={projectPath}
          item={selectedItem}
          target={selection.target}
          onTargetChange={(target) =>
            setSelection({ testItemId: selectedItem.test_item_id, target })
          }
        />
      )}
    </div>
  );
}

function WorkPane({
  projectPath,
  item,
  target,
  onTargetChange,
}: {
  projectPath: string;
  item: InspectionTestItemNav;
  target: InspectionWorkTarget;
  onTargetChange: (target: InspectionWorkTarget) => void;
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
          onSaved={(updated) => queryClient.setQueryData(queryKey, updated)}
        />
      )}
    </section>
  );
}

function WorkEditor({
  projectPath,
  work,
  onSaved,
}: {
  projectPath: string;
  work: InspectionWorkResponse;
  onSaved: (work: InspectionWorkResponse) => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState(work.note);
  const [state, setState] = useState<EditorState>("idle");
  const [failure, setFailure] = useState<string | null>(null);

  const dirty = note !== work.note;
  const displayState: SaveState =
    state === "saving" ? "saving" : state === "failed" ? "failed" : dirty ? "unsaved" : "saved";

  async function persist(): Promise<void> {
    if (!dirty || state === "saving") return;
    setState("saving");
    setFailure(null);
    try {
      const updated = await saveInspectionWork({
        path: projectPath,
        test_item_id: work.test_item_id,
        target: work.target,
        expected_revision: work.revision,
        note,
      });
      onSaved(updated);
      setState("idle");
    } catch (error) {
      setState("failed");
      setFailure(translateApiError(t, error));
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
      {failure !== null && <Alert type="error" message={failure} showIcon />}
      <div data-field-path="note">
        <label>
          <span>{t("inspectionWork.note")}</span>
          <Input
            value={note}
            placeholder={t("inspectionWork.notePlaceholder")}
            onChange={(event) => {
              setNote(event.target.value);
              setState("idle");
              setFailure(null);
            }}
            onBlur={() => void persist()}
            status={displayState === "failed" ? "error" : undefined}
          />
        </label>
      </div>
    </div>
  );
}
