import { Button, Dropdown } from "antd";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router-dom";

import { NavigationGuard } from "./components/NavigationGuard";
import { UnsavedChangesProvider } from "./unsavedChanges";
import { managementWorkspaces } from "./workspaces";

const compactHeaderQuery = "(max-width: 720px)";

function useCompactHeader(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia(compactHeaderQuery).matches);

  useEffect(() => {
    const mediaQuery = window.matchMedia(compactHeaderQuery);
    const updateCompact = (event: MediaQueryListEvent) => setCompact(event.matches);
    mediaQuery.addEventListener("change", updateCompact);
    return () => mediaQuery.removeEventListener("change", updateCompact);
  }, []);

  return compact;
}

function matchesWorkspace(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

export function App() {
  const { t } = useTranslation();
  const location = useLocation();
  const compactHeader = useCompactHeader();
  const activeWorkspace = managementWorkspaces.find((workspace) =>
    matchesWorkspace(location.pathname, workspace.path),
  );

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
          {compactHeader ? (
            <Dropdown
              menu={{
                items: managementWorkspaces.map((workspace) => ({
                  key: workspace.path,
                  label: <Link to={workspace.path}>{t(workspace.key)}</Link>,
                })),
                selectedKeys: activeWorkspace === undefined ? [] : [activeWorkspace.path],
              }}
              trigger={["click"]}
            >
              <Button className="app-management-trigger">{t("app.systemManagement")}</Button>
            </Dropdown>
          ) : (
            <nav className="app-navigation" aria-label={t("app.managementNavigation")}>
              {managementWorkspaces.map((workspace) => {
                const active = activeWorkspace?.path === workspace.path;
                return (
                  <Link
                    aria-current={active ? "page" : undefined}
                    className={`app-navigation-link${active ? " app-navigation-link--active" : ""}`}
                    key={workspace.path}
                    to={workspace.path}
                  >
                    {t(workspace.key)}
                  </Link>
                );
              })}
            </nav>
          )}
        </header>
        <main className="app-content">
          <Outlet />
        </main>
      </div>
      <NavigationGuard />
    </UnsavedChangesProvider>
  );
}
