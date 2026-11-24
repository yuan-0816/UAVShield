import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Modal, QRCode, Spin } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { translateApiError } from "../api/messages";
import { fetchUploadSession } from "../api/projects";

type ExternalUploadQrProps = {
  projectPath: string;
  /** 對話框由頁首（含「更多」入口）控管；按鈕只負責要求開啟。 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Publishes the upload link of the current project session: the QR code and
 * the copy button always carry the same URL, valid until the project closes.
 */
export function ExternalUploadQr({ projectPath, open, onOpenChange }: ExternalUploadQrProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const sessionQuery = useQuery({
    queryKey: ["upload-session", projectPath],
    queryFn: () => fetchUploadSession(projectPath),
    enabled: open,
    retry: false,
  });
  const url = sessionQuery.data?.url ?? null;

  async function handleCopy(): Promise<void> {
    if (url === null) {
      return;
    }
    try {
      if (!navigator.clipboard) {
        setCopied(false);
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div>
      <Button onClick={() => onOpenChange(true)}>{t("projectWorkspace.qrUpload.open")}</Button>
      <Modal
        open={open}
        title={t("projectWorkspace.qrUpload.title")}
        footer={null}
        onCancel={() => onOpenChange(false)}
      >
        {sessionQuery.isPending && <Spin tip={t("projectWorkspace.qrUpload.loading")} />}
        {sessionQuery.isError && (
          <Alert type="error" message={translateApiError(t, sessionQuery.error)} showIcon />
        )}
        {url !== null && (
          <div>
            <QRCode value={url} size={210} />
            <p>{t("projectWorkspace.qrUpload.hint")}</p>
            <p aria-label={t("projectWorkspace.qrUpload.linkLabel")}>{url}</p>
            <Button onClick={() => void handleCopy()}>
              {copied ? t("projectWorkspace.qrUpload.copied") : t("projectWorkspace.qrUpload.copy")}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
