import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Modal, Spin, Table, Tag } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError } from "../api/client";
import {
  applySyncPlan,
  approveTemplate,
  disconnectSyncTag,
  fetchSyncPlan,
  fetchTemplateApproval,
  fetchTemplateSelection,
  saveTemplateSelection,
  scanDeclarationTemplate,
  unlockTemplateForEdit,
  type TemplateScanResponse,
  type TemplateScanRow,
  type TemplateSyncPlanResponse,
} from "../api/declarationTemplate";
import { translateApiError } from "../api/messages";
import { pickDocx } from "../api/picker";
import type { ProjectInfoCatalog } from "../api/projectInformation";
import { ScanIssueItem } from "../components/ScanIssueItem";
import { controlTypeKey } from "../components/scanIssues";

type ScanState = "unchecked" | "checking" | "valid" | "error";

const scanColors: Record<ScanState, string> = {
  unchecked: "default",
  checking: "processing",
  valid: "success",
  error: "error",
};

const TEXT_TYPES = new Set(["single_line_text", "multi_line_text", "date"]);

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
  const [plan, setPlan] = useState<TemplateSyncPlanResponse | null>(null);
  const [planState, setPlanState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [planError, setPlanError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [disconnectingTag, setDisconnectingTag] = useState<string | null>(null);
  const [reconnectingTag, setReconnectingTag] = useState<string | null>(null);
  const [rowActionError, setRowActionError] = useState<string | null>(null);
  const autoScannedFor = useRef<string | null>(null);
  const firstCatalogFingerprint = useRef(true);

  const savedPath = selectionQuery.data?.path ?? null;
  const savedExists = selectionQuery.data?.exists ?? false;
  const displayPath = pathOverride ?? savedPath ?? "";
  const pathDirty = displayPath !== (savedPath ?? "");

  const approvalQuery = useQuery({
    queryKey: ["declaration-template", "approval"],
    queryFn: fetchTemplateApproval,
    retry: false,
  });

  const catalogFingerprint = useMemo(() => {
    const tags: Array<{ id: string; tag: string }> = [];
    for (const group of catalog.groups ?? []) {
      for (const field of group.fields ?? []) {
        if (
          field.is_active &&
          TEXT_TYPES.has(field.field_type) &&
          field.declaration_tag !== null &&
          field.declaration_tag !== undefined &&
          field.declaration_tag !== ""
        ) {
          tags.push({ id: field.id, tag: field.declaration_tag });
        }
      }
    }
    tags.sort((left, right) => left.id.localeCompare(right.id));
    return JSON.stringify(tags);
  }, [catalog]);

  useEffect(() => {
    if (firstCatalogFingerprint.current) {
      firstCatalogFingerprint.current = false;
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["declaration-template", "approval"] });
    // Approval freshness follows the live catalog; refetch when Tags change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogFingerprint]);

  useEffect(() => {
    if (!pathDirty) {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [pathDirty]);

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
      setIsEditing(false);
      setRowActionError(null);
      setNotice(t("declarationTemplate.selectionSaved"));
      await runScan();
      await queryClient.invalidateQueries({ queryKey: ["declaration-template", "approval"] });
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

  async function handleFetchPlan(): Promise<void> {
    setPlanState("loading");
    setPlanError(null);
    try {
      const response = await fetchSyncPlan();
      setPlan(response);
      setPlanState("ready");
    } catch (error) {
      setPlan(null);
      setPlanState("failed");
      setPlanError(translateApiError(t, error));
    }
  }

  async function handleApplySync(): Promise<void> {
    if (applying) {
      return;
    }
    setApplying(true);
    try {
      const applied = await applySyncPlan();
      setNotice(t("declarationTemplate.syncApplied", { count: applied.bound_tags.length }));
      setIsEditing(false);
      await handleFetchPlan();
      await runScan();
      await queryClient.invalidateQueries({ queryKey: ["declaration-template", "approval"] });
    } catch (error) {
      setNotice(translateApiError(t, error));
    } finally {
      setApplying(false);
    }
  }

  async function handleUnlock(): Promise<void> {
    if (unlocking) {
      return;
    }
    setUnlocking(true);
    setUnlockError(null);
    try {
      const result = await unlockTemplateForEdit();
      setUnlockOpen(false);
      setIsEditing(true);
      setRowActionError(null);
      setNotice(t("declarationTemplate.unlocked", { count: result.unlocked_count }));
    } catch (error) {
      const message = translateApiError(t, error);
      setUnlockError(message);
      setNotice(message);
    } finally {
      setUnlocking(false);
    }
  }

  async function handleDisconnect(tag: string): Promise<void> {
    if (disconnectingTag !== null) {
      return;
    }
    setDisconnectingTag(tag);
    setRowActionError(null);
    try {
      await disconnectSyncTag(tag);
      await runScan();
      await queryClient.invalidateQueries({ queryKey: ["declaration-template", "approval"] });
    } catch (error) {
      setRowActionError(translateApiError(t, error));
    } finally {
      setDisconnectingTag(null);
    }
  }

  async function handleReconnect(tag: string): Promise<void> {
    if (reconnectingTag !== null || applying) {
      return;
    }
    setReconnectingTag(tag);
    setRowActionError(null);
    try {
      await applySyncPlan();
      setIsEditing(false);
      await handleFetchPlan();
      await runScan();
      await queryClient.invalidateQueries({ queryKey: ["declaration-template", "approval"] });
    } catch (error) {
      setRowActionError(translateApiError(t, error));
    } finally {
      setReconnectingTag(null);
    }
  }

  async function handleApprove(): Promise<void> {
    if (approving) {
      return;
    }
    setApproving(true);
    try {
      const status = await approveTemplate();
      queryClient.setQueryData(["declaration-template", "approval"], status);
      setNotice(t("declarationTemplate.approvalSaved"));
    } catch (error) {
      setNotice(translateApiError(t, error));
    } finally {
      setApproving(false);
    }
  }

  const approval = approvalQuery.data ?? null;
  const approvalTag =
    approval === null || !approval.approved ? (
      <Tag color="default">{t("declarationTemplate.approvalUnapproved")}</Tag>
    ) : approval.needs_update ? (
      <Tag color="warning">{t("declarationTemplate.approvalNeedsUpdate")}</Tag>
    ) : (
      <Tag color="success">{t("declarationTemplate.approvalApproved")}</Tag>
    );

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
          {pathDirty && <p>{t("declarationTemplate.pathUnsaved")}</p>}
        </div>
      </section>

      <section
        aria-label={t("declarationTemplate.resultTitle")}
        className="declaration-scan-wide"
      >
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
        {rowActionError !== null && <p role="alert">{rowActionError}</p>}
        {scanResult !== null && (
          <>
            <Table
              dataSource={scanResult.rows}
              rowKey={(row) => `${row.field_id ?? "field"}-${row.tag}`}
              pagination={false}
              scroll={{ x: 1280 }}
              columns={[
                {
                  title: t("declarationTemplate.fieldName"),
                  dataIndex: "display_name",
                  key: "name",
                  width: 130,
                  render: (value: string | null, row: TemplateScanRow) =>
                    row.field_id === null
                      ? t("declarationTemplate.undecidedFieldName")
                      : (value ?? ""),
                },
                {
                  title: t("declarationTemplate.tag"), dataIndex: "tag", key: "tag", width: 220 },
                {
                  title: t("declarationTemplate.title"),
                  dataIndex: "titles",
                  key: "title",
                  width: 200,
                  render: (value: Array<string>) =>
                    value.join(t("declarationTemplate.titleSeparator")),
                },
                {
                  title: t("declarationTemplate.expectedCount"),
                  dataIndex: "expected_count",
                  key: "expected",
                  width: 90,
                },
                {
                  title: t("declarationTemplate.actualCount"),
                  dataIndex: "actual_count",
                  key: "actual",
                  width: 90,
                },
                {
                  title: t("declarationTemplate.controlType"),
                  dataIndex: "control_type",
                  key: "controlType",
                  width: 110,
                  render: (value: string | null) => t(controlTypeKey(value)),
                },
                {
                  title: t("declarationTemplate.syncStatus"),
                  dataIndex: "sync_status",
                  key: "sync",
                  width: 150,
                  render: (value: string, row: TemplateScanRow) => (
                    <span>
                      <span>
                        {value === "single"
                          ? t("declarationTemplate.syncSingle")
                          : value === "synced"
                            ? t("declarationTemplate.syncSynced")
                            : t("declarationTemplate.syncUnsynced")}
                      </span>
                      {isEditing &&
                        row.field_id !== null &&
                        row.actual_count > 1 &&
                        value === "synced" && (
                          <Button
                            size="small"
                            autoInsertSpace={false}
                            loading={disconnectingTag === row.tag}
                            disabled={disconnectingTag !== null || reconnectingTag !== null}
                            onClick={() => void handleDisconnect(row.tag)}
                          >
                            {t("declarationTemplate.disconnect")}
                          </Button>
                        )}
                      {isEditing &&
                        row.field_id !== null &&
                        row.actual_count > 1 &&
                        value === "unsynced" && (
                          <Button
                            size="small"
                            autoInsertSpace={false}
                            loading={reconnectingTag === row.tag}
                            disabled={disconnectingTag !== null || reconnectingTag !== null}
                            onClick={() => void handleReconnect(row.tag)}
                          >
                            {t("declarationTemplate.reconnect")}
                          </Button>
                        )}
                    </span>
                  ),
                },
                {
                  title: t("declarationTemplate.textStatus"),
                  dataIndex: "text_status",
                  key: "textStatus",
                  width: 110,
                  render: (value: string) =>
                    value === "placeholder"
                      ? t("declarationTemplate.textPlaceholder")
                      : t("declarationTemplate.textActualValue"),
                },
                {
                  title: t("declarationTemplate.status"),
                  dataIndex: "status",
                  key: "status",
                  width: 90,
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
                  width: 220,
                  render: (value: string | null) => value ?? t("declarationTemplate.noNearbyText"),
                },
              ]}
            />
            {scanResult.issues.length > 0 && (
              <ul>
                {scanResult.issues.map((issue, index) => (
                  <ScanIssueItem
                    key={`${issue.kind}-${issue.tag ?? "blank"}-${index}`}
                    issue={issue}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section aria-label={t("declarationTemplate.syncTitle")}>
        <h2>{t("declarationTemplate.syncTitle")}</h2>
        <p>{t("declarationTemplate.syncHint")}</p>
        <div>
          <Button
            onClick={() => void handleFetchPlan()}
            loading={planState === "loading"}
            disabled={displayPath.trim() === ""}
          >
            {t("declarationTemplate.fetchPlan")}
          </Button>
          <Button
            onClick={() => void handleApplySync()}
            loading={applying}
            disabled={plan === null || plan.entries.length === 0 || !plan.can_apply || applying}
          >
            {t("declarationTemplate.applySync")}
          </Button>
        </div>
        {planError !== null && <p role="alert">{planError}</p>}
        {planState === "ready" && plan !== null && (
          <>
            {plan.entries.length === 0 ? (
              <p>{t("declarationTemplate.planEmpty")}</p>
            ) : (
              <Table
                dataSource={plan.entries}
                rowKey={(entry) => `${entry.field_id}-${entry.tag}`}
                pagination={false}
                columns={[
                  {
                    title: t("declarationTemplate.planTag"),
                    dataIndex: "tag",
                    key: "tag",
                  },
                  {
                    title: t("declarationTemplate.planField"),
                    dataIndex: "field_id",
                    key: "field",
                  },
                  {
                    title: t("declarationTemplate.planCount"),
                    dataIndex: "control_count",
                    key: "count",
                  },
                  {
                    title: t("declarationTemplate.planStatus"),
                    key: "planStatus",
                    render: (_, entry) =>
                      entry.has_conflict ? (
                        <span>
                          <Tag color="error">{t("declarationTemplate.planConflict")}</Tag>
                          <span>
                            {t("declarationTemplate.planConflictValues", {
                              values: entry.conflict_values.join("／"),
                            })}
                          </span>
                        </span>
                      ) : entry.already_synced ? (
                        <Tag color="success">{t("declarationTemplate.planSynced")}</Tag>
                      ) : (
                        <Tag color="warning">{t("declarationTemplate.planPending")}</Tag>
                      ),
                  },
                ]}
              />
            )}
            {!plan.can_apply && plan.conflict_tags.length > 0 && (
              <p role="alert">
                {t("declarationTemplate.syncConflictHint", {
                  tags: plan.conflict_tags.join("、"),
                })}
              </p>
            )}
          </>
        )}
      </section>

      <section aria-label={t("declarationTemplate.unlockTitle")}>
        <h2>{t("declarationTemplate.unlockTitle")}</h2>
        <p>{t("declarationTemplate.unlockHint")}</p>
        <Button onClick={() => { setUnlockError(null); setUnlockOpen(true); }} disabled={displayPath.trim() === ""}>
          {t("declarationTemplate.unlock")}
        </Button>
        <Modal
          open={unlockOpen}
          title={t("declarationTemplate.unlockConfirmTitle")}
          okText={t("declarationTemplate.confirm")}
          cancelText={t("declarationTemplate.cancel")}
          confirmLoading={unlocking}
          onOk={() => void handleUnlock()}
          onCancel={() => setUnlockOpen(false)}
        >
          <p>{t("declarationTemplate.unlockConfirmContent")}</p>
          {unlockError !== null && <p role="alert">{unlockError}</p>}
        </Modal>
      </section>

      <section aria-label={t("declarationTemplate.approvalTitle")}>
        <h2>{t("declarationTemplate.approvalTitle")}</h2>
        <p>{t("declarationTemplate.approvalHint")}</p>
        <div>
          {approvalTag}
          {approval !== null && approval.approved && approval.approved_path !== null && (
            <span>{approval.approved_path}</span>
          )}
          {approval !== null && approval.approved && !approval.approved_exists && (
            <p role="alert">{t("declarationTemplate.approvalMissing")}</p>
          )}
          <Button
            onClick={() => void handleApprove()}
            loading={approving}
            disabled={scanState !== "valid" || approving}
          >
            {t("declarationTemplate.approve")}
          </Button>
        </div>
        {scanResult !== null && !scanResult.valid && (
          <p>{t("declarationTemplate.approveBlocked")}</p>
        )}
      </section>
    </div>
  );
}
