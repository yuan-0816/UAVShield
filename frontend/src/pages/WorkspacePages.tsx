import { useTranslation } from "react-i18next";

import { WorkspaceShell } from "../components/WorkspaceShell";

export function ProjectCreatePage() {
  const { t } = useTranslation();
  return <WorkspaceShell title={t("workspace.createProject")} />;
}

export function ProjectOpenPage() {
  const { t } = useTranslation();
  return <WorkspaceShell title={t("workspace.openProject")} />;
}

export function StandardsPage() {
  const { t } = useTranslation();
  return <WorkspaceShell title={t("workspace.standards")} />;
}

export function ProjectInformationSettingsPage() {
  const { t } = useTranslation();
  return <WorkspaceShell title={t("workspace.projectInformation")} />;
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return <WorkspaceShell title={t("errors.notFound")} />;
}
