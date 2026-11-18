import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Spin } from "antd";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { translateApiError } from "../api/messages";
import { fetchUploadDestinations, uploadIngressMaterial } from "../api/uploadIngress";

type UploadOutcome =
  | { kind: "success"; name: string; testItem: string; target: string }
  | { kind: "failure"; message: string };

export function ExternalUploadPage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [testItemId, setTestItemId] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [outcome, setOutcome] = useState<UploadOutcome | null>(null);

  const destinationsQuery = useQuery({
    queryKey: ["upload-destinations", token],
    queryFn: () => fetchUploadDestinations(token),
    enabled: token !== "",
    retry: false,
  });

  const destinations = destinationsQuery.data?.destinations ?? [];
  const selected = destinations.find((item) => item.test_item_id === testItemId) ?? null;
  const targetLabel = (value: string) => t(`inspectionWork.targets.${value}`);

  async function handleUpload(): Promise<void> {
    if (token === "" || testItemId === null || target === null || file === null) {
      setOutcome({ kind: "failure", message: t("externalUpload.chooseFileFirst") });
      return;
    }
    setUploading(true);
    setOutcome(null);
    try {
      const record = await uploadIngressMaterial(token, {
        test_item_id: testItemId,
        target,
        file,
      });
      setOutcome({
        kind: "success",
        name: record.display_name,
        testItem: selected ? `${selected.test_item_id} ${selected.name}` : testItemId,
        target: targetLabel(target),
      });
      setFile(null);
    } catch (error) {
      setOutcome({ kind: "failure", message: translateApiError(t, error) });
    } finally {
      setUploading(false);
    }
  }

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
              setOutcome(null);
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
              setOutcome(null);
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
            type="file"
            aria-label={t("externalUpload.fileLabel")}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setOutcome(null);
            }}
          />
        </label>
      </div>
      <Button
        type="primary"
        onClick={() => void handleUpload()}
        loading={uploading}
        autoInsertSpace={false}
        disabled={selected === null || target === null || file === null}
      >
        {uploading ? t("externalUpload.uploading") : t("externalUpload.upload")}
      </Button>
      {outcome?.kind === "success" && (
        <Alert
          type="success"
          message={t("externalUpload.success", {
            name: outcome.name,
            testItem: outcome.testItem,
            target: outcome.target,
          })}
          showIcon
        />
      )}
      {outcome?.kind === "failure" && <Alert type="error" message={outcome.message} showIcon />}
    </div>,
  );
}
