import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { ServiceStatus } from "../components/ServiceStatus";

const entries = [
  { to: "/projects/new", key: "home.entries.createProject" },
  { to: "/projects/open", key: "home.entries.openProject" },
  { to: "/standards", key: "home.entries.standards" },
  { to: "/settings/project-information", key: "home.entries.projectInformation" },
] as const;

export function HomePage() {
  const { t } = useTranslation();

  return (
    <section className="home">
      <h1>{t("home.title")}</h1>
      <nav aria-label={t("home.entriesLabel")}>
        <ul className="home-entries">
          {entries.map((entry) => (
            <li key={entry.to}>
              <Link className="home-entry" to={entry.to}>
                {t(entry.key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <ServiceStatus />
    </section>
  );
}
