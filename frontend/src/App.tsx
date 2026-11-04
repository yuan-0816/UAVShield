import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet } from "react-router-dom";

import { NavigationGuard } from "./components/NavigationGuard";
import { UnsavedChangesProvider } from "./unsavedChanges";

export function App() {
  const { t } = useTranslation();

  useEffect(() => {
    document.title = t("app.name");
  }, [t]);

  return (
    <UnsavedChangesProvider>
      <div className="app-shell">
        <header className="app-header">
          <Link className="app-brand" to="/">
            {t("app.name")}
          </Link>
        </header>
        <main className="app-content">
          <Outlet />
        </main>
      </div>
      <NavigationGuard />
    </UnsavedChangesProvider>
  );
}
