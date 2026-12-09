import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Progress, Spin } from "antd";
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  cancelUploadJob,
  completeUploadJob,
  computeFileFingerprint,
  createUploadJob,
  fetchUploadDestinations,
  fetchUploadJobs,
  reselectUploadJob,
  sendUploadChunk,
  type UploadJobResponse,
} from "../api/uploadIngress";

type QueuePhase =
  "waiting" | "uploading" | "paused" | "needs_reselect" | "success" | "failed" | "cancelled";

type QueueItem = {
  key: string;
  file: File | null;
  uploadId: string | null;
  filename: string;
  testItemId: string;
  target: string;
  testItemLabel: string;
  targetLabel: string;
  phase: QueuePhase;
  percent: number;
  error: unknown;
  displayName: string;
};

const UPLOAD_CONCURRENCY = 2;
const RETRY_LIMIT = 5;

function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) {
    return true;
  }
  return ["upload_offset_conflict", "upload_job_state", "upload_file_mismatch"].every(
    (code) => error.code !== code,
  );
}

function percentOf(job: UploadJobResponse): number {
  if (job.size_bytes <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((job.confirmed_offset / job.size_bytes) * 100));
}

export function ExternalUploadPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [testItemId, setTestItemId] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const startedRef = useRef<Set<string>>(new Set());
  const pausedRef = useRef<Set<string>>(new Set());
  const counterRef = useRef(0);

  const destinationsQuery = useQuery({
    queryKey: ["upload-destinations", token],
    queryFn: () => fetchUploadDestinations(token),
    enabled: token !== "",
    retry: false,
  });

  const unfinishedQuery = useQuery({
    queryKey: ["upload-jobs", token],
    queryFn: () => fetchUploadJobs(token),
    enabled: token !== "",
    retry: false,
  });

  const destinations = destinationsQuery.data?.destinations ?? [];
  const selected = destinations.find((item) => item.test_item_id === testItemId) ?? null;
  const targetLabel = (value: string) => t(`inspectionWork.targets.${value}`);

  useEffect(() => {
    const jobs = unfinishedQuery.data?.jobs ?? [];
    if (jobs.length === 0) {
      return;
    }
    // The unfinished jobs arrive from an async query; merging them into the
    // local queue is the sync point for that external state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQueue((current) => {
      const existing = new Set(current.map((item) => item.uploadId));
      const additions = jobs
        .filter((job) => !existing.has(job.upload_id))
        .filter((job) => job.status !== "completed" && job.status !== "cancelled")
        .map<QueueItem>((job) => ({
          key: `job-${job.upload_id}`,
          file: null,
          uploadId: job.upload_id,
          filename: job.original_filename,
          testItemId: job.test_item_id,
          target: job.target,
          testItemLabel: job.test_item_id,
          targetLabel: targetLabel(job.target),
          phase: "needs_reselect",
          percent: percentOf(job),
          error: null,
          displayName: "",
        }));
      return [...current, ...additions];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unfinishedQuery.data]);

  function handleFilesChange(event: ChangeEvent<HTMLInputElement>): void {
    setSelectedFiles(Array.from(event.target.files ?? []));
    setValidationMessage(null);
  }

  function handleUpload(): void {
    if (
      token === "" ||
      testItemId === null ||
      target === null ||
      selected === null ||
      selectedFiles.length === 0
    ) {
      setValidationMessage(t("externalUpload.chooseFileFirst"));
      return;
    }
    const testItemLabel = `${selected.test_item_id} ${selected.name}`;
    const targetText = targetLabel(target);
    const items = selectedFiles.map<QueueItem>((file) => ({
      key: `upload-${counterRef.current++}`,
      file,
      uploadId: null,
      filename: file.name,
      testItemId,
      target,
      testItemLabel,
      targetLabel: targetText,
      phase: "waiting",
      percent: 0,
      error: null,
      displayName: "",
    }));
    setQueue((current) => [...current, ...items]);
    setSelectedFiles([]);
    if (inputRef.current !== null) {
      inputRef.current.value = "";
    }
    setValidationMessage(null);
  }

  function updateItem(key: string, patch: Partial<QueueItem>): void {
    setQueue((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  async function uploadChunks(item: QueueItem, file: File, initial: UploadJobResponse) {
    let job = initial;
    while (job.confirmed_offset < job.size_bytes) {
      if (pausedRef.current.has(item.key)) {
        updateItem(item.key, { phase: "paused", percent: percentOf(job) });
        return;
      }
      const start = job.confirmed_offset;
      const end = Math.min(start + job.chunk_size, job.size_bytes);
      const chunk = file.slice(start, end);
      let attempt = 0;
      for (;;) {
        try {
          job = await sendUploadChunk({
            token,
            uploadId: job.upload_id,
            offset: start,
            chunk,
          });
          break;
        } catch (error) {
          if (attempt >= RETRY_LIMIT || !isTransient(error)) {
            throw error;
          }
          attempt += 1;
          await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        }
      }
      updateItem(item.key, { percent: percentOf(job) });
    }
    updateItem(item.key, { phase: "uploading", percent: 100 });
    const record = await completeUploadJob(token, job.upload_id);
    updateItem(item.key, {
      phase: "success",
      percent: 100,
      error: null,
      displayName: record.display_name,
    });
  }

  async function runUpload(item: QueueItem): Promise<void> {
    if (item.file === null) {
      return;
    }
    updateItem(item.key, { phase: "uploading", error: null });
    try {
      const fingerprint = await computeFileFingerprint(item.file);
      const job =
        item.uploadId === null
          ? await createUploadJob({
              token,
              testItemId: item.testItemId,
              target: item.target,
              file: item.file,
              fingerprint,
            })
          : await reselectUploadJob({
              token,
              uploadId: item.uploadId,
              file: item.file,
              fingerprint,
            });
      updateItem(item.key, { uploadId: job.upload_id, percent: percentOf(job) });
      await uploadChunks(item, item.file, job);
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "upload_file_mismatch") {
        updateItem(item.key, { phase: "needs_reselect", error });
        return;
      }
      updateItem(item.key, { phase: "failed", error });
    }
  }

  useEffect(() => {
    const running = queue.filter((item) => item.phase === "uploading").length;
    let slots = UPLOAD_CONCURRENCY - running;
    if (slots <= 0) return;
    for (const item of queue) {
      if (slots <= 0) break;
      if (item.phase !== "waiting" || item.file === null) continue;
      if (startedRef.current.has(item.key)) continue;
      startedRef.current.add(item.key);
      slots -= 1;
      void runUpload(item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  function togglePause(item: QueueItem): void {
    if (item.phase === "paused") {
      pausedRef.current.delete(item.key);
      startedRef.current.delete(item.key);
      updateItem(item.key, { phase: "waiting" });
      return;
    }
    pausedRef.current.add(item.key);
    if (item.phase === "waiting") {
      updateItem(item.key, { phase: "paused" });
    }
  }

  async function cancelItem(item: QueueItem): Promise<void> {
    if (item.uploadId !== null) {
      try {
        await cancelUploadJob(token, item.uploadId);
      } catch {
        // A job that already vanished is still cancelled from this page.
      }
    }
    pausedRef.current.delete(item.key);
    startedRef.current.delete(item.key);
    updateItem(item.key, { phase: "cancelled", percent: 0, file: null });
  }

  function reselect(item: QueueItem, file: File): void {
    startedRef.current.delete(item.key);
    pausedRef.current.delete(item.key);
    updateItem(item.key, { file, phase: "waiting", error: null, filename: file.name });
  }

  function retryItem(item: QueueItem): void {
    startedRef.current.delete(item.key);
    pausedRef.current.delete(item.key);
    updateItem(item.key, { phase: item.file === null ? "needs_reselect" : "waiting", error: null });
  }

  const successCount = queue.filter((item) => item.phase === "success").length;
  const failedCount = queue.filter((item) => item.phase === "failed").length;

  const shell = (content: ReactNode) => (
    <section className="workspace">
      <header className="workspace-header">
        <h1>{t("externalUpload.title")}</h1>
      </header>
      {content}
    </section>
  );

  if (token === "") {
    return shell(<p>{t("externalUpload.missingToken")}</p>);
  }

  if (destinationsQuery.isPending) {
    return shell(<Spin tip={t("externalUpload.loading")} />);
  }

  if (destinationsQuery.isError) {
    return shell(
      <Alert
        type="error"
        message={t("externalUpload.loadFailed")}
        description={translateApiError(t, destinationsQuery.error)}
        showIcon
      />,
    );
  }

  return shell(
    <div>
      {destinations.length === 0 && <p>{t("externalUpload.noDestinations")}</p>}
      <div>
        <label>
          {t("externalUpload.testItem")}
          <select
            aria-label={t("externalUpload.testItem")}
            value={testItemId ?? ""}
            onChange={(event) => {
              setTestItemId(event.target.value || null);
              setTarget(null);
              setValidationMessage(null);
            }}
          >
            <option value="">{t("externalUpload.selectTestItem")}</option>
            {destinations.map((item) => (
              <option key={item.test_item_id} value={item.test_item_id}>
                {`${item.test_item_id} ${item.name}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <label>
          {t("externalUpload.target")}
          <select
            aria-label={t("externalUpload.target")}
            value={target ?? ""}
            disabled={selected === null}
            onChange={(event) => {
              setTarget(event.target.value || null);
              setValidationMessage(null);
            }}
          >
            <option value="">{t("externalUpload.selectTarget")}</option>
            {(selected?.targets ?? []).map((value) => (
              <option key={value} value={value}>
                {targetLabel(value)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <label>
          {t("externalUpload.fileLabel")}
          <input
            ref={inputRef}
            type="file"
            multiple
            aria-label={t("externalUpload.fileLabel")}
            onChange={handleFilesChange}
          />
        </label>
      </div>
      <Button
        type="primary"
        autoInsertSpace={false}
        onClick={handleUpload}
        disabled={selected === null || target === null || selectedFiles.length === 0}
      >
        {t("externalUpload.upload")}
      </Button>
      {validationMessage !== null && <Alert type="error" message={validationMessage} showIcon />}
      {queue.length > 0 && (
        <ul aria-label={t("externalUpload.queueLabel")}>
          {queue.map((item) => (
            <li key={item.key}>
              <span title={item.filename}>{item.filename}</span>
              <span>{`${item.testItemLabel}・${item.targetLabel}`}</span>
              {item.phase === "waiting" && <span>{t("externalUpload.queueWaiting")}</span>}
              {item.phase === "uploading" && (
                <span>
                  {t("externalUpload.progress", { value: item.percent })}
                  <Progress
                    percent={item.percent}
                    aria-label={t("externalUpload.progress", { value: item.percent })}
                  />
                </span>
              )}
              {item.phase === "paused" && (
                <span>{t("externalUpload.queuePaused", { value: item.percent })}</span>
              )}
              {item.phase === "needs_reselect" && (
                <span>
                  <span>{t("externalUpload.needsReselect")}</span>
                  <input
                    type="file"
                    aria-label={t("externalUpload.reselectFile", { name: item.filename })}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file !== undefined) {
                        reselect(item, file);
                      }
                    }}
                  />
                </span>
              )}
              {item.phase === "success" && (
                <span>
                  {t("externalUpload.success", {
                    name: item.displayName,
                    testItem: item.testItemLabel,
                    target: item.targetLabel,
                  })}
                </span>
              )}
              {item.phase === "failed" && (
                <span>
                  <Alert
                    type="error"
                    message={t("externalUpload.uploadFailed")}
                    description={translateApiError(t, item.error)}
                    showIcon
                  />
                  <Button onClick={() => retryItem(item)}>{t("externalUpload.retry")}</Button>
                </span>
              )}
              {item.phase === "cancelled" && <span>{t("externalUpload.cancelled")}</span>}
              {(item.phase === "waiting" ||
                item.phase === "uploading" ||
                item.phase === "paused") && (
                <>
                  <Button
                    aria-label={
                      item.phase === "paused"
                        ? t("externalUpload.resume", { name: item.filename })
                        : t("externalUpload.pause", { name: item.filename })
                    }
                    onClick={() => togglePause(item)}
                  >
                    {item.phase === "paused"
                      ? t("externalUpload.resumeShort")
                      : t("externalUpload.pauseShort")}
                  </Button>
                  <Button
                    aria-label={t("externalUpload.cancel", { name: item.filename })}
                    onClick={() => void cancelItem(item)}
                  >
                    {t("externalUpload.cancelShort")}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {queue.length > 0 && (successCount > 0 || failedCount > 0) && (
        <p>{t("externalUpload.summary", { success: successCount, failed: failedCount })}</p>
      )}
    </div>,
  );
}
