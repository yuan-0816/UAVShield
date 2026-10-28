import { Alert, Button, Input } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import { pickFolder } from "../api/picker";
import { openProject } from "../api/projects";
import { WorkspaceShell } from "../components/WorkspaceShell";

export function ProjectOpenPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [path, setPath] = useState("");
  const [pickerState, setPickerState] = useState<"idle" | "picking">("idle");
  const [pickerMessage, setPickerMessage] = useState<string | null>(null);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  async function handlePickFolder(): Promise<void> {
    if (pickerState === "picking") return;
    setPickerState("picking");
    setPickerMessage(t("projectOpen.picking"));
    try {
      const result = await pickFolder();
      if (result.status === "selected" && result.path) {
        setPath(result.path);
        setPickerMessage(null);
        setFailureMessage(null);
      } else {
        setPickerMessage(t("projectOpen.pickerCanceled"));
      }
    } catch (error) {
      setPickerMessage(translateApiError(t, error));
    } finally {
      setPickerState("idle");
    }
  }

  async function handleOpen(): Promise<void> {
    if (path.trim() === "") {
      setFailureMessage(t("projectWorkspace.missingPath"));
      return;
    }
    setOpening(true);
    setFailureMessage(null);
    try {
      const opened = await openProject({ path });
      navigate(`/projects/workspace?path=${encodeURIComponent(opened.path)}`);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setFailureMessage(t(error.messageKey, error.params));
      } else {
        setFailureMessage(translateApiError(t, error));
      }
      setOpening(false);
    }
  }

  return (
    <WorkspaceShell title={t("projectOpen.title")}>
      {failureMessage !== null && <Alert type="error" message={failureMessage} showIcon />}
      <div data-field-path="path">
        <label>
          {t("projectOpen.path")}
          <Input
            value={path}
            placeholder={t("projectOpen.pathPlaceholder")}
            onChange={(event) => setPath(event.target.value)}
          />
        </label>
        <Button onClick={() => void handlePickFolder()} loading={pickerState === "picking"}>
          {t("projectOpen.pickFolder")}
        </Button>
        {pickerMessage !== null && <p>{pickerMessage}</p>}
      </div>
      <Button type="primary" onClick={() => void handleOpen()} loading={opening}>
        {opening ? t("projectOpen.opening") : t("projectOpen.open")}
      </Button>
    </WorkspaceShell>
  );
}
