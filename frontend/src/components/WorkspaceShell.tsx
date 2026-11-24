import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

type WorkspaceShellProps = {
  title: string;
  backTo?: string;
  backLabelKey?: string;
  /** 專案模式的頁首由單列 app-header 承擔（票 35），不再渲染 workspace-header。 */
  showHeader?: boolean;
  children?: ReactNode;
};

export function WorkspaceShell({
  title,
  backTo,
  backLabelKey = "app.backToHome",
  showHeader = true,
  children,
}: WorkspaceShellProps) {
  const { t } = useTranslation();

  return (
    <section className="workspace">
      {showHeader && (
        <header className="workspace-header">
          <h1>{title}</h1>
          {backTo !== undefined && (
            <Link className="workspace-back" to={backTo}>
              {t(backLabelKey)}
            </Link>
          )}
        </header>
      )}
      {children}
    </section>
  );
}
