import { Button } from "antd";
import { useTranslation } from "react-i18next";

import type { BlockingUpload } from "../api/inspectionWork";

/**
 * Warning shown in the canvas toolbar when the current work still has
 * unfinished uploads (ticket 08).
 *
 * Completion stays clickable; this list explains why the backend refused and
 * offers the three ways out: wait, pause new external uploads, or cancel the
 * unfinished jobs after an explicit confirmation.
 */
export function InspectionUploadWarningContent({
  jobs,
  paused,
  onOpenCenter,
  onTogglePause,
  onCancelAll,
}: {
  jobs: BlockingUpload[];
  paused: boolean;
  onOpenCenter: () => void;
  onTogglePause: () => void;
  onCancelAll: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="dialog"
      aria-label={t("inspectionWork.uploadWarning.title")}
      className="inspection-upload-warning"
    >
      <p>
        {jobs.length > 0
          ? t("inspectionWork.uploadWarning.hint", { count: jobs.length })
          : t("inspectionWork.uploadWarning.pausedHint")}
      </p>
      {jobs.length > 0 && (
        <ul className="inspection-upload-warning__list">
          {jobs.map((job) => (
            <li key={job.upload_id}>
              <span className="inspection-upload-warning__name" title={job.original_filename}>
                {job.original_filename}
              </span>
              <span className="inspection-upload-warning__status">
                {t(`inspectionWork.uploadWarning.status.${job.status}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="inspection-upload-warning__actions">
        <Button size="small" type="primary" onClick={onOpenCenter}>
          {t("inspectionWork.uploadWarning.openCenter")}
        </Button>
        <Button size="small" onClick={onTogglePause}>
          {paused
            ? t("inspectionWork.uploadWarning.resumeReceiving")
            : t("inspectionWork.uploadWarning.pauseReceiving")}
        </Button>
        <Button size="small" danger disabled={jobs.length === 0} onClick={onCancelAll}>
          {t("inspectionWork.uploadWarning.cancelAll")}
        </Button>
      </div>
      <p className="inspection-upload-warning__hint">
        {t("inspectionWork.uploadWarning.waitHint")}
      </p>
    </div>
  );
}
