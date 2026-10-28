import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { ServiceStatus } from "../components/ServiceStatus";
import { workspaces } from "../workspaces";

export function HomePage() {
  const { t } = useTranslation();

  return (
    <section className="home">
      <h1>{t("home.title")}</h1>
      <nav aria-label={t("home.entriesLabel")}>
        <ul className="home-entries">
          {workspaces.map((workspace) => (
            <li key={workspace.path}>
              <Link className="home-entry" to={workspace.path}>
                {t(workspace.key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <ServiceStatus />
    </section>
  );
}
