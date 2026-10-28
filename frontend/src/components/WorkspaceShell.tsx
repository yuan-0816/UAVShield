import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

type WorkspaceShellProps = {
  title: string;
  children?: ReactNode;
};

export function WorkspaceShell({ title, children }: WorkspaceShellProps) {
  const { t } = useTranslation();

  return (
    <section className="workspace">
      <header className="workspace-header">
        <h1>{title}</h1>
        <Link className="workspace-back" to="/">
          {t("app.backToHome")}
        </Link>
      </header>
      {children}
    </section>
  );
}
