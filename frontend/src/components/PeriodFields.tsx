import { Button, DatePicker } from "antd";
import { useTranslation } from "react-i18next";

import {
  hourOnlyTime,
  periodToPicker,
  pickerToPeriod,
  taipeiNowHour,
  type PeriodIssue,
} from "../period";

type PeriodFieldsProps = {
  start: string | null;
  end: string | null;
  onChange: (start: string | null, end: string | null) => void;
  /** Matches the backend issue field path so save errors focus these inputs. */
  fieldPath: string;
  disabled?: boolean;
  issue?: PeriodIssue | null;
};

/** Two date-time pickers with whole-hour precision and Taipei "now" helpers. */
export function PeriodFields({
  start,
  end,
  onChange,
  fieldPath,
  disabled = false,
  issue = null,
}: PeriodFieldsProps) {
  const { t } = useTranslation();

  return (
    <div data-field-path={fieldPath}>
      <div data-field-path={`${fieldPath}.start`}>
        <label>
          <span>{t("inspectionPeriod.start")}</span>
          <DatePicker
            showTime={hourOnlyTime}
            format="YYYY-MM-DD HH:mm"
            value={periodToPicker(start)}
            onChange={(picked) => onChange(pickerToPeriod(picked), end)}
            disabled={disabled}
            allowClear
          />
        </label>
        <Button
          size="small"
          onClick={() => onChange(pickerToPeriod(taipeiNowHour()), end)}
          disabled={disabled}
        >
          {t("inspectionPeriod.now")}
        </Button>
      </div>
      <div data-field-path={`${fieldPath}.end`}>
        <label>
          <span>{t("inspectionPeriod.end")}</span>
          <DatePicker
            showTime={hourOnlyTime}
            format="YYYY-MM-DD HH:mm"
            value={periodToPicker(end)}
            onChange={(picked) => onChange(start, pickerToPeriod(picked))}
            disabled={disabled}
            allowClear
          />
        </label>
        <Button
          size="small"
          onClick={() => onChange(start, pickerToPeriod(taipeiNowHour()))}
          disabled={disabled}
        >
          {t("inspectionPeriod.now")}
        </Button>
      </div>
      {issue !== null && <p role="alert">{t(`errors.inspectionPeriod.${issue}`)}</p>}
    </div>
  );
}
