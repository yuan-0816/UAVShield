import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Input, Spin, Tabs, Tag } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import { fetchProjectInfoCatalog } from "../api/projectInformation";
import {
  openProject,
  saveProject,
  type ProjectCreateResponse,
  type ProjectOpenResponse,
} from "../api/projects";
import { fetchStandard } from "../api/standards";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { formatTaipeiDateTime } from "../format";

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

function toEditableString(fieldType: string, stored: unknown): string {
  if (stored === null || stored === undefined) return "";
  if (Array.isArray(stored)) return stored.map((item) => String(item)).join("\n");
  if (typeof stored === "string") {
    if (fieldType === "datetime_hour") {
      return formatTaipeiDateTime(stored) ?? stored;
    }
    return stored;
  }
  return String(stored);
}

function toPayloadValue(fieldType: string, raw: string): string | string[] | undefined {
  if (raw.trim() === "") return undefined;
  if (fieldType === "name_list") {
    const items = raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    return items.length > 0 ? items : undefined;
  }
  return raw;
}

export function ProjectWorkspacePage() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const stateCreated = isProjectCreateResponse(location.state) ? location.state : null;
  const queryPath = searchParams.get("path");
  const path = queryPath ?? stateCreated?.path ?? null;

  if (path === null) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")}>
        <p>{t("projectWorkspace.missingPath")}</p>
      </WorkspaceShell>
    );
  }

  return <WorkspaceLoader path={path} fallback={stateCreated} />;
}

function WorkspaceLoader({
  path,
  fallback,
}: {
  path: string;
  fallback: ProjectCreateResponse | null;
}) {
  const { t } = useTranslation();
  const openQuery = useQuery({
    queryKey: ["project-open", path],
    queryFn: () => openProject({ path }),
    retry: false,
    initialData: fallback
      ? {
          project_id: fallback.project_id,
          name: fallback.name,
          path: fallback.path,
          standard_id: fallback.standard_id,
          standard_version: fallback.standard_version,
          standard_version_id: fallback.standard_version_id,
          chapter_ids: fallback.chapter_ids,
          values: (fallback.values ?? {}) as Record<string, unknown>,
        }
      : undefined,
  });

  if (openQuery.isPending) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")}>
        <Spin tip={t("projectWorkspace.loading")} />
      </WorkspaceShell>
    );
  }

  if (openQuery.isError) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")}>
        <p>{t("projectWorkspace.openFailed")}</p>
        <p>{translateApiError(t, openQuery.error)}</p>
      </WorkspaceShell>
    );
  }

  return <WorkspaceEditor key={openQuery.data.path} project={openQuery.data} />;
}

function WorkspaceEditor({ project }: { project: ProjectOpenResponse }) {
  const { t } = useTranslation();
  const catalogQuery = useQuery({
    queryKey: ["project-information-catalog"],
    queryFn: fetchProjectInfoCatalog,
    retry: false,
  });
  const standardQuery = useQuery({
    queryKey: ["standard", project.standard_version_id],
    queryFn: () => fetchStandard(project.standard_version_id),
    retry: false,
  });

  if (catalogQuery.isPending || standardQuery.isPending) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")}>
        <Spin tip={t("projectWorkspace.loading")} />
      </WorkspaceShell>
    );
  }

  if (catalogQuery.isError || standardQuery.isError) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")}>
        <p>{t("projectWorkspace.loadFailed")}</p>
        <p>{translateApiError(t, catalogQuery.error ?? standardQuery.error)}</p>
      </WorkspaceShell>
    );
  }

  return (
    <ProjectForm project={project} catalog={catalogQuery.data} standard={standardQuery.data} />
  );
}

type Catalog = Awaited<ReturnType<typeof fetchProjectInfoCatalog>>;
type Standard = Awaited<ReturnType<typeof fetchStandard>>;

function ProjectForm({
  project,
  catalog,
  standard,
}: {
  project: ProjectOpenResponse;
  catalog: Catalog;
  standard: Standard;
}) {
  const { t } = useTranslation();

  const fieldTypeById = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of catalog.groups ?? []) {
      for (const field of group.fields ?? []) {
        map.set(field.id, field.field_type);
      }
    }
    return map;
  }, [catalog]);

  const activeGroups = useMemo(() => {
    const groups: Array<{
      id: string;
      display_name: string;
      fields: Array<{ id: string; display_name: string; field_type: string }>;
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
          })),
        });
      }
    }
    return groups;
  }, [catalog]);

  const initialValues = useMemo(() => {
    const record: Record<string, string> = {};
    const stored = (project.values ?? {}) as Record<string, unknown>;
    for (const [fieldId, value] of Object.entries(stored)) {
      const fieldType = fieldTypeById.get(fieldId) ?? "single_line_text";
      record[fieldId] = toEditableString(fieldType, value);
    }
    return record;
  }, [project, fieldTypeById]);

  const [savedName, setSavedName] = useState(project.name);
  const [savedValues, setSavedValues] = useState<Record<string, string>>(initialValues);
  const [savedChapters, setSavedChapters] = useState<string[]>([...project.chapter_ids]);

  const [name, setName] = useState(project.name);
  const [values, setValues] = useState<Record<string, string>>(initialValues);
  const [chapterIds, setChapterIds] = useState<string[]>([...project.chapter_ids]);
  const [issues, setIssues] = useState<FieldError[]>([]);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const savedChapterSet = useMemo(() => new Set(savedChapters), [savedChapters]);
  const currentChapterSet = useMemo(() => new Set(chapterIds), [chapterIds]);
  const scopeDirty =
    savedChapterSet.size !== currentChapterSet.size ||
    [...currentChapterSet].some((id) => !savedChapterSet.has(id));
  const valuesDirty =
    savedName !== name || JSON.stringify(savedValues) !== JSON.stringify(values) || scopeDirty;
  const dirty = valuesDirty;
  const displayState = saving ? "saving" : saveFailed ? "failed" : dirty ? "unsaved" : "saved";

  useEffect(() => {
    if (!dirty && !saveFailed) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, saveFailed]);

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

  async function handleSave(): Promise<void> {
    const local: FieldError[] = [];
    if (!isNameValid(name)) {
      local.push({ path: "name", message: t("errors.projects.nameInvalid") });
    }
    if (chapterIds.length === 0) {
      local.push({ path: "chapter_ids", message: t("errors.projects.chapterRequired") });
    }
    if (local.length > 0) {
      setIssues(local);
      setFailureMessage(t("projectWorkspace.saveError"));
      setSaveFailed(true);
      focusFirst(local[0]?.path);
      return;
    }
    setSaving(true);
    setIssues([]);
    setFailureMessage(null);
    setSuccessMessage(null);
    try {
      const payloadValues: Record<string, string | string[]> = {};
      for (const [fieldId, raw] of Object.entries(values)) {
        const fieldType = fieldTypeById.get(fieldId);
        if (fieldType === undefined) continue;
        const converted = toPayloadValue(fieldType, raw);
        if (converted !== undefined) payloadValues[fieldId] = converted;
      }
      const saved = await saveProject({
        path: project.path,
        name,
        chapter_ids: chapterIds,
        values: payloadValues,
      });
      const nextValues: Record<string, string> = {};
      const stored = (saved.values ?? {}) as Record<string, unknown>;
      for (const [fieldId, value] of Object.entries(stored)) {
        const fieldType = fieldTypeById.get(fieldId) ?? "single_line_text";
        nextValues[fieldId] = toEditableString(fieldType, value);
      }
      setSavedName(saved.name);
      setSavedValues(nextValues);
      setSavedChapters([...saved.chapter_ids]);
      setName(saved.name);
      setValues(nextValues);
      setChapterIds([...saved.chapter_ids]);
      setSaveFailed(false);
      setSuccessMessage(t("projectWorkspace.saveSuccess"));
    } catch (error) {
      const fieldIssues = issuesFromError(error);
      setIssues(fieldIssues);
      setFailureMessage(translateApiError(t, error) || t("projectWorkspace.saveError"));
      setSaveFailed(true);
      const first = fieldIssues[0]?.path;
      if (first) focusFirst(first);
    } finally {
      setSaving(false);
    }
  }

  function handleDiscard(): void {
    setName(savedName);
    setValues(savedValues);
    setChapterIds([...savedChapters]);
    setIssues([]);
    setFailureMessage(null);
    setSuccessMessage(null);
    setSaveFailed(false);
  }

  const chapters = standard.chapters ?? [];

  return (
    <WorkspaceShell title={t("projectWorkspace.title")}>
      <dl>
        <dt>{t("projectWorkspace.projectId")}</dt>
        <dd>{project.project_id}</dd>
        <dt>{t("projectWorkspace.path")}</dt>
        <dd>{project.path}</dd>
        <dt>{t("projectWorkspace.standard")}</dt>
        <dd>{`${standard.name || standard.standard_id} ${standard.version}`}</dd>
      </dl>

      <div>
        <Tag
          color={
            displayState === "saved"
              ? "success"
              : displayState === "failed"
                ? "error"
                : displayState === "saving"
                  ? "processing"
                  : "warning"
          }
        >
          {t(`projectWorkspace.${displayState}`)}
        </Tag>
        {dirty && <span>{t("projectWorkspace.unsavedHint")}</span>}
        {successMessage && <span>{successMessage}</span>}
      </div>

      {failureMessage !== null && <Alert type="error" message={failureMessage} showIcon />}
      {issues.length > 0 && (
        <Alert
          type="error"
          message={t("projectWorkspace.saveError")}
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

      <Tabs
        items={[
          {
            key: "info",
            label: t("projectWorkspace.infoTab"),
            children: (
              <div>
                <div data-field-path="name">
                  <label>
                    {t("projectWorkspace.projectName")}
                    <Input
                      value={name}
                      placeholder={t("projectWorkspace.projectNamePlaceholder")}
                      onChange={(event) => setName(event.target.value)}
                      status={issueByPath.has("name") ? "error" : undefined}
                    />
                  </label>
                  {issueByPath.get("name") && <p role="alert">{issueByPath.get("name")}</p>}
                </div>
                <section aria-label={t("projectWorkspace.values")}>
                  <h2>{t("projectWorkspace.values")}</h2>
                  {activeGroups.length === 0 && <p>{t("projectWorkspace.noFields")}</p>}
                  {activeGroups.map((group) => (
                    <section key={group.id} aria-label={group.display_name}>
                      <h3>{group.display_name}</h3>
                      {group.fields.map((field) => {
                        const fieldPath = `values.${field.id}`;
                        const value = values[field.id] ?? "";
                        const isLong =
                          field.field_type === "multi_line_text" ||
                          field.field_type === "name_list";
                        return (
                          <div key={field.id} data-field-path={fieldPath}>
                            <label>
                              <span>{field.display_name}</span>
                              {isLong ? (
                                <Input.TextArea
                                  value={value}
                                  rows={3}
                                  placeholder={
                                    field.field_type === "name_list"
                                      ? t("projectWorkspace.listHint")
                                      : undefined
                                  }
                                  onChange={(event) =>
                                    setValues((prev) => ({
                                      ...prev,
                                      [field.id]: event.target.value,
                                    }))
                                  }
                                  status={issueByPath.has(fieldPath) ? "error" : undefined}
                                />
                              ) : (
                                <Input
                                  value={value}
                                  placeholder={
                                    field.field_type === "date"
                                      ? t("projectWorkspace.dateHint")
                                      : field.field_type === "datetime_hour"
                                        ? t("projectWorkspace.datetimeHint")
                                        : undefined
                                  }
                                  onChange={(event) =>
                                    setValues((prev) => ({
                                      ...prev,
                                      [field.id]: event.target.value,
                                    }))
                                  }
                                  status={issueByPath.has(fieldPath) ? "error" : undefined}
                                />
                              )}
                            </label>
                            {issueByPath.get(fieldPath) && (
                              <p role="alert">{issueByPath.get(fieldPath)}</p>
                            )}
                          </div>
                        );
                      })}
                    </section>
                  ))}
                </section>
              </div>
            ),
          },
          {
            key: "scope",
            label: t("projectWorkspace.scopeTab"),
            children: (
              <div data-field-path="chapter_ids">
                <p>{t("projectWorkspace.scopeHint")}</p>
                {scopeDirty && <Tag color="warning">{t("projectWorkspace.scopeUnsaved")}</Tag>}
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
                {issueByPath.get("chapter_ids") && (
                  <p role="alert">{issueByPath.get("chapter_ids")}</p>
                )}
              </div>
            ),
          },
        ]}
      />

      <div>
        <Button type="primary" onClick={() => void handleSave()} loading={saving}>
          {saving ? t("projectWorkspace.saving") : t("projectWorkspace.saveProject")}
        </Button>
        <Button onClick={handleDiscard} disabled={!dirty && !saveFailed}>
          {t("projectWorkspace.discardChanges")}
        </Button>
      </div>
    </WorkspaceShell>
  );
}

function isProjectCreateResponse(value: unknown): value is ProjectCreateResponse {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["project_id"] === "string" &&
    typeof record["path"] === "string" &&
    typeof record["standard_id"] === "string" &&
    typeof record["standard_version"] === "string"
  );
}
