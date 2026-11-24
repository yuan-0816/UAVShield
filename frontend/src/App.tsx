import { Button, Dropdown } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation } from "react-router-dom";

import { NavigationGuard } from "./components/NavigationGuard";
import { UnsavedChangesProvider } from "./unsavedChanges";
import { managementWorkspaces } from "./workspaces";

const compactHeaderQuery = "(max-width: 720px)";
const PROJECT_WORKSPACE_PATH = "/projects/workspace";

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
  // 專案模式：單列頁首改由專案頁面把專案名稱、入口與狀態 portal 進來
  //（票 35），系統管理入口在寬度不足時收進「更多」。
  const projectMode = matchesWorkspace(location.pathname, PROJECT_WORKSPACE_PATH);
  // 三個插槽的 DOM 節點以狀態保存並經 context 提供給專案頁面，
  // 讓頁首仍由 App 擁有、內容由專案資料決定。
  const [contextSlot, setContextSlot] = useState<HTMLElement | null>(null);
  const [navSlot, setNavSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const headerSlots = useMemo(
    () => ({ context: contextSlot, nav: navSlot, actions: actionsSlot }),
    [contextSlot, navSlot, actionsSlot],
  );

  useEffect(() => {
    document.title = t("app.name");
  }, [t]);

  const brand = (
    <Link className="app-brand" to="/">
      {t("app.name")}
    </Link>
  );

  return (
    <UnsavedChangesProvider>
      <div className={`app-shell${projectMode ? " app-shell--project" : ""}`}>
        <header className={`app-header${projectMode ? " app-header--project" : ""}`}>
          {projectMode ? (
            <div className="app-brand-context">
              {brand}
              <span className="app-header-divider" aria-hidden="true" />
              <div className="app-header-slot" data-project-slot="context" ref={setContextSlot} />
            </div>
          ) : (
            brand
          )}
          {projectMode ? (
            <>
              <div className="app-header-slot" data-project-slot="nav" ref={setNavSlot} />
              <div className="app-header-slot" data-project-slot="actions" ref={setActionsSlot} />
            </>
          ) : compactHeader ? (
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
          <Outlet context={headerSlots} />
        </main>
      </div>
      <NavigationGuard />
    </UnsavedChangesProvider>
  );
}
