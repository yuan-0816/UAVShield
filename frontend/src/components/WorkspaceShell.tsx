import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

type WorkspaceShellProps = {
  title: string;
  backTo?: string;
  backLabelKey?: string;
  children?: ReactNode;
};

export function WorkspaceShell({
  title,
  backTo,
  backLabelKey = "app.backToHome",
  children,
}: WorkspaceShellProps) {
  const { t } = useTranslation();

  return (
    <section className="workspace">
      <header className="workspace-header">
        <h1>{title}</h1>
        {backTo !== undefined && (
          <Link className="workspace-back" to={backTo}>
            {t(backLabelKey)}
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}
