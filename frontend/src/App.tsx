import { useTranslation } from "react-i18next";
import { Link, Route, Routes } from "react-router-dom";

import { HomePage } from "./pages/HomePage";
import {
  NotFoundPage,
  ProjectCreatePage,
  ProjectInformationSettingsPage,
  ProjectOpenPage,
  StandardsPage,
} from "./pages/WorkspacePages";

export function App() {
  const { t } = useTranslation();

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
          <Route path="/projects/new" element={<ProjectCreatePage />} />
          <Route path="/projects/open" element={<ProjectOpenPage />} />
          <Route path="/standards" element={<StandardsPage />} />
          <Route
            path="/settings/project-information"
            element={<ProjectInformationSettingsPage />}
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
    </div>
  );
}
