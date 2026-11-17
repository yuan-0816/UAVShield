import { useTranslation } from "react-i18next";

import type { ProjectSection } from "../components/ProjectMainNav";

type ProjectWorkspaceOverviewProps = {
  onNavigate: (section: ProjectSection) => void;
};

export function ProjectWorkspaceOverview({ onNavigate }: ProjectWorkspaceOverviewProps) {
  const { t } = useTranslation();

  return (
    <section aria-label={t("projectWorkspace.overview.title")}>
      <h2>{t("projectWorkspace.overview.title")}</h2>
      <p>{t("projectWorkspace.overview.hint")}</p>
      <ul className="project-overview-entries">
        <li>
          <button type="button" onClick={() => onNavigate("info")}>
            {t("projectWorkspace.overview.enterInfo")}
          </button>
        </li>
        <li>
          <button type="button" onClick={() => onNavigate("inspection")}>
            {t("projectWorkspace.overview.enterInspection")}
          </button>
        </li>
      </ul>
    </section>
  );
}
