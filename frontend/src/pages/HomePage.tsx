import { Alert, Button } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { ApiRequestError } from "../api/client";
import { translateApiError } from "../api/messages";
import { pickFolder } from "../api/picker";
import { openProject } from "../api/projects";
import { ServiceStatus } from "../components/ServiceStatus";

type OpenState = "idle" | "picking" | "opening";

export function HomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [openState, setOpenState] = useState<OpenState>("idle");
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const busy = openState !== "idle";

  async function handleOpenProject(): Promise<void> {
    if (busy) return;
    setFailureMessage(null);
    setOpenState("picking");

    try {
      const result = await pickFolder();
      if (result.status !== "selected" || !result.path) {
        setOpenState("idle");
        return;
      }

      setOpenState("opening");
      const opened = await openProject({ path: result.path });
      navigate(`/projects/workspace?path=${encodeURIComponent(opened.path)}`);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setFailureMessage(t(error.messageKey, error.params));
      } else {
        setFailureMessage(translateApiError(t, error));
      }
      setOpenState("idle");
    }
  }

  return (
    <section className="home">
      <h1>{t("home.title")}</h1>
      <div className="home-primary">
        {failureMessage !== null && <Alert type="error" message={failureMessage} showIcon />}
        <nav className="home-actions" aria-label={t("home.entriesLabel")}>
          <Button
            type="primary"
            size="large"
            loading={busy}
            disabled={busy}
            onClick={() => void handleOpenProject()}
          >
            {openState === "picking"
              ? t("projectOpen.picking")
              : openState === "opening"
                ? t("projectOpen.opening")
                : t("workspaces.openProject")}
          </Button>
          <Button size="large" disabled={busy} onClick={() => navigate("/projects/new")}>
            {t("workspaces.createProject")}
          </Button>
        </nav>
      </div>
      <ServiceStatus />
    </section>
  );
}
