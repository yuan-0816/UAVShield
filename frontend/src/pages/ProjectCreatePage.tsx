import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Input, Modal, Select, Spin, Tag } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import { pickFolder } from "../api/picker";
import { fetchProjectInfoCatalog } from "../api/projectInformation";
import { createProject, type ProjectCreateRequest } from "../api/projects";
import { fetchStandard, fetchStandards } from "../api/standards";
import { WorkspaceShell } from "../components/WorkspaceShell";

type FieldError = { path: string; message: string };

const WINDOWS_RESERVED = new Set(["\\", "/", ":", "*", "?", '"', "<", ">", "|"]);
const RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

function isNameValid(name: string): boolean {
  if (name === "" || name.trim() === "") return false;
  if (name.length > 100) return false;
  if (name !== name.trim()) return false;
  for (const char of name) {
    if (WINDOWS_RESERVED.has(char)) return false;
    if (char.charCodeAt(0) < 32) return false;
  }
  if (name === "." || name === "..") return false;
  if (name.endsWith(".")) return false;
  const base = name.split(".")[0]?.toUpperCase() ?? "";
  if (RESERVED_NAMES.has(base)) return false;
  return true;
}

function predictedFolder(parentPath: string, name: string): string | null {
  const parent = parentPath.trim();
  if (parent === "" || name === "") return null;
  const cleanParent = parent.replace(/[\\/]+$/, "");
  return `${cleanParent}\\${name}`;
}

export function ProjectCreatePage() {
  const { t } = useTranslation();
  const catalogQuery = useQuery({
    queryKey: ["project-information-catalog"],
    queryFn: fetchProjectInfoCatalog,
    retry: false,
  });
  const standardsQuery = useQuery({
    queryKey: ["standards"],
    queryFn: fetchStandards,
    retry: false,
  });

  if (catalogQuery.isPending || standardsQuery.isPending) {
    return (
      <WorkspaceShell title={t("projectCreate.title")}>
        <Spin tip={t("projectCreate.loading")} />
      </WorkspaceShell>
    );
  }

  if (catalogQuery.isError || standardsQuery.isError) {
    return (
      <WorkspaceShell title={t("projectCreate.title")}>
        <p>{t("projectCreate.loadFailed")}</p>
        <p>{translateApiError(t, catalogQuery.error ?? standardsQuery.error)}</p>
      </WorkspaceShell>
    );
  }

  return <CreateForm catalog={catalogQuery.data} standardsCatalog={standardsQuery.data} />;
}

type Catalog = Awaited<ReturnType<typeof fetchProjectInfoCatalog>>;
type StandardsCatalog = Awaited<ReturnType<typeof fetchStandards>>;

function CreateForm({
  catalog,
  standardsCatalog,
}: {
  catalog: Catalog;
  standardsCatalog: StandardsCatalog;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [parentPath, setParentPath] = useState("");
  const [projectName, setProjectName] = useState("");
  const [standardVersionId, setStandardVersionId] = useState<string | null>(null);
  const [chapterIds, setChapterIds] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [pickerState, setPickerState] = useState<"idle" | "picking">("idle");
  const [pickerMessage, setPickerMessage] = useState<string | null>(null);
  const [issues, setIssues] = useState<FieldError[]>([]);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmingLock, setConfirmingLock] = useState(false);

  const activeVersions = useMemo(() => {
    const list: Array<{
      standard_version_id: string;
      label: string;
      structure_locked: boolean;
    }> = [];
    for (const group of standardsCatalog.groups ?? []) {
      for (const version of group.versions ?? []) {
        if (version.status === "active") {
          list.push({
            standard_version_id: version.standard_version_id,
            label: `${version.name || t("standards.unnamed")} ${version.version}`,
            structure_locked: version.structure_locked,
          });
        }
      }
    }
    return list;
  }, [standardsCatalog, t]);

  const selectedVersion = activeVersions.find(
    (item) => item.standard_version_id === standardVersionId,
  );

  const standardQuery = useQuery({
    queryKey: ["standard", standardVersionId],
    queryFn: () => fetchStandard(standardVersionId as string),
    enabled: standardVersionId !== null,
    retry: false,
  });

  const activeFields = useMemo(() => {
    const groups: Array<{
      id: string;
      display_name: string;
      fields: Array<{
        id: string;
        display_name: string;
        field_type: string;
        requirement: string;
      }>;
    }> = [];
    for (const group of catalog.groups ?? []) {
      const fields = (group.fields ?? []).filter(
        (field) => field.is_active && field.field_type !== "photo_group",
      );
      if (fields.length > 0) {
        groups.push({
          id: group.id,
          display_name: group.display_name,
          fields: fields.map((field) => ({
            id: field.id,
            display_name: field.display_name,
            field_type: field.field_type,
            requirement: field.requirement,
          })),
        });
      }
    }
    return groups;
  }, [catalog]);

  const dirty =
    parentPath !== "" ||
    projectName !== "" ||
    standardVersionId !== null ||
    chapterIds.length > 0 ||
    Object.keys(values).length > 0;

  useEffect(() => {
    if (!dirty || creating) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, creating]);

  const issueByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const issue of issues) {
      if (!map.has(issue.path)) map.set(issue.path, issue.message);
    }
    return map;
  }, [issues]);

  function issuesFromError(error: unknown): FieldError[] {
    if (!(error instanceof ApiRequestError)) return [];
    if (error.issues.length > 0) {
      return error.issues.map((issue: ApiIssue) => ({
        path: issue.field_path ?? "",
        message: t(issue.message_key, issue.params),
      }));
    }
    if (error.fieldPath === null) return [];
    return [{ path: error.fieldPath, message: t(error.messageKey, error.params) }];
  }

  async function handlePickFolder(): Promise<void> {
    if (pickerState === "picking") return;
    setPickerState("picking");
    setPickerMessage(t("projectCreate.picking"));
    try {
      const result = await pickFolder();
      if (result.status === "selected" && result.path) {
        setParentPath(result.path);
        setPickerMessage(null);
      } else {
        setPickerMessage(t("projectCreate.pickerCanceled"));
      }
    } catch (error) {
      setPickerMessage(translateApiError(t, error));
    } finally {
      setPickerState("idle");
    }
  }

  function handleSelectStandard(value: string): void {
    setStandardVersionId(value);
    setChapterIds([]);
  }

  function validateLocal(): FieldError[] {
    const found: FieldError[] = [];
    if (!isNameValid(projectName)) {
      found.push({
        path: "name",
        message: t("errors.projects.nameInvalid"),
      });
    }
    if (parentPath.trim() === "") {
      found.push({
        path: "parent_path",
        message: t("errors.projects.parentNotFound"),
      });
    }
    if (standardVersionId === null) {
      found.push({
        path: "standard_version_id",
        message: t("errors.projects.standardUnavailable"),
      });
    }
    if (chapterIds.length === 0) {
      found.push({
        path: "chapter_ids",
        message: t("errors.projects.chapterRequired"),
      });
    }
    for (const group of activeFields) {
      for (const field of group.fields) {
        if (field.requirement === "required_on_create") {
          const raw = (values[field.id] ?? "").trim();
          if (raw === "") {
            found.push({
              path: `values.${field.id}`,
              message: t("errors.projects.fieldRequired"),
            });
          }
        }
      }
    }
    return found;
  }

  function buildPayload(): ProjectCreateRequest {
    const normalizedValues: Record<string, string | string[]> = {};
    const fieldTypeById = new Map<string, string>();
    for (const group of activeFields) {
      for (const field of group.fields) {
        fieldTypeById.set(field.id, field.field_type);
      }
    }
    for (const [fieldId, raw] of Object.entries(values)) {
      const fieldType = fieldTypeById.get(fieldId);
      if (fieldType === undefined) continue;
      if (raw.trim() === "") continue;
      if (fieldType === "name_list") {
        normalizedValues[fieldId] = raw
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "");
        if ((normalizedValues[fieldId] as string[]).length === 0) {
          delete normalizedValues[fieldId];
        }
      } else {
        normalizedValues[fieldId] = raw;
      }
    }
    return {
      name: projectName,
      parent_path: parentPath,
      standard_version_id: standardVersionId ?? "",
      chapter_ids: chapterIds,
      values: normalizedValues,
    };
  }

  async function submit(): Promise<void> {
    const local = validateLocal();
    if (local.length > 0) {
      setIssues(local);
      setFailureMessage(t("errors.projects.invalid"));
      focusFirst(local[0]?.path);
      return;
    }
    if (selectedVersion && !selectedVersion.structure_locked) {
      setConfirmingLock(true);
      return;
    }
    await doCreate();
  }

  async function doCreate(): Promise<void> {
    setCreating(true);
    setIssues([]);
    setFailureMessage(null);
    setConfirmingLock(false);
    try {
      const payload = buildPayload();
      const created = await createProject(payload);
      navigate(`/projects/workspace?path=${encodeURIComponent(created.path)}`, {
        state: created,
      });
    } catch (error) {
      setIssues(issuesFromError(error));
      setFailureMessage(translateApiError(t, error) || t("projectCreate.createFailed"));
      setCreating(false);
      const first = issuesFromError(error)[0]?.path;
      if (first) focusFirst(first);
    }
  }

  function focusFirst(path: string | undefined): void {
    if (!path) return;
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `[data-field-path="${path}"] input, [data-field-path="${path}"] textarea`,
        )
        ?.focus();
    });
  }

  const predicted = predictedFolder(parentPath, projectName);
  const chapters = standardQuery.data?.chapters ?? [];

  return (
    <WorkspaceShell title={t("projectCreate.title")}>
      {failureMessage !== null && <Alert type="error" message={failureMessage} showIcon />}
      {issues.length > 0 && (
        <Alert
          type="error"
          message={t("errors.projects.invalid")}
          description={
            <ul>
              {issues.map((issue) => (
                <li key={issue.path}>{issue.message}</li>
              ))}
            </ul>
          }
          showIcon
        />
      )}

      <div data-field-path="parent_path">
        <label>
          {t("projectCreate.parentPath")}
          <Input
            value={parentPath}
            placeholder={t("projectCreate.parentPlaceholder")}
            onChange={(event) => setParentPath(event.target.value)}
            status={issueByPath.has("parent_path") ? "error" : undefined}
          />
        </label>
        <Button onClick={() => void handlePickFolder()} loading={pickerState === "picking"}>
          {t("projectCreate.pickFolder")}
        </Button>
        {pickerMessage !== null && <p>{pickerMessage}</p>}
        {issueByPath.get("parent_path") && <p role="alert">{issueByPath.get("parent_path")}</p>}
      </div>

      <div data-field-path="name">
        <label>
          {t("projectCreate.projectName")}
          <Input
            value={projectName}
            placeholder={t("projectCreate.projectNamePlaceholder")}
            onChange={(event) => setProjectName(event.target.value)}
            status={issueByPath.has("name") ? "error" : undefined}
          />
        </label>
        {issueByPath.get("name") && <p role="alert">{issueByPath.get("name")}</p>}
      </div>

      <div>
        <span>{t("projectCreate.predictedPath")}</span>
        <p>{predicted ?? t("projectCreate.predictedEmpty")}</p>
      </div>

      <div data-field-path="standard_version_id">
        <label>
          {t("projectCreate.standard")}
          <Select
            value={standardVersionId ?? undefined}
            placeholder={t("projectCreate.standardPlaceholder")}
            onChange={(value: string) => handleSelectStandard(value)}
            options={activeVersions.map((item) => ({
              value: item.standard_version_id,
              label: `${item.label}（${t(item.structure_locked ? "projectCreate.standardLocked" : "projectCreate.standardUnlocked")}）`,
            }))}
            status={issueByPath.has("standard_version_id") ? "error" : undefined}
          />
        </label>
        {activeVersions.length === 0 && <p>{t("projectCreate.noStandards")}</p>}
        {issueByPath.get("standard_version_id") && (
          <p role="alert">{issueByPath.get("standard_version_id")}</p>
        )}
      </div>

      <div data-field-path="chapter_ids">
        <span>{t("projectCreate.chapters")}</span>
        {standardVersionId === null && <p>{t("projectCreate.noChapters")}</p>}
        {standardQuery.isPending && standardVersionId !== null && (
          <Spin tip={t("projectCreate.loading")} />
        )}
        {chapters.length > 0 && (
          <Checkbox.Group
            value={chapterIds}
            onChange={(checked) => setChapterIds(checked as string[])}
          >
            {chapters.map((chapter) => (
              <Checkbox key={chapter.chapter_id} value={chapter.chapter_id}>
                {`${chapter.chapter_id} ${chapter.name}`}
              </Checkbox>
            ))}
          </Checkbox.Group>
        )}
        {issueByPath.get("chapter_ids") && <p role="alert">{issueByPath.get("chapter_ids")}</p>}
      </div>

      <section aria-label={t("projectCreate.values")}>
        <h2>{t("projectCreate.values")}</h2>
        {activeFields.length === 0 && <p>{t("projectCreate.noFields")}</p>}
        {activeFields.map((group) => (
          <section key={group.id} aria-label={group.display_name}>
            <h3>{group.display_name}</h3>
            {group.fields.map((field) => {
              const path = `values.${field.id}`;
              const value = values[field.id] ?? "";
              return (
                <div key={field.id} data-field-path={path}>
                  <label>
                    <span>
                      {field.display_name}
                      {field.requirement === "required_on_create" && (
                        <Tag color="error">{t("projectCreate.requiredOnCreate")}</Tag>
                      )}
                      <Tag>{t(`projectInformation.${fieldTypeLabel(field.field_type)}`)}</Tag>
                    </span>
                    {field.field_type === "multi_line_text" || field.field_type === "name_list" ? (
                      <Input.TextArea
                        value={value}
                        rows={3}
                        placeholder={
                          field.field_type === "name_list" ? t("projectCreate.listHint") : undefined
                        }
                        onChange={(event) =>
                          setValues((prev) => ({ ...prev, [field.id]: event.target.value }))
                        }
                        status={issueByPath.has(path) ? "error" : undefined}
                      />
                    ) : (
                      <Input
                        value={value}
                        placeholder={
                          field.field_type === "date"
                            ? t("projectCreate.dateHint")
                            : field.field_type === "datetime_hour"
                              ? t("projectCreate.datetimeHint")
                              : undefined
                        }
                        onChange={(event) =>
                          setValues((prev) => ({ ...prev, [field.id]: event.target.value }))
                        }
                        status={issueByPath.has(path) ? "error" : undefined}
                      />
                    )}
                  </label>
                  {issueByPath.get(path) && <p role="alert">{issueByPath.get(path)}</p>}
                </div>
              );
            })}
          </section>
        ))}
      </section>

      <Button type="primary" onClick={() => void submit()} loading={creating}>
        {creating ? t("projectCreate.creating") : t("projectCreate.create")}
      </Button>

      <Modal
        open={confirmingLock}
        title={t("projectCreate.lockWarningTitle")}
        okText={t("projectCreate.confirmCreate")}
        cancelText={t("projectCreate.cancel")}
        onOk={() => void doCreate()}
        onCancel={() => setConfirmingLock(false)}
        confirmLoading={creating}
      >
        <p>{t("projectCreate.lockWarning")}</p>
      </Modal>
    </WorkspaceShell>
  );
}

function fieldTypeLabel(fieldType: string): string {
  switch (fieldType) {
    case "single_line_text":
      return "singleLineText";
    case "multi_line_text":
      return "multiLineText";
    case "date":
      return "date";
    case "datetime_hour":
      return "datetimeHour";
    case "name_list":
      return "nameList";
    default:
      return "singleLineText";
  }
}
