import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Spin, Table, Tag } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError } from "../api/client";
import {
  fetchTemplateSelection,
  saveTemplateSelection,
  scanDeclarationTemplate,
  type TemplateScanIssue,
  type TemplateScanResponse,
} from "../api/declarationTemplate";
import { translateApiError } from "../api/messages";
import { pickDocx } from "../api/picker";
import type { ProjectInfoCatalog } from "../api/projectInformation";

type ScanState = "unchecked" | "checking" | "valid" | "error";

const scanColors: Record<ScanState, string> = {
  unchecked: "default",
  checking: "processing",
  valid: "success",
  error: "error",
};

const TEXT_TYPES = new Set(["single_line_text", "multi_line_text"]);

function controlTypeKey(controlType: string | null): string {
  switch (controlType) {
    case "plain_text":
      return "declarationTemplate.typePlainText";
    case "rich_text":
      return "declarationTemplate.typeRichText";
    case "picture":
      return "declarationTemplate.typePicture";
    case "combo_box":
      return "declarationTemplate.typeComboBox";
    case "drop_down":
      return "declarationTemplate.typeDropDown";
    case "date":
      return "declarationTemplate.typeDate";
    case "checkbox":
      return "declarationTemplate.typeCheckbox";
    case "doc_part_list":
      return "declarationTemplate.typeDocPartList";
    case "mixed":
      return "declarationTemplate.typeMixed";
    default:
      return "declarationTemplate.noControl";
  }
}

function IssueItem({ issue }: { issue: TemplateScanIssue }) {
  const { t } = useTranslation();
  const detail = issue.detail ?? {};
  let text: string;
  switch (issue.kind) {
    case "missing":
      text = t("declarationTemplate.issueMissing");
      break;
    case "count_mismatch":
      text = t("declarationTemplate.issueCountMismatch", { actual: detail.actual ?? "?" });
      break;
    case "blank_tag":
      text = t("declarationTemplate.issueBlankTag", { count: detail.count ?? "?" });
      break;
    case "unknown_tag":
      text = t("declarationTemplate.issueUnknownTag");
      break;
    case "historical_tag":
      text =
        detail.current_tag !== undefined
          ? t("declarationTemplate.issueHistoricalTag", { currentTag: detail.current_tag })
          : t("declarationTemplate.issueHistoricalTagUnknown");
      break;
    case "deactivated_tag":
      text = t("declarationTemplate.issueDeactivatedTag");
      break;
    case "unsupported_field_type":
      text = t("declarationTemplate.issueUnsupportedFieldType");
      break;
    case "unsupported_control_type":
      text = t("declarationTemplate.issueUnsupportedControlType");
      break;
    case "nested_control":
      text = t("declarationTemplate.issueNestedControl");
      break;
    case "actual_value":
      text = t("declarationTemplate.issueActualValue");
      break;
    default:
      text = issue.kind;
  }
  return (
    <li>
      <Tag color="error">{text}</Tag>
      {issue.tag !== null && issue.tag !== undefined && <span>{issue.tag}</span>}
    </li>
  );
}

export function DeclarationTemplateTab({ catalog }: { catalog: ProjectInfoCatalog }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const selectionQuery = useQuery({
    queryKey: ["declaration-template", "selection"],
    queryFn: fetchTemplateSelection,
    retry: false,
  });

  const [pathOverride, setPathOverride] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<TemplateScanResponse | null>(null);
  const [scanState, setScanState] = useState<ScanState>("unchecked");
  const [scanError, setScanError] = useState<string | null>(null);
  const [pickerState, setPickerState] = useState<"idle" | "picking">("idle");
  const [pickerMessage, setPickerMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const autoScannedFor = useRef<string | null>(null);

  const savedPath = selectionQuery.data?.path ?? null;
  const savedExists = selectionQuery.data?.exists ?? false;
  const displayPath = pathOverride ?? savedPath ?? "";

  const expected = useMemo(() => {
    const groups: Array<{
      id: string;
      display_name: string;
      fields: Array<{ id: string; display_name: string; tag: string }>;
    }> = [];
    for (const group of catalog.groups ?? []) {
      const fields = (group.fields ?? [])
        .filter(
          (field) =>
            field.is_active &&
            TEXT_TYPES.has(field.field_type) &&
            field.declaration_tag !== null &&
            field.declaration_tag !== undefined &&
            field.declaration_tag !== "",
        )
        .map((field) => ({
          id: field.id,
          display_name: field.display_name,
          tag: field.declaration_tag as string,
        }));
      if (fields.length > 0) {
        groups.push({ id: group.id, display_name: group.display_name, fields });
      }
    }
    return groups;
  }, [catalog]);

  async function runScan(): Promise<void> {
    setScanState("checking");
    setScanError(null);
    try {
      const result = await scanDeclarationTemplate();
      setScanResult(result);
      setScanState(result.valid ? "valid" : "error");
    } catch (error) {
      setScanResult(null);
      setScanState("error");
      setScanError(translateApiError(t, error));
    }
  }

  useEffect(() => {
    if (
      selectionQuery.data?.path !== null &&
      selectionQuery.data?.path !== undefined &&
      selectionQuery.data.exists &&
      autoScannedFor.current !== selectionQuery.data.path
    ) {
      autoScannedFor.current = selectionQuery.data.path;
      void runScan();
    }
    // runScan is stable for auto-scan on selection load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionQuery.data]);

  async function persistSelection(path: string): Promise<boolean> {
    try {
      const saved = await saveTemplateSelection(path);
      queryClient.setQueryData(["declaration-template", "selection"], saved);
      autoScannedFor.current = saved.path;
      setPathOverride(path);
      setNotice(t("declarationTemplate.selectionSaved"));
      await runScan();
      return true;
    } catch (error) {
      setNotice(translateApiError(t, error));
      return false;
    }
  }

  async function handlePickDocx(): Promise<void> {
    if (pickerState === "picking") {
      return;
    }
    setPickerState("picking");
    setPickerMessage(t("declarationTemplate.picking"));
    try {
      const result = await pickDocx();
      if (result.status === "canceled") {
        setPickerMessage(t("declarationTemplate.pickerCanceled"));
      } else if (result.path !== null && result.path !== undefined) {
        setPickerMessage(null);
        setPathOverride(result.path);
        await persistSelection(result.path);
      }
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === "picker_busy") {
        setPickerMessage(translateApiError(t, error));
      } else {
        setPickerMessage(translateApiError(t, error));
      }
    } finally {
      setPickerState("idle");
    }
  }

  async function handleSavePath(): Promise<void> {
    if (displayPath.trim() === "") {
      return;
    }
    await persistSelection(displayPath);
  }

  async function handleRescan(): Promise<void> {
    if (displayPath !== savedPath) {
      await persistSelection(displayPath);
      return;
    }
    await runScan();
  }

  if (selectionQuery.isPending) {
    return <Spin tip={t("projectInformation.loading")} />;
  }

  if (selectionQuery.isError) {
    return <p>{translateApiError(t, selectionQuery.error)}</p>;
  }

  return (
    <div>
      <section aria-label={t("declarationTemplate.expectedTitle")}>
        <h2>{t("declarationTemplate.expectedTitle")}</h2>
        <p>{t("declarationTemplate.expectedHint")}</p>
        {expected.length === 0 ? (
          <p>{t("declarationTemplate.expectedEmpty")}</p>
        ) : (
          expected.map((group) => (
            <section key={group.id} aria-label={group.display_name}>
              <h3>
                {group.display_name} ({group.id})
              </h3>
              <ul>
                {group.fields.map((field) => (
                  <li key={field.id}>
                    <span>{field.display_name}</span> <span>{field.tag}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </section>

      <section aria-label={t("declarationTemplate.templateTitle")}>
        <h2>{t("declarationTemplate.templateTitle")}</h2>
        <div>
          <label>
            {t("declarationTemplate.templatePath")}
            <Input
              value={displayPath}
              placeholder={t("declarationTemplate.pathPlaceholder")}
              onChange={(event) => setPathOverride(event.target.value)}
            />
          </label>
          <Button onClick={() => void handlePickDocx()} loading={pickerState === "picking"}>
            {t("declarationTemplate.pickDocx")}
          </Button>
          <Button onClick={() => void handleSavePath()}>
            {t("declarationTemplate.saveSelection")}
          </Button>
          {pickerMessage !== null && <p>{pickerMessage}</p>}
          {notice !== null && <p>{notice}</p>}
          {savedPath === null && <p>{t("declarationTemplate.noSelection")}</p>}
          {savedPath !== null && !savedExists && (
            <p role="alert">{t("declarationTemplate.fileMissing")}</p>
          )}
        </div>
      </section>

      <section aria-label={t("declarationTemplate.resultTitle")}>
        <h2>{t("declarationTemplate.resultTitle")}</h2>
        <div>
          <Tag color={scanColors[scanState]}>{t(`declarationTemplate.${scanState}`)}</Tag>
          {scanState === "valid" && scanResult !== null && (
            <span>{t("declarationTemplate.resultValid")}</span>
          )}
          {scanState === "error" && scanResult !== null && (
            <span>
              {t("declarationTemplate.resultIssues", { count: scanResult.issues.length })}
            </span>
          )}
          <Button onClick={() => void handleRescan()} disabled={displayPath.trim() === ""}>
            {t("declarationTemplate.scan")}
          </Button>
        </div>
        {scanError !== null && <p role="alert">{scanError}</p>}
        {scanResult !== null && (
          <>
            <Table
              dataSource={scanResult.rows}
              rowKey={(row) => `${row.field_id ?? "field"}-${row.tag}`}
              pagination={false}
              columns={[
                {
                  title: t("declarationTemplate.fieldName"),
                  dataIndex: "display_name",
                  key: "name",
                },
                { title: t("declarationTemplate.tag"), dataIndex: "tag", key: "tag" },
                {
                  title: t("declarationTemplate.expectedCount"),
                  dataIndex: "expected_count",
                  key: "expected",
                },
                {
                  title: t("declarationTemplate.actualCount"),
                  dataIndex: "actual_count",
                  key: "actual",
                },
                {
                  title: t("declarationTemplate.controlType"),
                  dataIndex: "control_type",
                  key: "controlType",
                  render: (value: string | null) => t(controlTypeKey(value)),
                },
                {
                  title: t("declarationTemplate.syncStatus"),
                  dataIndex: "sync_status",
                  key: "sync",
                  render: (value: string) =>
                    value === "single"
                      ? t("declarationTemplate.syncSingle")
                      : value === "synced"
                        ? t("declarationTemplate.syncSynced")
                        : t("declarationTemplate.syncUnsynced"),
                },
                {
                  title: t("declarationTemplate.textStatus"),
                  dataIndex: "text_status",
                  key: "textStatus",
                  render: (value: string) =>
                    value === "placeholder"
                      ? t("declarationTemplate.textPlaceholder")
                      : t("declarationTemplate.textActualValue"),
                },
                {
                  title: t("declarationTemplate.status"),
                  dataIndex: "status",
                  key: "status",
                  render: (value: string) =>
                    value === "valid" ? (
                      <Tag color="success">{t("declarationTemplate.statusValid")}</Tag>
                    ) : (
                      <Tag color="error">{t("declarationTemplate.statusError")}</Tag>
                    ),
                },
                {
                  title: t("declarationTemplate.nearbyText"),
                  dataIndex: "nearby_text",
                  key: "nearby",
                  render: (value: string | null) => value ?? t("declarationTemplate.noNearbyText"),
                },
              ]}
            />
            {scanResult.issues.length > 0 && (
              <ul>
                {scanResult.issues.map((issue, index) => (
                  <IssueItem key={`${issue.kind}-${issue.tag ?? "blank"}-${index}`} issue={issue} />
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}
