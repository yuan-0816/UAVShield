import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal, QRCode, Select, Spin } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { translateApiError } from "../api/messages";
import { fetchUploadSession, refreshUploadSession } from "../api/projects";

type ExternalUploadQrProps = {
  projectPath: string;
  /** 對話框由頁首（含「更多」入口）控管；按鈕只負責要求開啟。 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export const UPLOAD_ADDRESS_STORAGE_KEY = "uavshield.upload-address";

function readStoredAddress(): string | null {
  try {
    return window.localStorage.getItem(UPLOAD_ADDRESS_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeAddress(address: string): void {
  try {
    window.localStorage.setItem(UPLOAD_ADDRESS_STORAGE_KEY, address);
  } catch {
    // A blocked localStorage only loses the remembered choice.
  }
}

/**
 * Publishes the upload link of the current project session: the QR code and
 * the copy button always carry the same URL, valid until the project closes.
 * The chosen network address only changes the displayed link; the session
 * token stays the same across addresses.
 */
export function ExternalUploadQr({ projectPath, open, onOpenChange }: ExternalUploadQrProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [chosenAddress, setChosenAddress] = useState<string | null>(readStoredAddress);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<unknown>(null);

  const sessionQuery = useQuery({
    queryKey: ["upload-session", projectPath],
    queryFn: () => fetchUploadSession(projectPath),
    enabled: open,
    retry: false,
  });

  const addresses = sessionQuery.data?.addresses ?? [];
  const usable = addresses.filter((entry) => entry.available && entry.url !== null);
  const rememberedMissing =
    chosenAddress !== null && !usable.some((entry) => entry.address === chosenAddress);
  const selectedAddress = rememberedMissing ? null : (chosenAddress ?? usable[0]?.address ?? null);
  const selected = usable.find((entry) => entry.address === selectedAddress) ?? null;
  const url = selected?.url ?? null;

  function chooseAddress(address: string): void {
    setChosenAddress(address);
    storeAddress(address);
    setCopied(false);
  }

  async function handleRefresh(): Promise<void> {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const refreshed = await refreshUploadSession(projectPath);
      queryClient.setQueryData(["upload-session", projectPath], refreshed);
    } catch (error) {
      setRefreshError(error);
    } finally {
      setRefreshing(false);
    }
  }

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
        {sessionQuery.isSuccess && addresses.length === 0 && (
          <Alert type="warning" message={t("projectWorkspace.qrUpload.noAddress")} showIcon />
        )}
        {sessionQuery.isSuccess && addresses.length > 0 && (
          <div>
            <label>
              {t("projectWorkspace.qrUpload.address")}
              <Select
                aria-label={t("projectWorkspace.qrUpload.address")}
                value={selectedAddress ?? undefined}
                placeholder={t("projectWorkspace.qrUpload.address")}
                onChange={chooseAddress}
                options={addresses.map((entry) => ({
                  value: entry.address,
                  disabled: !entry.available || entry.url === null,
                  label:
                    entry.available && entry.url !== null
                      ? entry.address
                      : t("projectWorkspace.qrUpload.addressUnavailable", {
                          address: entry.address,
                        }),
                }))}
              />
            </label>
            <Button loading={refreshing} onClick={() => void handleRefresh()}>
              {t("projectWorkspace.qrUpload.refreshAddress")}
            </Button>
            {refreshError !== null && (
              <Alert
                type="error"
                message={t("projectWorkspace.qrUpload.refreshFailed")}
                description={translateApiError(t, refreshError)}
                showIcon
              />
            )}
            {rememberedMissing && (
              <Alert
                type="warning"
                message={t("projectWorkspace.qrUpload.addressMissing")}
                showIcon
              />
            )}
            {url !== null && (
              <>
                <QRCode value={url} size={210} />
                <p>{t("projectWorkspace.qrUpload.hint")}</p>
                <p aria-label={t("projectWorkspace.qrUpload.linkLabel")}>{url}</p>
                <Button onClick={() => void handleCopy()}>
                  {copied
                    ? t("projectWorkspace.qrUpload.copied")
                    : t("projectWorkspace.qrUpload.copy")}
                </Button>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
