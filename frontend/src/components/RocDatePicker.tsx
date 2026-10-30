import { Button, Popover, Select } from "antd";
import type { Dayjs } from "dayjs";
import dayjs from "dayjs";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

const ROC_YEAR_FORMAT = new Intl.DateTimeFormat("zh-TW-u-ca-roc", { year: "numeric" });
const ROC_MONTH_FORMAT = new Intl.DateTimeFormat("zh-TW-u-ca-roc", { month: "long" });
const WEEKDAY_FORMAT = new Intl.DateTimeFormat("zh-TW", { weekday: "narrow" });
// 2024-01-01 is a Monday; used only to derive the Monday-first weekday labels.
const MONDAY = new Date(2024, 0, 1);

function parseDateStrict(raw: string): Dayjs | null {
  const text = raw.trim();
  if (text === "") {
    return null;
  }
  const parsed = dayjs(text, "YYYY-MM-DD", true);
  return parsed.isValid() ? parsed : null;
}

function startOfCalendarGrid(view: Dayjs): Dayjs {
  const first = view.startOf("month");
  // Monday-first grid: day() 0 is Sunday.
  const lead = (first.day() + 6) % 7;
  return first.subtract(lead, "day");
}

type RocDatePickerProps = {
  id?: string;
  value: string;
  disabled?: boolean;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
};

export function RocDatePicker({
  id,
  value,
  disabled = false,
  ariaInvalid,
  ariaDescribedBy,
  onChange,
  onBlur,
}: RocDatePickerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== syncedValue) {
    setSyncedValue(value);
    setText(value);
  }
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<Dayjs>(() => parseDateStrict(value) ?? dayjs());

  function handleOpenChange(next: boolean): void {
    if (next) {
      setView(parseDateStrict(value) ?? dayjs());
    }
    setOpen(next);
  }

  function commit(raw: string): void {
    const parsed = parseDateStrict(raw);
    if (parsed !== null || raw.trim() === "") {
      onChange(parsed === null ? "" : parsed.format("YYYY-MM-DD"));
      setText(parsed === null ? "" : parsed.format("YYYY-MM-DD"));
    } else {
      setText(value);
    }
  }

  function pick(day: Dayjs): void {
    const formatted = day.format("YYYY-MM-DD");
    setText(formatted);
    onChange(formatted);
    setOpen(false);
  }

  const rocYears = useMemo(() => {
    const thisYear = dayjs().year() - 1911;
    const years: number[] = [];
    for (let roc = thisYear - 40; roc <= thisYear + 10; roc += 1) {
      years.push(roc);
    }
    return years;
  }, []);

  const gridStart = startOfCalendarGrid(view);
  const days: Dayjs[] = useMemo(
    () => Array.from({ length: 42 }, (_, index) => gridStart.add(index, "day")),
    [gridStart],
  );
  const weekdays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const date = new Date(MONDAY);
        date.setDate(date.getDate() + index);
        return WEEKDAY_FORMAT.format(date);
      }),
    [],
  );
  const selected = parseDateStrict(value);

  return (
    <span className="roc-date-picker">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        aria-invalid={ariaInvalid ? true : undefined}
        aria-describedby={ariaDescribedBy}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          commit(text);
          onBlur?.();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit((event.target as HTMLInputElement).value);
          }
          if (event.key === "Escape") {
            setText(value);
          }
        }}
      />
      <Popover
        open={open}
        trigger="click"
        placement="bottomLeft"
        onOpenChange={handleOpenChange}
        content={
          <div role="dialog" aria-label={t("standards.editor.releaseDate")}>
            <div className="roc-date-picker-header">
              <Button
                size="small"
                aria-label={t("standards.editor.rocPickerPrevMonth")}
                onClick={() => setView((current) => current.subtract(1, "month"))}
              >
                ‹
              </Button>
              <Select
                aria-label={t("standards.editor.rocPickerYear")}
                value={view.year() - 1911}
                onChange={(rocYear: number) => {
                  setView((current) => current.year(rocYear + 1911));
                }}
                options={rocYears.map((roc) => ({
                  value: roc,
                  label: ROC_YEAR_FORMAT.format(new Date(roc + 1911, 0, 1)),
                }))}
              />
              <Select
                aria-label={t("standards.editor.rocPickerMonth")}
                value={view.month()}
                onChange={(month: number) => {
                  setView((current) => current.month(month));
                }}
                options={Array.from({ length: 12 }, (_, index) => ({
                  value: index,
                  label: ROC_MONTH_FORMAT.format(new Date(view.year(), index, 1)),
                }))}
              />
              <Button
                size="small"
                aria-label={t("standards.editor.rocPickerNextMonth")}
                onClick={() => setView((current) => current.add(1, "month"))}
              >
                ›
              </Button>
            </div>
            <div className="roc-date-picker-grid" role="grid">
              <div className="roc-date-picker-weekdays" role="row">
                {weekdays.map((name, index) => (
                  <span key={index} role="columnheader">
                    {name}
                  </span>
                ))}
              </div>
              {Array.from({ length: 6 }, (_, week) => (
                <div key={week} role="row">
                  {days.slice(week * 7, week * 7 + 7).map((day) => {
                    const isCurrentMonth = day.month() === view.month();
                    const isSelected =
                      selected !== null && day.format("YYYY-MM-DD") === selected.format("YYYY-MM-DD");
                    return (
                      <button
                        key={day.format("YYYY-MM-DD")}
                        type="button"
                        role="gridcell"
                        aria-selected={isSelected}
                        aria-label={`${ROC_YEAR_FORMAT.format(day.toDate())}${ROC_MONTH_FORMAT.format(day.toDate())}${day.date()}日`}
                        disabled={!isCurrentMonth}
                        className={
                          isSelected
                            ? "roc-date-picker-day roc-date-picker-day-selected"
                            : "roc-date-picker-day"
                        }
                        onClick={() => pick(day)}
                      >
                        {day.date()}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        }
      >
        <Button
          size="small"
          disabled={disabled}
          onClick={() => setOpen((current) => !current)}
        >
          {t("standards.editor.releaseDatePickerOpen")}
        </Button>
      </Popover>
    </span>
  );
}
