import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Route, Routes } from "react-router-dom";

import { HomePage } from "./pages/HomePage";
import { ProjectCreatePage } from "./pages/ProjectCreatePage";
import { ProjectInformationPage } from "./pages/ProjectInformationPage";
import { ProjectWorkspacePage } from "./pages/ProjectWorkspacePage";
import { StandardEditorPage } from "./pages/StandardEditorPage";
import { StandardsPage } from "./pages/StandardsPage";
import { NotFoundPage, WorkspacePage } from "./pages/WorkspacePage";
import { workspaces } from "./workspaces";

export function App() {
  const { t } = useTranslation();

  useEffect(() => {
    document.title = t("app.name");
  }, [t]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <Link className="app-brand" to="/">
          {t("app.name")}
        </Link>
      </header>
      <main className="app-content">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/standards" element={<StandardsPage />} />
          <Route path="/standards/:standardVersionId" element={<StandardEditorPage />} />
          <Route path="/settings/project-information" element={<ProjectInformationPage />} />
          <Route path="/projects/new" element={<ProjectCreatePage />} />
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
          {workspaces
            .filter(
              (workspace) =>
                workspace.path !== "/standards" &&
                workspace.path !== "/settings/project-information" &&
                workspace.path !== "/projects/new",
            )
            .map((workspace) => (
              <Route
                key={workspace.path}
                path={workspace.path}
                element={<WorkspacePage workspaceKey={workspace.key} />}
              />
            ))}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
    </div>
  );
}
