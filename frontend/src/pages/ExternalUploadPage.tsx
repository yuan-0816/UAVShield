import { CloseOutlined, PauseOutlined, PlayCircleOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { Alert, Modal, Spin } from "antd";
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
  fetchUploadJob,
  fetchUploadJobs,
  reselectUploadJob,
  sendUploadChunk,
  type UploadJobResponse,
} from "../api/uploadIngress";
import { uploadPercent } from "./uploadProgress";

type QueuePhase =
  | "waiting"
  | "uploading"
  | "paused"
  | "needs_reselect"
  | "verifying"
  | "success"
  | "failed"
  | "cancelled";

type QueueItem = {
  key: string;
  file: File | null;
  uploadId: string | null;
  filename: string;
  testItemId: string;
  target: string;
  phase: QueuePhase;
  percent: number;
  error: unknown;
  cancelReason: string | null;
  displayName: string;
};

const UPLOAD_CONCURRENCY = 2;
const RETRY_LIMIT = 5;

type QueueCategory = "active" | "problem" | "completed";

function clipboardImages(clip: DataTransfer | null): File[] {
  if (clip === null) return [];
  const files = Array.from(clip.files ?? []);
  if (files.length === 0) {
    for (const item of Array.from(clip.items ?? [])) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file !== null) files.push(file);
    }
  }
  return files.filter((file) => file.type.startsWith("image/"));
}

function queueCategory(item: QueueItem): QueueCategory {
  if (item.phase === "success") return "completed";
  if (item.phase === "failed" || item.phase === "cancelled") return "problem";
  return "active";
}
const ICON_BUTTON_STYLE = { width: 44, height: 44 };
const QUEUE_POLL_MS = 2000;
const DEVICE_ID_STORAGE_KEY = "uavshield.uploadDeviceId";
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Temporary id of this device inside the upload session.
 *
 * It lives in sessionStorage only, so the computer side can number devices
 * without an account, a name, or an identity that survives the session.
 */
function temporaryDeviceId(): string {
  try {
    const stored = window.sessionStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (stored !== null && DEVICE_ID_PATTERN.test(stored)) return stored;
    const generated = `device-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
    window.sessionStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return "";
  }
}

function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) {
    return true;
  }
  return [
    "upload_offset_conflict",
    "upload_job_state",
    "upload_file_mismatch",
    // The inspector paused this destination: retrying in a loop would only
    // hit the same refusal until they resume receiving.
    "upload_destination_paused",
  ].every((code) => error.code !== code);
}

function percentOf(job: UploadJobResponse): number {
  return uploadPercent(job.confirmed_offset, job.size_bytes);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function browserReady(): boolean {
  return navigator.onLine !== false && document.visibilityState !== "hidden";
}

function waitForBrowserReady(): Promise<void> {
  if (browserReady()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const check = () => {
      if (!browserReady()) return;
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    document.addEventListener("visibilitychange", check);
  });
}

export function ExternalUploadPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [testItemId, setTestItemId] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine !== false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const enqueueFilesRef = useRef<(files: File[]) => void>(() => {});
  const startedRef = useRef<Set<string>>(new Set());
  const pausedRef = useRef<Set<string>>(new Set());
  const cancelledRef = useRef<Set<string>>(new Set());
  const counterRef = useRef(0);
  const [deviceId] = useState(temporaryDeviceId);
  const [destinationNotice, setDestinationNotice] = useState(false);
  const [queueTab, setQueueTab] = useState<QueueCategory>("active");
  const lastDestinationSignature = useRef<string | null>(null);
  const destinationSignatureReady = useRef(false);

  const destinationsQuery = useQuery({
    queryKey: ["upload-destinations", token],
    queryFn: () => fetchUploadDestinations(token),
    enabled: token !== "",
    retry: false,
    refetchInterval: 3000,
    refetchIntervalInBackground: true,
  });

  const unfinishedQuery = useQuery({
    queryKey: ["upload-jobs", token],
    queryFn: () => fetchUploadJobs(token),
    enabled: token !== "",
    retry: false,
    refetchInterval: queue.some((item) =>
      ["waiting", "uploading", "paused", "needs_reselect", "verifying"].includes(item.phase),
    )
      ? QUEUE_POLL_MS
      : false,
    refetchIntervalInBackground: true,
  });

  const destinations = destinationsQuery.data?.destinations ?? [];
  const projectName = destinationsQuery.data?.project_name ?? "";
  const selected = destinations.find((item) => item.test_item_id === testItemId) ?? null;
  const availableTargets = selected?.targets ?? [];
  const destinationReady = selected !== null && target !== null;
  const targetLabel = (value: string) => t(`inspectionWork.targets.${value}`);

  const destinationSignature = destinations
    .map((item) => `${item.test_item_id}:${item.targets.join(",")}`)
    .join("|");

  useEffect(() => {
    if (!destinationsQuery.isSuccess) return;
    const previous = lastDestinationSignature.current;
    lastDestinationSignature.current = destinationSignature;
    if (!destinationSignatureReady.current) {
      destinationSignatureReady.current = true;
      return;
    }
    if (previous !== destinationSignature) {
      // The inspector changed the enabled mode; queued batches keep their
      // snapshot, but the next batch must be chosen again.
      setDestinationNotice(true);
    }
  }, [destinationSignature, destinationsQuery.isSuccess]);

  useEffect(() => {
    if (selected === null) return;
    const targets = selected.targets as string[];
    if (targets.length === 1) {
      if (target !== targets[0]) {
        // A mode switch can reduce the destination to one work; adopt it.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setTarget(targets[0] ?? null);
      }
      return;
    }
    if (target !== null && !targets.includes(target)) {
      setTarget(null);
    }
  }, [selected, target]);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    const jobs = unfinishedQuery.data?.jobs ?? [];
    if (jobs.length === 0) {
      return;
    }
    // The server list is the authority for restored and remotely cancelled
    // jobs; merging it into the local queue is the sync point for that state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQueue((current) => {
      let changed = false;
      const refreshed = current.map((item) => {
        if (item.uploadId === null) return item;
        const job = jobs.find((entry) => entry.upload_id === item.uploadId);
        if (job === undefined) return item;
        if (job.status === "completed" && item.phase !== "success") {
          changed = true;
          return {
            ...item,
            phase: "success" as const,
            percent: 100,
            file: null,
          };
        }
        if (job.status === "cancelled" && item.phase !== "cancelled") {
          changed = true;
          return {
            ...item,
            phase: "cancelled" as const,
            percent: percentOf(job),
            file: null,
            cancelReason: job.cancel_reason ?? null,
          };
        }
        if (job.status === "failed" && item.phase !== "failed") {
          changed = true;
          return { ...item, phase: "failed" as const, percent: percentOf(job) };
        }
        if (job.status === "paused" && (item.phase === "uploading" || item.phase === "waiting")) {
          changed = true;
          return { ...item, phase: "paused" as const, percent: percentOf(job) };
        }
        if (job.status === "verifying" && item.phase !== "verifying") {
          changed = true;
          return { ...item, phase: "verifying" as const, percent: 100 };
        }
        return item;
      });
      const existing = new Set(
        current.map((item) => item.uploadId).filter((value): value is string => value !== null),
      );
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
          phase: "needs_reselect",
          percent: percentOf(job),
          error: null,
          cancelReason: null,
          displayName: "",
        }));
      if (!changed && additions.length === 0) {
        return current;
      }
      return [...refreshed, ...additions];
    });
  }, [unfinishedQuery.data]);

  function updateItem(key: string, patch: Partial<QueueItem>): void {
    setQueue((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  function testItemLabel(item: QueueItem): string {
    const destination = destinations.find((entry) => entry.test_item_id === item.testItemId);
    return destination === undefined
      ? item.testItemId
      : `${destination.test_item_id} ${destination.name}`;
  }

  function destinationText(item: QueueItem): string {
    return `${testItemLabel(item)} · ${targetLabel(item.target)}${destinationInactive(item) ? t("externalUpload.inactiveDestination") : ""}`;
  }

  /** A job restored after a mode switch keeps its fixed destination; when the
   * current mode no longer enables it, the row says so instead of presenting
   * the old work as if it were still offered for new batches. */
  function destinationInactive(item: QueueItem): boolean {
    const destination = destinations.find((entry) => entry.test_item_id === item.testItemId);
    return destination === undefined || !destination.targets.some((value) => value === item.target);
  }

  function handleTestItemChange(value: string): void {
    setTestItemId(value === "" ? null : value);
    const next = destinations.find((item) => item.test_item_id === value);
    setTarget(next !== undefined && next.targets.length === 1 ? (next.targets[0] ?? null) : null);
    setValidationMessage(null);
  }

  function enqueueFiles(files: File[]): void {
    if (files.length === 0) {
      return;
    }
    if (!destinationReady || selected === null || target === null) {
      setValidationMessage(t("externalUpload.chooseFileFirst"));
      return;
    }
    const snapshotItemId = selected.test_item_id;
    const snapshotTarget = target;
    const items = files.map<QueueItem>((file) => ({
      key: `upload-${counterRef.current++}`,
      file,
      uploadId: null,
      filename: file.name,
      testItemId: snapshotItemId,
      target: snapshotTarget,
      phase: "waiting",
      percent: 0,
      error: null,
      cancelReason: null,
      displayName: "",
    }));
    setQueue((current) => [...current, ...items]);
    setQueueTab("active");
    setValidationMessage(null);
  }

  function handleFilesChange(event: ChangeEvent<HTMLInputElement>): void {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    enqueueFiles(files);
  }

  enqueueFilesRef.current = enqueueFiles;

  useEffect(() => {
    function onPaste(event: ClipboardEvent): void {
      if (event.defaultPrevented) return;
      const pasted = clipboardImages(event.clipboardData);
      if (pasted.length === 0) return;
      event.preventDefault();
      enqueueFilesRef.current(pasted);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  function isCancelled(key: string): boolean {
    return cancelledRef.current.has(key);
  }

  function markStopped(item: QueueItem, job: UploadJobResponse): void {
    const cancelled = isCancelled(item.key);
    updateItem(item.key, {
      phase: cancelled ? "cancelled" : "paused",
      percent: percentOf(job),
      file: cancelled ? null : item.file,
      cancelReason: cancelled ? null : item.cancelReason,
    });
  }

  async function mayContinue(key: string): Promise<boolean> {
    while (!isCancelled(key) && !pausedRef.current.has(key)) {
      if (!browserReady()) {
        await waitForBrowserReady();
        continue;
      }
      return true;
    }
    return false;
  }

  async function uploadChunks(item: QueueItem, file: File, initial: UploadJobResponse) {
    let job = initial;
    while (job.confirmed_offset < job.size_bytes) {
      if (!(await mayContinue(item.key))) {
        markStopped(item, job);
        return;
      }
      const start = job.confirmed_offset;
      const end = Math.min(start + job.chunk_size, job.size_bytes);
      const chunk = file.slice(start, end);
      let attempt = 0;
      for (;;) {
        if (!(await mayContinue(item.key))) {
          markStopped(item, job);
          return;
        }
        try {
          job = await sendUploadChunk({
            token,
            uploadId: job.upload_id,
            offset: start,
            chunk,
          });
          break;
        } catch (error) {
          if (isCancelled(item.key)) {
            return;
          }
          if (pausedRef.current.has(item.key)) {
            markStopped(item, job);
            return;
          }
          // Losing the network or the phone going to standby is not a failed
          // attempt: wait for the page to be active again and retry free of charge.
          if (!browserReady()) {
            await waitForBrowserReady();
            continue;
          }
          if (!isTransient(error) || attempt >= RETRY_LIMIT) {
            throw error;
          }
          attempt += 1;
          await delay(250 * attempt);
        }
      }
      updateItem(item.key, { percent: percentOf(job) });
    }
    if (!(await mayContinue(item.key))) {
      markStopped(item, job);
      return;
    }
    updateItem(item.key, { phase: "verifying", percent: 100 });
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
    let activeUploadId = item.uploadId;
    try {
      const fingerprint = await computeFileFingerprint(item.file);
      if (isCancelled(item.key)) {
        return;
      }
      const job =
        activeUploadId === null
          ? await createUploadJob({
              token,
              testItemId: item.testItemId,
              target: item.target,
              file: item.file,
              fingerprint,
              deviceId,
            })
          : await reselectUploadJob({
              token,
              uploadId: activeUploadId,
              file: item.file,
              fingerprint,
            });
      activeUploadId = job.upload_id;
      if (isCancelled(item.key)) {
        await cancelUploadJob(token, activeUploadId).catch(() => undefined);
        return;
      }
      updateItem(item.key, { uploadId: job.upload_id, percent: percentOf(job) });
      if (job.status === "cancelled") {
        updateItem(item.key, {
          phase: "cancelled",
          percent: percentOf(job),
          file: null,
          cancelReason: job.cancel_reason ?? null,
        });
        return;
      }
      await uploadChunks(item, item.file, job);
    } catch (error) {
      if (isCancelled(item.key)) {
        return;
      }
      if (error instanceof ApiRequestError && error.code === "upload_file_mismatch") {
        updateItem(item.key, { phase: "needs_reselect", error });
        return;
      }
      if (
        activeUploadId !== null &&
        error instanceof ApiRequestError &&
        ["upload_job_state", "upload_job_not_found"].includes(error.code)
      ) {
        const serverJob = await fetchUploadJob(token, activeUploadId).catch(() => null);
        if (serverJob?.status === "cancelled") {
          updateItem(item.key, {
            phase: "cancelled",
            percent: percentOf(serverJob),
            file: null,
            cancelReason: serverJob.cancel_reason ?? null,
            error: null,
          });
          return;
        }
      }
      if (pausedRef.current.has(item.key)) {
        updateItem(item.key, { phase: "paused" });
        return;
      }
      updateItem(item.key, { phase: "failed", error });
    }
  }

  useEffect(() => {
    const running = queue.filter(
      (item) => item.phase === "uploading" || item.phase === "verifying",
    ).length;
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
    if (item.phase === "waiting") {
      pausedRef.current.add(item.key);
      updateItem(item.key, { phase: "paused" });
      return;
    }
    if (item.phase === "uploading") {
      pausedRef.current.add(item.key);
    }
  }

  function toggleAll(): void {
    const pausable = queue.filter((item) => item.phase === "waiting" || item.phase === "uploading");
    if (pausable.length > 0) {
      for (const item of pausable) {
        pausedRef.current.add(item.key);
        if (item.phase === "waiting") {
          updateItem(item.key, { phase: "paused" });
        }
      }
      return;
    }
    for (const item of queue) {
      if (item.phase !== "paused") continue;
      pausedRef.current.delete(item.key);
      startedRef.current.delete(item.key);
      updateItem(item.key, { phase: "waiting" });
    }
  }

  async function cancelItem(item: QueueItem): Promise<void> {
    cancelledRef.current.add(item.key);
    pausedRef.current.delete(item.key);
    startedRef.current.delete(item.key);
    if (item.uploadId !== null) {
      try {
        await cancelUploadJob(token, item.uploadId);
      } catch {
        // A job that already vanished is still cancelled from this page.
      }
    }
    updateItem(item.key, {
      phase: "cancelled",
      percent: 0,
      file: null,
      error: null,
      cancelReason: null,
    });
  }

  function requestCancel(item: QueueItem): void {
    Modal.confirm({
      title: t("externalUpload.cancelConfirmTitle"),
      content: t("externalUpload.cancelConfirmBody", { name: item.filename }),
      okText: t("externalUpload.cancelConfirmOk"),
      cancelText: t("externalUpload.cancelConfirmKeep"),
      okButtonProps: { danger: true },
      onOk: () => cancelItem(item),
    });
  }

  function reselect(item: QueueItem, file: File): void {
    startedRef.current.delete(item.key);
    pausedRef.current.delete(item.key);
    cancelledRef.current.delete(item.key);
    updateItem(item.key, { file, phase: "waiting", error: null });
  }

  function retryItem(item: QueueItem): void {
    if (item.file === null) return;
    startedRef.current.delete(item.key);
    pausedRef.current.delete(item.key);
    cancelledRef.current.delete(item.key);
    updateItem(item.key, { phase: "waiting", error: null });
  }

  function statusText(item: QueueItem): string {
    switch (item.phase) {
      case "waiting":
        return t("externalUpload.queueWaiting");
      case "uploading":
        return t("externalUpload.progress", { value: item.percent });
      case "paused":
        return t("externalUpload.queuePaused", { value: item.percent });
      case "needs_reselect":
        return t("externalUpload.needsReselect");
      case "verifying":
        return t("externalUpload.verifying");
      case "success":
        return t("externalUpload.uploadedAs", {
          name: item.displayName === "" ? item.filename : item.displayName,
        });
      case "failed":
        return t("externalUpload.uploadFailed");
      case "cancelled":
        return item.cancelReason === "inspector_cancelled"
          ? t("externalUpload.cancelledByInspector")
          : item.cancelReason === null
            ? t("externalUpload.cancelled")
            : t("externalUpload.cancelledWithReason", { reason: item.cancelReason });
    }
  }

  const successCount = queue.filter((item) => item.phase === "success").length;
  const failedCount = queue.filter((item) => item.phase === "failed").length;
  const pausableCount = queue.filter(
    (item) => item.phase === "waiting" || item.phase === "uploading",
  ).length;
  const queueGroups: Record<QueueCategory, QueueItem[]> = {
    active: queue.filter((item) => queueCategory(item) === "active"),
    problem: queue.filter((item) => queueCategory(item) === "problem"),
    completed: queue.filter((item) => queueCategory(item) === "completed"),
  };
  const categoryLabel = (category: QueueCategory): string => {
    if (category === "active") return t("externalUpload.queueActive");
    if (category === "problem") return t("externalUpload.queueProblem");
    return t("externalUpload.queueCompleted");
  };
  const visibleQueue = queueGroups[queueTab];
  const activeCount = queueGroups.active.length;
  const problemCount = queueGroups.problem.length;
  const completedCount = queueGroups.completed.length;
  const previousActiveCount = useRef(activeCount);

  useEffect(() => {
    const wasActive = previousActiveCount.current > 0;
    previousActiveCount.current = activeCount;
    // Only move away automatically when work just left the active tab. A
    // manual click on an empty tab stays there and shows the empty state.
    if (!wasActive || activeCount > 0 || queueTab !== "active") return;
    if (problemCount > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQueueTab("problem");
    } else if (completedCount > 0) {
      setQueueTab("completed");
    }
  }, [activeCount, completedCount, problemCount, queueTab]);

  const shell = (content: ReactNode) => (
    <section className="workspace external-upload-page">
      <header className="external-upload-header">
        <div>
          <h1>{t("externalUpload.title")}</h1>
          {projectName !== "" && (
            <p className="external-upload-project">
              <span>{t("externalUpload.projectLabel")}</span>
              <strong>{projectName}</strong>
            </p>
          )}
        </div>
      </header>
      {content}
    </section>
  );

  if (token === "") {
    return shell(<p className="external-upload-message">{t("externalUpload.missingToken")}</p>);
  }

  if (destinationsQuery.isPending) {
    return shell(<Spin tip={t("externalUpload.loading")} />);
  }

  if (destinationsQuery.isError && destinationsQuery.data === undefined) {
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
    <div className="external-upload-body">
      {!isOnline && <Alert type="warning" message={t("externalUpload.offline")} showIcon />}
      {destinationsQuery.isError && destinationsQuery.data !== undefined && (
        <Alert type="warning" message={t("externalUpload.destinationRefreshFailed")} showIcon />
      )}
      {destinationNotice && (
        <Alert
          type="info"
          message={t("externalUpload.destinationChanged")}
          showIcon
          closable
          onClose={() => setDestinationNotice(false)}
        />
      )}
      {destinations.length === 0 && (
        <p className="external-upload-message">{t("externalUpload.noDestinations")}</p>
      )}
      <section
        className="external-upload-destination"
        aria-label={t("externalUpload.destinationTitle")}
      >
        <h2>{t("externalUpload.destinationTitle")}</h2>
        <div className="external-upload-field">
          <label htmlFor="external-upload-test-item">{t("externalUpload.testItem")}</label>
          <select
            id="external-upload-test-item"
            value={testItemId ?? ""}
            onChange={(event) => handleTestItemChange(event.target.value)}
          >
            <option value="">{t("externalUpload.selectTestItem")}</option>
            {destinations.map((item) => (
              <option key={item.test_item_id} value={item.test_item_id}>
                {`${item.test_item_id} ${item.name}`}
              </option>
            ))}
          </select>
        </div>
        {availableTargets.length > 1 && (
          <div className="external-upload-field">
            <label htmlFor="external-upload-target">{t("externalUpload.target")}</label>
            <select
              id="external-upload-target"
              value={target ?? ""}
              onChange={(event) => {
                setTarget(event.target.value === "" ? null : event.target.value);
                setValidationMessage(null);
              }}
            >
              <option value="">{t("externalUpload.selectTarget")}</option>
              {availableTargets.map((value) => (
                <option key={value} value={value}>
                  {targetLabel(value)}
                </option>
              ))}
            </select>
          </div>
        )}
        {selected !== null && target !== null && (
          <div className="external-upload-fixed-destination">
            <span>{t("externalUpload.nextBatch")}</span>
            <strong>{`${selected.test_item_id} ${selected.name} · ${targetLabel(target)}`}</strong>
          </div>
        )}
        {selected !== null && target === null && availableTargets.length > 1 && (
          <p className="external-upload-hint">{t("externalUpload.chooseTargetHint")}</p>
        )}
        <p className="external-upload-hint">{t("externalUpload.batchHint")}</p>
      </section>

      <div className="external-upload-sources" aria-label={t("externalUpload.addFiles")}>
        <input
          ref={fileInputRef}
          className="external-upload-file-input"
          type="file"
          multiple
          aria-label={t("externalUpload.fileLabel")}
          onChange={handleFilesChange}
        />
        <button
          type="button"
          className="external-upload-source-button"
          disabled={!destinationReady}
          onClick={() => fileInputRef.current?.click()}
        >
          {t("externalUpload.addFiles")}
        </button>
        <p className="external-upload-hint">{t("externalUpload.addFilesHint")}</p>
        <textarea
          className="external-upload-paste-target"
          rows={2}
          aria-label={t("externalUpload.pasteLabel")}
          placeholder={t("externalUpload.pasteHint")}
          onPaste={(event) => {
            const pasted = clipboardImages(event.clipboardData);
            if (pasted.length === 0) return;
            event.preventDefault();
            enqueueFilesRef.current(pasted);
            event.currentTarget.value = "";
          }}
        />
      </div>
      {validationMessage !== null && <Alert type="error" message={validationMessage} showIcon />}

      {queue.length > 0 && (
        <section className="external-upload-queue" aria-label={t("externalUpload.queueLabel")}>
          <header className="external-upload-queue-header">
            <h2>{t("externalUpload.queueLabel")}</h2>
            <button
              type="button"
              className="external-upload-queue-toggle"
              onClick={toggleAll}
              disabled={pausableCount === 0 && !queue.some((item) => item.phase === "paused")}
            >
              {pausableCount > 0 ? t("externalUpload.pauseAll") : t("externalUpload.resumeAll")}
            </button>
          </header>
          <div
            className="external-upload-tabs"
            role="tablist"
            aria-label={t("externalUpload.queueLabel")}
          >
            {(["active", "problem", "completed"] as QueueCategory[]).map((category) => (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={queueTab === category}
                className={`external-upload-tab${queueTab === category ? " is-active" : ""}`}
                onClick={() => setQueueTab(category)}
              >
                {categoryLabel(category)}
                <span className="external-upload-tab-count">{queueGroups[category].length}</span>
              </button>
            ))}
          </div>
          <ul className="external-upload-list" role="tabpanel" aria-label={categoryLabel(queueTab)}>
            {visibleQueue.length === 0 && (
              <li className="external-upload-empty">{t("externalUpload.queueEmpty")}</li>
            )}
            {visibleQueue.map((item) => (
              <li key={item.key} className="external-upload-task">
                <div className="external-upload-task-top">
                  <div className="external-upload-task-heading">
                    <span
                      className="external-upload-name"
                      title={item.filename}
                      aria-label={item.filename}
                    >
                      {item.filename}
                    </span>
                    <span
                      className={`external-upload-status external-upload-status--${item.phase}`}
                    >
                      {statusText(item)}
                    </span>
                  </div>
                  <div className="external-upload-icon-actions">
                    {(item.phase === "waiting" ||
                      item.phase === "uploading" ||
                      item.phase === "paused") && (
                      <button
                        type="button"
                        className="external-upload-icon-button"
                        style={ICON_BUTTON_STYLE}
                        aria-label={
                          item.phase === "paused"
                            ? t("externalUpload.resume", { name: item.filename })
                            : t("externalUpload.pause", { name: item.filename })
                        }
                        title={
                          item.phase === "paused"
                            ? t("externalUpload.resume", { name: item.filename })
                            : t("externalUpload.pause", { name: item.filename })
                        }
                        onClick={() => togglePause(item)}
                      >
                        {item.phase === "paused" ? (
                          <PlayCircleOutlined aria-hidden="true" />
                        ) : (
                          <PauseOutlined aria-hidden="true" />
                        )}
                      </button>
                    )}
                    {item.phase !== "success" && item.phase !== "cancelled" && (
                      <button
                        type="button"
                        className="external-upload-icon-button external-upload-icon-button--danger"
                        style={ICON_BUTTON_STYLE}
                        aria-label={t("externalUpload.cancel", { name: item.filename })}
                        title={t("externalUpload.cancel", { name: item.filename })}
                        onClick={() => requestCancel(item)}
                      >
                        <CloseOutlined aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                <span
                  className="external-upload-task-destination"
                  title={destinationText(item)}
                  aria-label={destinationText(item)}
                >
                  {destinationText(item)}
                </span>
                <div
                  className="external-upload-progress"
                  role="progressbar"
                  aria-label={t("externalUpload.progress", { value: item.percent })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={item.percent}
                >
                  <span style={{ width: `${item.percent}%` }} />
                </div>
                {item.phase === "needs_reselect" && (
                  <div className="external-upload-reselect">
                    <span>{t("externalUpload.reselectHint", { value: item.percent })}</span>
                    <label className="external-upload-reselect-action">
                      {t("externalUpload.reselectAction")}
                      <input
                        className="external-upload-file-input"
                        type="file"
                        aria-label={t("externalUpload.reselectFile", { name: item.filename })}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file !== undefined) {
                            reselect(item, file);
                          }
                        }}
                      />
                    </label>
                  </div>
                )}
                {item.phase === "failed" && (
                  <div className="external-upload-failure">
                    <Alert type="error" message={translateApiError(t, item.error)} showIcon />
                    <button
                      type="button"
                      className="external-upload-retry"
                      onClick={() => retryItem(item)}
                    >
                      {t("externalUpload.retry")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {(successCount > 0 || failedCount > 0) && (
            <p className="external-upload-summary">
              {t("externalUpload.summary", { success: successCount, failed: failedCount })}
            </p>
          )}
        </section>
      )}
    </div>,
  );
}
