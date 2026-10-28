import { Tabs } from "antd";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";

import type { ProjectCreateResponse } from "../api/projects";
import { WorkspaceShell } from "../components/WorkspaceShell";

export function ProjectWorkspacePage() {
  const { t } = useTranslation();
  const location = useLocation();
  const created = isProjectCreateResponse(location.state) ? location.state : null;

  return (
    <WorkspaceShell title={t("projectWorkspace.title")}>
      {created && (
        <dl>
          <dt>{t("projectWorkspace.projectId")}</dt>
          <dd>{created.project_id}</dd>
          <dt>{t("projectWorkspace.path")}</dt>
          <dd>{created.path}</dd>
          <dt>{t("projectWorkspace.standard")}</dt>
          <dd>{`${created.standard_id} ${created.standard_version}`}</dd>
        </dl>
      )}
      <Tabs
        items={[
          {
            key: "info",
            label: t("projectWorkspace.infoTab"),
            children: <p>{t("projectWorkspace.comingSoon")}</p>,
          },
          {
            key: "scope",
            label: t("projectWorkspace.scopeTab"),
            children: <p>{t("projectWorkspace.comingSoon")}</p>,
          },
        ]}
      />
    </WorkspaceShell>
  );
}

function isProjectCreateResponse(value: unknown): value is ProjectCreateResponse {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["project_id"] === "string" &&
    typeof record["path"] === "string" &&
    typeof record["standard_id"] === "string" &&
    typeof record["standard_version"] === "string"
  );
}
