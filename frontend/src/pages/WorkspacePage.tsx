import { useTranslation } from "react-i18next";

import { WorkspaceShell } from "../components/WorkspaceShell";

type WorkspacePageProps = {
  workspaceKey: string;
};

export function WorkspacePage({ workspaceKey }: WorkspacePageProps) {
  const { t } = useTranslation();
  return <WorkspaceShell title={t(workspaceKey)} />;
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return <WorkspaceShell title={t("errors.notFound")} />;
}
