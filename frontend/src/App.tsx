import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Route, Routes } from "react-router-dom";

import { HomePage } from "./pages/HomePage";
import { ProjectCreatePage } from "./pages/ProjectCreatePage";
import { ProjectInformationPage } from "./pages/ProjectInformationPage";
import { ProjectOpenPage } from "./pages/ProjectOpenPage";
import { ProjectWorkspacePage } from "./pages/ProjectWorkspacePage";
import { StandardEditorPage } from "./pages/StandardEditorPage";
import { StandardsPage } from "./pages/StandardsPage";
import { NotFoundPage } from "./pages/WorkspacePage";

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
          <Route path="/projects/open" element={<ProjectOpenPage />} />
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
    </div>
  );
}
