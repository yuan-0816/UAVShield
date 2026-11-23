import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Progress, Spin } from "antd";
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { translateApiError } from "../api/messages";
import { fetchUploadDestinations, uploadIngressMaterial } from "../api/uploadIngress";

type QueuePhase = "waiting" | "uploading" | "success" | "failed";

type QueueItem = {
  key: string;
  file: File;
  /** Destination snapshot: switching the selectors mid-batch never moves
   * files that are already queued. */
  testItemId: string;
  target: string;
  testItemLabel: string;
  targetLabel: string;
  phase: QueuePhase;
  percent: number;
  error: unknown;
  displayName: string;
};

/** Controlled low concurrency: a large selection never floods the device. */
const UPLOAD_CONCURRENCY = 2;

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
  const counterRef = useRef(0);

  const destinationsQuery = useQuery({
    queryKey: ["upload-destinations", token],
    queryFn: () => fetchUploadDestinations(token),
    enabled: token !== "",
    retry: false,
  });

  const destinations = destinationsQuery.data?.destinations ?? [];
  const selected = destinations.find((item) => item.test_item_id === testItemId) ?? null;
  const targetLabel = (value: string) => t(`inspectionWork.targets.${value}`);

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

  async function runUpload(item: QueueItem): Promise<void> {
    updateItem(item.key, { phase: "uploading", percent: 0, error: null });
    try {
      const record = await uploadIngressMaterial({
        token,
        testItemId: item.testItemId,
        target: item.target,
        file: item.file,
        onProgress: (percent) => updateItem(item.key, { percent }),
      });
      updateItem(item.key, {
        phase: "success",
        percent: 100,
        error: null,
        displayName: record.display_name,
      });
    } catch (error) {
      updateItem(item.key, { phase: "failed", error });
    }
  }

  /** Start waiting items while fewer than the concurrency limit are running. */
  useEffect(() => {
    const running = queue.filter((item) => item.phase === "uploading").length;
    let slots = UPLOAD_CONCURRENCY - running;
    if (slots <= 0) return;
    for (const item of queue) {
      if (slots <= 0) break;
      if (item.phase !== "waiting" || startedRef.current.has(item.key)) continue;
      startedRef.current.add(item.key);
      slots -= 1;
      void runUpload(item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  function retryItem(key: string): void {
    startedRef.current.delete(key);
    updateItem(key, { phase: "waiting", percent: 0, error: null });
  }

  function retryFailed(): void {
    for (const item of queue) {
      if (item.phase === "failed") {
        retryItem(item.key);
      }
    }
  }

  const successCount = queue.filter((item) => item.phase === "success").length;
  const failedCount = queue.filter((item) => item.phase === "failed").length;
  const settled =
    queue.length > 0 && queue.every((item) => item.phase === "success" || item.phase === "failed");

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
              <span>{item.file.name}</span>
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
                  <Button onClick={() => retryItem(item.key)}>{t("externalUpload.retry")}</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {settled && (
        <p>{t("externalUpload.summary", { success: successCount, failed: failedCount })}</p>
      )}
      {failedCount > 0 && <Button onClick={retryFailed}>{t("externalUpload.retryFailed")}</Button>}
    </div>,
  );
}
