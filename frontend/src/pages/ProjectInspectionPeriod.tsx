import { useTranslation } from "react-i18next";

import { PeriodFields } from "../components/PeriodFields";
import type { PeriodIssue } from "../period";

type ProjectInspectionPeriodProps = {
  start: string | null;
  end: string | null;
  onChange: (start: string | null, end: string | null) => void;
  issue: PeriodIssue | null;
};

/** Project info section that edits the project-wide default inspection period. */
export function ProjectInspectionPeriod({
  start,
  end,
  onChange,
  issue,
}: ProjectInspectionPeriodProps) {
  const { t } = useTranslation();

  return (
    <section aria-label={t("inspectionPeriod.defaultTitle")}>
      <h2>{t("inspectionPeriod.defaultTitle")}</h2>
      <p>{t("inspectionPeriod.defaultDescription")}</p>
      <PeriodFields
        start={start}
        end={end}
        onChange={onChange}
        fieldPath="inspection_period"
        issue={issue}
      />
    </section>
  );
}
