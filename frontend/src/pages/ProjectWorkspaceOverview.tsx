import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { fetchInspectionWorkspace } from "../api/inspectionWork";
import type { ProjectSection } from "../components/projectSections";

type ProjectWorkspaceOverviewProps = {
  projectPath: string;
  onNavigate: (section: ProjectSection) => void;
};

type ProgressSummaryProps = {
  name: string;
  completed: number;
  total: number;
  inProgress: number;
};

/** Counts, bar and the secondary in-progress number of one progress row.
  The in-progress count never feeds the bar: only completed does. */
function ProgressSummary({ name, completed, total, inProgress }: ProgressSummaryProps) {
  const { t } = useTranslation();
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  const completedOf = t("projectWorkspace.overview.completedOf", { completed, total });

  return (
    <>
      <h4>{name}</h4>
      <p>{completedOf}</p>
      <div
        className="project-overview-bar"
        role="progressbar"
        aria-label={t("projectWorkspace.overview.progressLabel", { name })}
        aria-valuemin={0}
        aria-valuemax={Math.max(total, 1)}
        aria-valuenow={completed}
        aria-valuetext={completedOf}
      >
        <span className="project-overview-bar-fill" style={{ width: `${percent}%` }} />
      </div>
      <p className="project-overview-in-progress">
        {t("projectWorkspace.overview.inProgress", { count: inProgress })}
      </p>
    </>
  );
}

export function ProjectWorkspaceOverview({
  projectPath,
  onNavigate,
}: ProjectWorkspaceOverviewProps) {
  const { t } = useTranslation();
  const targetsLabelId = useId();
  const chaptersLabelId = useId();
  const workspaceQuery = useQuery({
    queryKey: ["inspection-workspace", projectPath],
    queryFn: () => fetchInspectionWorkspace(projectPath),
    retry: false,
  });
  const progress = workspaceQuery.data?.progress;

  return (
    <section aria-label={t("projectWorkspace.overview.title")}>
      <h2>{t("projectWorkspace.overview.title")}</h2>
      <p>{t("projectWorkspace.overview.hint")}</p>
      {workspaceQuery.isPending && <p>{t("projectWorkspace.loading")}</p>}
      {workspaceQuery.isError && <p role="alert">{t("projectWorkspace.overview.loadFailed")}</p>}
      {progress && (
        <>
          <h3 id={targetsLabelId}>{t("projectWorkspace.overview.targetsHeading")}</h3>
          <ul className="project-overview-progress" aria-labelledby={targetsLabelId}>
            {progress.targets.map((row) => (
              <li key={row.target} className="project-overview-card">
                <ProgressSummary
                  name={t(`inspectionWork.targets.${row.target}`)}
                  completed={row.completed}
                  total={row.total}
                  inProgress={row.in_progress}
                />
              </li>
            ))}
          </ul>
          <h3 id={chaptersLabelId}>{t("projectWorkspace.overview.chaptersHeading")}</h3>
          <ul className="project-overview-progress" aria-labelledby={chaptersLabelId}>
            {progress.chapters.map((row) => (
              <li key={row.chapter_id} className="project-overview-card">
                <ProgressSummary
                  name={row.name}
                  completed={row.completed}
                  total={row.total}
                  inProgress={row.in_progress}
                />
              </li>
            ))}
          </ul>
        </>
      )}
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
