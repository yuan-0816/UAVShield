import {
  CaretRightOutlined,
  CloudUploadOutlined,
  CloseOutlined,
  DeleteOutlined,
  PauseOutlined,
} from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Badge, Button, Checkbox, Modal, Popover } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  cancelProjectUpload,
  clearFinishedProjectUploads,
  fetchProjectUploadJobs,
  pauseProjectUpload,
  projectUploadJobsQueryKey,
  resumeProjectUpload,
} from "../api/uploadCenter";
import { subscribeOpenUploadCenter } from "./uploadCenterBus";
import { translateApiError } from "../api/messages";
import { useMaterialUploadJobs, useMaterialUploads } from "./MaterialUploadsContext";
import {
  INSPECTOR_CANCELLED_REASON,
  composeUploadCenterRows,
  countUnfinished,
  destinationText,
  deviceNumbers,
  isCancellablePhase,
  isFinishedPhase,
  type UploadCenterPhase,
  type UploadCenterRow,
} from "./uploadCenter";

type Action = "pause" | "resume" | "cancel";

const POLL_MS_OPEN = 2000;
const POLL_MS_CLOSED = 5000;

function sourceLabel(source: string, numbers: Map<string, number>): string {
  return String(numbers.get(source) ?? 1);
}

/**
 * The project-level upload centre in the workspace header.
 *
 * It is mounted once per opened project, so switching test items or the
 * inspection target never unmounts it. Every row is a projection of the same
 * upload registry the material panel reads: local work comes from the shared
 * store, external work is polled from the loopback API.
 */
export function ProjectUploadCenter({ projectPath }: { projectPath: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const uploads = useMaterialUploads(projectPath);
  const localJobs = useMaterialUploadJobs(uploads);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [pendingCancel, setPendingCancel] = useState<UploadCenterRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [cancelFailure, setCancelFailure] = useState<string | null>(null);
  const seenCompleted = useRef<Set<string>>(new Set());

  const jobsQuery = useQuery({
    queryKey: projectUploadJobsQueryKey(projectPath),
    queryFn: () => fetchProjectUploadJobs(projectPath),
    retry: false,
    refetchInterval: open ? POLL_MS_OPEN : POLL_MS_CLOSED,
    refetchIntervalInBackground: true,
  });

  // The completion toolbar asks for the same centre instead of duplicating
  // its list or its actions.
  useEffect(() => subscribeOpenUploadCenter(() => setOpen(true)), []);

  const backendJobs = useMemo(() => jobsQuery.data?.jobs ?? [], [jobsQuery.data]);

  // A finished upload must appear in the material panel without switching
  // test items. The centre polls the same project registry, so the first
  // sighting of a committed material refreshes both destinations.
  useEffect(() => {
    for (const job of backendJobs) {
      if (job.status !== "completed" || !job.material_id) continue;
      if (seenCompleted.current.has(job.material_id)) continue;
      seenCompleted.current.add(job.material_id);
      void queryClient.invalidateQueries({
        queryKey: ["inspection-materials", projectPath, job.test_item_id, job.target],
      });
      void queryClient.invalidateQueries({
        queryKey: ["inspection-materials-inactive", projectPath, job.test_item_id, job.target],
      });
    }
  }, [backendJobs, projectPath, queryClient]);
  const rows = useMemo(
    () => composeUploadCenterRows(backendJobs, localJobs),
    [backendJobs, localJobs],
  );
  const numbers = useMemo(() => deviceNumbers(rows), [rows]);
  const unfinished = countUnfinished(rows);
  const selectedRows = rows.filter((row) => selected.includes(row.key));
  const finishedCount = rows.filter((row) => isFinishedPhase(row.phase)).length;

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: projectUploadJobsQueryKey(projectPath) });
  }

  async function command(
    row: UploadCenterRow,
    action: Action,
    options?: { rethrow?: boolean },
  ): Promise<void> {
    if (row.localKey !== null) {
      if (action === "pause") uploads.pause(row.localKey);
      if (action === "resume") uploads.resume(row.localKey);
      if (action === "cancel") uploads.cancel(row.localKey);
      return;
    }
    if (row.uploadId === null) return;
    try {
      if (action === "pause") await pauseProjectUpload(projectPath, row.uploadId);
      if (action === "resume") await resumeProjectUpload(projectPath, row.uploadId);
      if (action === "cancel") {
        await cancelProjectUpload(projectPath, row.uploadId, INSPECTOR_CANCELLED_REASON);
      }
      refresh();
    } catch (error) {
      if (options?.rethrow === true) throw error;
      setFailure(translateApiError(t, error));
    }
  }

  function requestCancel(targets: UploadCenterRow[]): void {
    if (targets.length === 0) return;
    setCancelFailure(null);
    setPendingCancel(targets);
  }

  function closeCancel(): void {
    setCancelFailure(null);
    setPendingCancel(null);
  }

  async function confirmCancel(): Promise<void> {
    const targets = pendingCancel ?? [];
    setBusy(true);
    setCancelFailure(null);
    try {
      for (const row of targets) {
        await command(row, "cancel", { rethrow: true });
      }
      setSelected((current) => current.filter((key) => !targets.some((row) => row.key === key)));
      setPendingCancel(null);
      refresh();
    } catch (error) {
      // The confirmation stays open with the reason next to its buttons.
      setCancelFailure(translateApiError(t, error));
    } finally {
      setBusy(false);
    }
  }

  async function clearFinished(): Promise<void> {
    setBusy(true);
    setFailure(null);
    try {
      for (const row of rows) {
        if (row.localKey !== null && isFinishedPhase(row.phase)) uploads.dismiss(row.localKey);
      }
      await clearFinishedProjectUploads(projectPath);
      setSelected([]);
      refresh();
    } catch (error) {
      setFailure(translateApiError(t, error));
    } finally {
      setBusy(false);
    }
  }

  function statusText(row: UploadCenterRow): string {
    return phaseText(t, row.phase, row.percent);
  }

  const content = (
    <section className="upload-center" aria-label={t("uploadCenter.title")}>
      <header className="upload-center__header">
        <h2>{t("uploadCenter.title")}</h2>
        <Button
          size="small"
          icon={<DeleteOutlined />}
          aria-label={t("uploadCenter.clearFinished")}
          disabled={finishedCount === 0 || busy}
          onClick={() => void clearFinished()}
        >
          {t("uploadCenter.clearFinished")}
        </Button>
      </header>
      {failure !== null && <Alert type="error" message={failure} showIcon closable />}
      {jobsQuery.isError && (
        <Alert
          type="error"
          message={t("uploadCenter.loadFailed")}
          description={translateApiError(t, jobsQuery.error)}
          showIcon
        />
      )}
      {selectedRows.length > 0 && (
        <Button size="small" danger disabled={busy} onClick={() => requestCancel(selectedRows)}>
          {t("uploadCenter.cancelSelected", { count: selectedRows.length })}
        </Button>
      )}
      {rows.length === 0 ? (
        <p>{t("uploadCenter.empty")}</p>
      ) : (
        <ul className="upload-center__list" aria-label={t("uploadCenter.listLabel")}>
          {rows.map((row) => {
            const source =
              row.source === "local"
                ? t("uploadCenter.sourceLocal")
                : t("uploadCenter.sourceDevice", { number: sourceLabel(row.source, numbers) });
            return (
              <li key={row.key} className={`upload-center-row upload-center-row--${row.phase}`}>
                <div className="upload-center-row__top">
                  <Checkbox
                    aria-label={t("uploadCenter.selectJob", { name: row.filename })}
                    checked={selected.includes(row.key)}
                    disabled={!isCancellablePhase(row.phase)}
                    onChange={(event) =>
                      setSelected((current) =>
                        event.target.checked
                          ? [...current, row.key]
                          : current.filter((key) => key !== row.key),
                      )
                    }
                  />
                  <div className="upload-center-row__heading">
                    <span
                      className="upload-center-row__name"
                      title={row.filename}
                      aria-label={row.filename}
                    >
                      {row.filename}
                    </span>
                    <span className="upload-center-row__meta">
                      <span>{source}</span>
                      <span className="upload-center-row__destination" title={destinationText(row)}>
                        {destinationText(row)}
                      </span>
                      {!row.targetActive && (
                        <span className="upload-center-row__inactive">
                          {t("uploadCenter.inactiveDestination")}
                        </span>
                      )}
                    </span>
                  </div>
                  <span className="upload-center-row__actions">
                    {(row.phase === "waiting" || row.phase === "uploading") && (
                      <button
                        type="button"
                        className="upload-center-icon-button"
                        aria-label={t("uploadCenter.pause", { name: row.filename })}
                        title={t("uploadCenter.pause", { name: row.filename })}
                        onClick={() => void command(row, "pause")}
                      >
                        <PauseOutlined aria-hidden="true" />
                      </button>
                    )}
                    {row.phase === "paused" && (
                      <button
                        type="button"
                        className="upload-center-icon-button"
                        aria-label={t("uploadCenter.resume", { name: row.filename })}
                        title={t("uploadCenter.resume", { name: row.filename })}
                        onClick={() => void command(row, "resume")}
                      >
                        <CaretRightOutlined aria-hidden="true" />
                      </button>
                    )}
                    {isCancellablePhase(row.phase) && (
                      <button
                        type="button"
                        className="upload-center-icon-button upload-center-icon-button--danger"
                        aria-label={t("uploadCenter.cancel", { name: row.filename })}
                        title={t("uploadCenter.cancel", { name: row.filename })}
                        onClick={() => requestCancel([row])}
                      >
                        <CloseOutlined aria-hidden="true" />
                      </button>
                    )}
                  </span>
                </div>
                <div className="upload-center-row__status">
                  <div
                    className="upload-center-row__progress"
                    role="progressbar"
                    aria-label={t("uploadCenter.progress", { value: row.percent })}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={row.percent}
                  >
                    <span style={{ width: `${row.percent}%` }} />
                  </div>
                  <span className="upload-center-row__status-text">{statusText(row)}</span>
                </div>
                {row.phase === "cancelled" && row.cancelReason !== null && (
                  <p className="upload-center-row__reason">
                    {row.cancelReason === INSPECTOR_CANCELLED_REASON
                      ? t("uploadCenter.status.cancelledByInspector")
                      : row.cancelReason}
                  </p>
                )}
                {row.phase === "needs_reselect" && row.uploadId !== null && (
                  <div className="upload-center-row__reselect">
                    <span>{t("uploadCenter.reselectHint", { value: row.percent })}</span>
                    <label className="upload-center-row__reselect-action">
                      {t("uploadCenter.reselectAction")}
                      <input
                        className="external-upload-file-input"
                        type="file"
                        aria-label={t("uploadCenter.reselectFile", { name: row.filename })}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file !== undefined) {
                            uploads.reselect(row.uploadId ?? "", file, {
                              testItemId: row.testItemId,
                              target: row.target,
                              sizeBytes: row.sizeBytes,
                              confirmedOffset: row.confirmedOffset,
                            });
                          }
                        }}
                      />
                    </label>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Modal
        open={pendingCancel !== null}
        title={t("uploadCenter.confirmTitle")}
        okText={t("uploadCenter.confirmOk")}
        cancelText={t("uploadCenter.confirmKeep")}
        okButtonProps={{ danger: true, autoInsertSpace: false }}
        cancelButtonProps={{ autoInsertSpace: false }}
        confirmLoading={busy}
        onOk={() => void confirmCancel()}
        onCancel={closeCancel}
      >
        <p>
          {pendingCancel !== null && pendingCancel.length > 1
            ? t("uploadCenter.confirmMany", { count: pendingCancel.length })
            : t("uploadCenter.confirmOne", {
                name: pendingCancel?.[0]?.filename ?? "",
              })}
        </p>
        {cancelFailure !== null && <Alert type="error" message={cancelFailure} showIcon />}
      </Modal>
    </section>
  );

  return (
    <Popover
      trigger={["click"]}
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      content={content}
    >
      <Badge count={unfinished} size="small" offset={[-2, 2]}>
        <Button
          className="app-header-upload-center"
          icon={<CloudUploadOutlined />}
          aria-label={t("uploadCenter.open")}
          title={t("uploadCenter.open")}
        >
          <span className="upload-center-label">{t("uploadCenter.open")}</span>
        </Button>
      </Badge>
    </Popover>
  );
}

function phaseText(
  t: (key: string, options?: Record<string, unknown>) => string,
  phase: UploadCenterPhase,
  percent: number,
): string {
  switch (phase) {
    case "waiting":
      return t("uploadCenter.status.waiting");
    case "uploading":
      return t("uploadCenter.status.uploading", { value: percent });
    case "paused":
      return t("uploadCenter.status.paused", { value: percent });
    case "needs_reselect":
      return t("uploadCenter.status.needsReselect");
    case "verifying":
      return t("uploadCenter.status.verifying");
    case "uploaded":
      return t("uploadCenter.status.uploaded");
    case "processing":
      return t("uploadCenter.status.processing");
    case "success":
      return t("uploadCenter.status.success");
    case "failed":
      return t("uploadCenter.status.failed");
    case "cancelled":
      return t("uploadCenter.status.cancelled");
  }
}
