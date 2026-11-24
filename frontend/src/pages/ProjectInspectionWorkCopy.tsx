import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Modal, Radio, Spin } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { translateApiError } from "../api/messages";
import {
  copyInspectionStructure,
  fetchInspectionStructureCopyImpact,
  type InspectionStructureCopyImpact,
  type InspectionTestItemNav,
  type InspectionWorkResponse,
  type InspectionWorkTarget,
} from "../api/inspectionWork";

/** The two explicit directions of a structure copy: joint to one split
  target, or one split target to joint. The two split works are never a
  source for each other, so nothing is guessed or merged. */
function legalSources(
  item: InspectionTestItemNav,
  destination: InspectionWorkTarget,
): InspectionWorkTarget[] {
  const existing = new Set(item.works.map((work) => work.target));
  const candidates: InspectionWorkTarget[] =
    destination === "UAV_GCS" ? ["UAV", "GCS"] : ["UAV_GCS"];
  return candidates.filter((candidate) => existing.has(candidate));
}

export function ProjectInspectionWorkCopy({
  projectPath,
  item,
  destination,
  disabled,
  open,
  onOpenChange,
  onCopied,
}: {
  projectPath: string;
  item: InspectionTestItemNav;
  destination: InspectionWorkTarget;
  /** The editor holds unsaved changes, so the copy must wait for a save. */
  disabled: boolean;
  /** 被控管時由呼叫端（頁首「更多」選單）開關對話框，按鈕與訊息也由呼叫端負責。 */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCopied: (work: InspectionWorkResponse) => void;
}) {
  const { t } = useTranslation();
  // 被控管時（作業頁把按鈕收進「更多」）只保留對話框，由呼叫端負責觸發與訊息。
  const controlled = open !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const [source, setSource] = useState<InspectionWorkTarget | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const isOpen = open ?? internalOpen;
  function changeOpen(next: boolean): void {
    setInternalOpen(next);
    onOpenChange?.(next);
  }

  const sources = legalSources(item, destination);
  const firstSource = sources.length === 1 ? sources[0] : undefined;
  const selectedSource: InspectionWorkTarget | null = source ?? firstSource ?? null;
  const impactQuery = useQuery({
    queryKey: [
      "inspection-copy-impact",
      projectPath,
      item.test_item_id,
      selectedSource,
      destination,
    ],
    queryFn: () => {
      if (selectedSource === null) {
        throw new Error("copy-source-missing");
      }
      return fetchInspectionStructureCopyImpact(
        projectPath,
        item.test_item_id,
        selectedSource,
        destination,
      );
    },
    enabled: isOpen && selectedSource !== null,
    retry: false,
  });

  if (sources.length === 0) {
    return null;
  }

  const impact: InspectionStructureCopyImpact | undefined = impactQuery.data;
  const needsOverwrite = impact !== undefined && !impact.empty;
  const ready =
    selectedSource !== null && impact !== undefined && (!needsOverwrite || acknowledged);

  function close(): void {
    changeOpen(false);
    setSource(null);
    setAcknowledged(false);
    setFailure(null);
  }

  async function confirmCopy(): Promise<void> {
    if (selectedSource === null || impact === undefined || submitting) {
      return;
    }
    setSubmitting(true);
    setFailure(null);
    try {
      const updated = await copyInspectionStructure({
        path: projectPath,
        test_item_id: item.test_item_id,
        source_target: selectedSource,
        destination_target: destination,
        overwrite: !impact.empty,
      });
      close();
      onCopied(updated);
    } catch (error) {
      setFailure(translateApiError(t, error));
    } finally {
      setSubmitting(false);
    }
  }

  const sourceLabel =
    selectedSource === null
      ? null
      : t("inspectionWork.copy.sourceSingle", {
          target: t(`inspectionWork.targets.${selectedSource}`),
        });

  return (
    <div>
      {!controlled && (
        <Button onClick={() => changeOpen(true)} disabled={disabled}>
          {t("inspectionWork.copy.open")}
        </Button>
      )}
      {!controlled && disabled && <p>{t("inspectionWork.copy.blocked")}</p>}
      {isOpen && (
        <Modal
          open
          title={t("inspectionWork.copy.title")}
          okText={
            impact !== undefined && !impact.empty
              ? t("inspectionWork.copy.confirmOverwrite")
              : t("inspectionWork.copy.confirmCopy")
          }
          cancelText={t("inspectionWork.copy.cancel")}
          okButtonProps={{
            danger: needsOverwrite,
            loading: submitting,
            disabled: !ready,
            autoInsertSpace: false,
          }}
          cancelButtonProps={{ disabled: submitting, autoInsertSpace: false }}
          onOk={() => void confirmCopy()}
          onCancel={close}
        >
          <p>{t("inspectionWork.copy.hint")}</p>
          {sources.length > 1 ? (
            <Radio.Group
              aria-label={t("inspectionWork.copy.sourceLabel")}
              value={selectedSource}
              onChange={(event) => setSource(event.target.value as InspectionWorkTarget)}
              options={sources.map((candidate) => ({
                value: candidate,
                label: t(`inspectionWork.targets.${candidate}`),
              }))}
              optionType="button"
            />
          ) : (
            <p>{sourceLabel}</p>
          )}
          {selectedSource === null ? (
            <p>{t("inspectionWork.copy.selectSource")}</p>
          ) : impactQuery.isPending ? (
            <Spin />
          ) : impactQuery.isError ? (
            <Alert type="error" message={translateApiError(t, impactQuery.error)} showIcon />
          ) : impact === undefined ? (
            <Spin />
          ) : impact.empty ? (
            <p>{t("inspectionWork.copy.emptyTarget")}</p>
          ) : (
            <div>
              <Alert type="warning" message={t("inspectionWork.copy.overwriteLead")} showIcon />
              <ul>
                <li>
                  {t("inspectionWork.copy.impactCommonSteps", {
                    count: impact.common_step_count,
                  })}
                </li>
                <li>
                  {t("inspectionWork.copy.impactScenarios", { count: impact.scenario_count })}
                </li>
                <li>{t("inspectionWork.copy.impactNodes", { count: impact.node_count })}</li>
                <li>
                  {t("inspectionWork.copy.impactConnections", {
                    count: impact.connection_count,
                  })}
                </li>
                <li>
                  {t("inspectionWork.copy.impactFields", { count: impact.field_value_count })}
                </li>
                <li>{t("inspectionWork.copy.impactTools", { count: impact.tool_count })}</li>
                <li>
                  {t("inspectionWork.copy.impactToolState", {
                    state: t(`inspectionWork.tools.states.${impact.tools_state}`),
                  })}
                </li>
                <li>{t("inspectionWork.copy.impactAnswers", { count: impact.answer_count })}</li>
                <li>{t("inspectionWork.copy.impactResults", { count: impact.result_count })}</li>
                <li>
                  {t("inspectionWork.copy.impactConditions", { count: impact.condition_count })}
                </li>
                <li>
                  {t("inspectionWork.copy.impactUsages", { count: impact.figure_usage_count })}
                </li>
                <li>
                  {t("inspectionWork.copy.impactStatus", {
                    status: t(`inspectionWork.status.${impact.destination_status}`),
                  })}
                </li>
              </ul>
              <p>{t("inspectionWork.copy.materialsKeepNote")}</p>
              <p>{t("inspectionWork.copy.keptNote")}</p>
              <Checkbox
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
              >
                {t("inspectionWork.copy.acknowledge")}
              </Checkbox>
            </div>
          )}
          {failure !== null && <Alert type="error" message={failure} showIcon />}
        </Modal>
      )}
    </div>
  );
}
