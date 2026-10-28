import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Select, Spin, Tag } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  fetchProjectInfoCatalog,
  saveProjectInfoCatalog,
  type ProjectInfoCatalog,
  type ProjectInfoCatalogUpdate,
} from "../api/projectInformation";
import { WorkspaceShell } from "../components/WorkspaceShell";

type SaveState = "unsaved" | "saving" | "saved" | "failed";
type FieldIssue = { path: string; message: string };
type DeleteTarget = { kind: "group"; index: number };

const saveColors: Record<SaveState, string> = {
  unsaved: "warning",
  saving: "processing",
  saved: "success",
  failed: "error",
};

const TEXT_TYPES = new Set(["single_line_text", "multi_line_text"]);

function toUpdate(catalog: ProjectInfoCatalog): ProjectInfoCatalogUpdate {
  return {
    groups: catalog.groups.map((group) => ({
      id: group.id,
      display_name: group.display_name,
      fields: group.fields.map((field) => ({
        id: field.id,
        display_name: field.display_name,
        field_type: field.field_type,
        requirement: field.requirement,
        declaration_tag: field.declaration_tag ?? null,
        declaration_tag_history: [...(field.declaration_tag_history ?? [])],
        is_active: field.is_active,
      })),
    })),
  };
}

function sameCatalog(left: ProjectInfoCatalogUpdate, right: ProjectInfoCatalogUpdate): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function swapped<T>(items: T[], index: number, offset: -1 | 1): T[] | null {
  const target = index + offset;
  const current = items[index];
  const neighbour = items[target];
  if (current === undefined || neighbour === undefined) {
    return null;
  }
  const next = [...items];
  next[index] = neighbour;
  next[target] = current;
  return next;
}

export function ProjectInformationPage() {
  const { t } = useTranslation();
  const catalogQuery = useQuery({
    queryKey: ["project-information-catalog"],
    queryFn: fetchProjectInfoCatalog,
    retry: false,
  });

  if (catalogQuery.isPending) {
    return (
      <WorkspaceShell title={t("workspaces.projectInformation")}>
        <Spin tip={t("projectInformation.loading")} />
      </WorkspaceShell>
    );
  }

  if (catalogQuery.isError) {
    return (
      <WorkspaceShell title={t("workspaces.projectInformation")}>
        <p>{t("projectInformation.loadFailed")}</p>
        <p>{translateApiError(t, catalogQuery.error)}</p>
      </WorkspaceShell>
    );
  }

  return <CatalogEditor initial={catalogQuery.data} />;
}

function CatalogEditor({ initial }: { initial: ProjectInfoCatalog }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<ProjectInfoCatalogUpdate>(() => toUpdate(initial));
  const [savedSnapshot, setSavedSnapshot] = useState<ProjectInfoCatalogUpdate>(() =>
    toUpdate(initial),
  );
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const savedGroupIds = useMemo(
    () => new Set(savedSnapshot?.groups.map((group) => group.id) ?? []),
    [savedSnapshot],
  );
  const savedFieldIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of savedSnapshot?.groups ?? []) {
      for (const field of group.fields) {
        ids.add(field.id);
      }
    }
    return ids;
  }, [savedSnapshot]);

  useEffect(() => {
    if (saveState === "saved") {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [saveState]);

  const issueByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const issue of issues) {
      if (!map.has(issue.path)) {
        map.set(issue.path, issue.message);
      }
    }
    return map;
  }, [issues]);

  function markDirty(next: ProjectInfoCatalogUpdate): void {
    setDraft(next);
    setSaveState((state) => (state === "saving" ? state : "unsaved"));
  }

  function issuesFromError(error: unknown): FieldIssue[] {
    if (!(error instanceof ApiRequestError)) {
      return [];
    }
    if (error.issues.length > 0) {
      return error.issues.map((issue: ApiIssue) => ({
        path: issue.field_path ?? "",
        message: t(issue.message_key, issue.params),
      }));
    }
    if (error.fieldPath === null) {
      return [];
    }
    return [{ path: error.fieldPath, message: t(error.messageKey, error.params) }];
  }

  async function handleSave(): Promise<void> {
    if (saveState === "saving") {
      return;
    }
    setSaveState("saving");
    setIssues([]);
    setFailureMessage(null);
    try {
      const saved = await saveProjectInfoCatalog(draft);
      const update = toUpdate(saved);
      queryClient.setQueryData(["project-information-catalog"], saved);
      setDraft(update);
      setSavedSnapshot(update);
      setSaveState("saved");
    } catch (error) {
      const fieldIssues = issuesFromError(error);
      setIssues(fieldIssues);
      setFailureMessage(translateApiError(t, error));
      setSaveState("failed");
      const firstPath = fieldIssues[0]?.path;
      if (firstPath) {
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[data-field-path="${firstPath}"] input`)?.focus();
        });
      }
    }
  }

  function handleAddGroup(): void {
    markDirty({
      groups: [...draft.groups, { id: "", display_name: "", fields: [] }],
    });
  }

  function handleMoveGroup(index: number, offset: -1 | 1): void {
    const next = swapped(draft.groups, index, offset);
    if (next !== null) {
      markDirty({ groups: next });
    }
  }

  function handleDeleteGroup(index: number): void {
    markDirty({ groups: draft.groups.filter((_, i) => i !== index) });
    setDeleteTarget(null);
  }

  function handleAddField(groupIndex: number): void {
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: [
                ...group.fields,
                {
                  id: "",
                  display_name: "",
                  field_type: "single_line_text",
                  requirement: "optional",
                  declaration_tag: null,
                  declaration_tag_history: [],
                  is_active: true,
                },
              ],
            }
          : group,
      ),
    });
  }

  function handleMoveField(groupIndex: number, fieldIndex: number, offset: -1 | 1): void {
    const group = draft.groups[groupIndex];
    if (!group) {
      return;
    }
    const next = swapped(group.fields, fieldIndex, offset);
    if (next !== null) {
      markDirty({
        groups: draft.groups.map((item, i) =>
          i === groupIndex ? { ...item, fields: next } : item,
        ),
      });
    }
  }

  function handleRemoveUnsavedField(groupIndex: number, fieldIndex: number): void {
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? { ...group, fields: group.fields.filter((_, j) => j !== fieldIndex) }
          : group,
      ),
    });
  }

  function handleToggleFieldActive(
    groupIndex: number,
    fieldIndex: number,
    isActive: boolean,
  ): void {
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: group.fields.map((entry, j) =>
                j === fieldIndex ? { ...entry, is_active: isActive } : entry,
              ),
            }
          : group,
      ),
    });
  }

  function handleFieldTypeChange(groupIndex: number, fieldIndex: number, value: string): void {
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: group.fields.map((entry, j) => {
                if (j !== fieldIndex) {
                  return entry;
                }
                const isText = TEXT_TYPES.has(value);
                return {
                  ...entry,
                  field_type: value,
                  declaration_tag: isText ? entry.declaration_tag : null,
                };
              }),
            }
          : group,
      ),
    });
  }

  const dirty = !sameCatalog(draft, savedSnapshot);
  const displayState: SaveState =
    saveState === "saving"
      ? "saving"
      : saveState === "failed"
        ? "failed"
        : dirty
          ? "unsaved"
          : "saved";

  return (
    <WorkspaceShell title={t("workspaces.projectInformation")}>
      <div className="catalog-toolbar">
        <Tag color={saveColors[displayState]}>{t(`projectInformation.save.${displayState}`)}</Tag>
        <Button type="primary" onClick={() => void handleSave()} loading={saveState === "saving"}>
          {t("projectInformation.saveSettings")}
        </Button>
        <Button onClick={handleAddGroup}>{t("projectInformation.addGroup")}</Button>
      </div>

      {failureMessage !== null && <Alert type="error" message={failureMessage} showIcon />}
      {issues.length > 0 && (
        <Alert
          type="error"
          message={t("errors.projectInformation.invalid")}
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

      {draft.groups.length === 0 ? (
        <p>{t("projectInformation.emptyGroups")}</p>
      ) : (
        draft.groups.map((group, groupIndex) => {
          const groupPath = `groups.${groupIndex}`;
          const groupLocked = group.id !== "" && savedGroupIds.has(group.id);
          return (
            <section
              key={`${groupPath}-${group.id}`}
              aria-label={`${t("projectInformation.groupName")} ${groupIndex + 1}`}
            >
              <h2>{`${group.display_name || t("projectInformation.groupName")} (${group.id || "-"})`}</h2>
              <div data-field-path={`${groupPath}.id`}>
                <label>
                  {t("projectInformation.groupId")}
                  <Input
                    value={group.id}
                    disabled={groupLocked}
                    onChange={(event) =>
                      markDirty({
                        groups: draft.groups.map((item, i) =>
                          i === groupIndex ? { ...item, id: event.target.value } : item,
                        ),
                      })
                    }
                    status={issueByPath.has(`${groupPath}.id`) ? "error" : undefined}
                  />
                </label>
                {issueByPath.get(`${groupPath}.id`) && (
                  <p role="alert">{issueByPath.get(`${groupPath}.id`)}</p>
                )}
              </div>
              <div data-field-path={`${groupPath}.display_name`}>
                <label>
                  {t("projectInformation.groupName")}
                  <Input
                    value={group.display_name}
                    onChange={(event) =>
                      markDirty({
                        groups: draft.groups.map((item, i) =>
                          i === groupIndex ? { ...item, display_name: event.target.value } : item,
                        ),
                      })
                    }
                    status={issueByPath.has(`${groupPath}.display_name`) ? "error" : undefined}
                  />
                </label>
                {issueByPath.get(`${groupPath}.display_name`) && (
                  <p role="alert">{issueByPath.get(`${groupPath}.display_name`)}</p>
                )}
              </div>
              <div>
                <Button disabled={groupIndex === 0} onClick={() => handleMoveGroup(groupIndex, -1)}>
                  {t("projectInformation.moveUp")}
                </Button>
                <Button
                  disabled={groupIndex === draft.groups.length - 1}
                  onClick={() => handleMoveGroup(groupIndex, 1)}
                >
                  {t("projectInformation.moveDown")}
                </Button>
                <Button
                  danger
                  disabled={group.fields.length > 0}
                  onClick={() => setDeleteTarget({ kind: "group", index: groupIndex })}
                >
                  {t("projectInformation.deleteGroup")}
                </Button>
                <Button onClick={() => handleAddField(groupIndex)}>
                  {t("projectInformation.addField")}
                </Button>
              </div>

              {group.fields.length === 0 ? (
                <p>{t("projectInformation.emptyFields")}</p>
              ) : (
                group.fields.map((field, fieldIndex) => {
                  const fieldPath = `${groupPath}.fields.${fieldIndex}`;
                  const fieldLocked = field.id !== "" && savedFieldIds.has(field.id);
                  const isNewField = !fieldLocked;
                  const isTextType = TEXT_TYPES.has(field.field_type);
                  return (
                    <div key={`${fieldPath}-${field.id}`}>
                      <div>
                        <Tag color={field.is_active ? "success" : "default"}>
                          {t(
                            field.is_active
                              ? "projectInformation.fieldActive"
                              : "projectInformation.fieldInactive",
                          )}
                        </Tag>
                      </div>
                      <div data-field-path={`${fieldPath}.id`}>
                        <label>
                          {t("projectInformation.fieldId")}
                          <Input
                            value={field.id}
                            disabled={fieldLocked}
                            onChange={(event) =>
                              markDirty({
                                groups: draft.groups.map((item, i) =>
                                  i === groupIndex
                                    ? {
                                        ...item,
                                        fields: item.fields.map((entry, j) =>
                                          j === fieldIndex
                                            ? { ...entry, id: event.target.value }
                                            : entry,
                                        ),
                                      }
                                    : item,
                                ),
                              })
                            }
                            status={issueByPath.has(`${fieldPath}.id`) ? "error" : undefined}
                          />
                        </label>
                        {issueByPath.get(`${fieldPath}.id`) && (
                          <p role="alert">{issueByPath.get(`${fieldPath}.id`)}</p>
                        )}
                      </div>
                      <div data-field-path={`${fieldPath}.display_name`}>
                        <label>
                          {t("projectInformation.fieldName")}
                          <Input
                            value={field.display_name}
                            onChange={(event) =>
                              markDirty({
                                groups: draft.groups.map((item, i) =>
                                  i === groupIndex
                                    ? {
                                        ...item,
                                        fields: item.fields.map((entry, j) =>
                                          j === fieldIndex
                                            ? {
                                                ...entry,
                                                display_name: event.target.value,
                                              }
                                            : entry,
                                        ),
                                      }
                                    : item,
                                ),
                              })
                            }
                            status={
                              issueByPath.has(`${fieldPath}.display_name`) ? "error" : undefined
                            }
                          />
                        </label>
                        {issueByPath.get(`${fieldPath}.display_name`) && (
                          <p role="alert">{issueByPath.get(`${fieldPath}.display_name`)}</p>
                        )}
                      </div>
                      <div data-field-path={`${fieldPath}.field_type`}>
                        <label>
                          {t("projectInformation.fieldType")}
                          <Select
                            value={field.field_type}
                            onChange={(value: string) =>
                              handleFieldTypeChange(groupIndex, fieldIndex, value)
                            }
                            options={[
                              {
                                value: "single_line_text",
                                label: t("projectInformation.singleLineText"),
                              },
                              {
                                value: "multi_line_text",
                                label: t("projectInformation.multiLineText"),
                              },
                              {
                                value: "date",
                                label: t("projectInformation.date"),
                              },
                              {
                                value: "datetime_hour",
                                label: t("projectInformation.datetimeHour"),
                              },
                              {
                                value: "name_list",
                                label: t("projectInformation.nameList"),
                              },
                            ]}
                          />
                        </label>
                        {issueByPath.get(`${fieldPath}.field_type`) && (
                          <p role="alert">{issueByPath.get(`${fieldPath}.field_type`)}</p>
                        )}
                      </div>
                      <div data-field-path={`${fieldPath}.requirement`}>
                        <label>
                          {t("projectInformation.fieldRequirement")}
                          <Select
                            value={field.requirement}
                            onChange={(value: string) =>
                              markDirty({
                                groups: draft.groups.map((item, i) =>
                                  i === groupIndex
                                    ? {
                                        ...item,
                                        fields: item.fields.map((entry, j) =>
                                          j === fieldIndex
                                            ? { ...entry, requirement: value }
                                            : entry,
                                        ),
                                      }
                                    : item,
                                ),
                              })
                            }
                            options={[
                              {
                                value: "required_on_create",
                                label: t("projectInformation.requirementRequiredOnCreate"),
                              },
                              {
                                value: "required_before_report",
                                label: t("projectInformation.requirementRequiredBeforeReport"),
                              },
                              {
                                value: "optional",
                                label: t("projectInformation.requirementOptional"),
                              },
                            ]}
                          />
                        </label>
                        {issueByPath.get(`${fieldPath}.requirement`) && (
                          <p role="alert">{issueByPath.get(`${fieldPath}.requirement`)}</p>
                        )}
                      </div>
                      <div data-field-path={`${fieldPath}.declaration_tag`}>
                        <label>
                          {t("projectInformation.declarationTag")}
                          <Input
                            value={field.declaration_tag ?? ""}
                            disabled={!isTextType}
                            placeholder={t("projectInformation.declarationTagPlaceholder")}
                            onChange={(event) =>
                              markDirty({
                                groups: draft.groups.map((item, i) =>
                                  i === groupIndex
                                    ? {
                                        ...item,
                                        fields: item.fields.map((entry, j) =>
                                          j === fieldIndex
                                            ? {
                                                ...entry,
                                                declaration_tag:
                                                  event.target.value === ""
                                                    ? null
                                                    : event.target.value,
                                              }
                                            : entry,
                                        ),
                                      }
                                    : item,
                                ),
                              })
                            }
                            status={
                              issueByPath.has(`${fieldPath}.declaration_tag`) ? "error" : undefined
                            }
                          />
                        </label>
                        {issueByPath.get(`${fieldPath}.declaration_tag`) && (
                          <p role="alert">{issueByPath.get(`${fieldPath}.declaration_tag`)}</p>
                        )}
                        {(field.declaration_tag_history ?? []).length > 0 && (
                          <p>
                            <span>{t("projectInformation.declarationTagHistory")}</span>{" "}
                            {(field.declaration_tag_history ?? []).map((tag) => (
                              <Tag key={tag}>{tag}</Tag>
                            ))}
                          </p>
                        )}
                      </div>
                      <Button
                        disabled={fieldIndex === 0}
                        onClick={() => handleMoveField(groupIndex, fieldIndex, -1)}
                      >
                        {t("projectInformation.moveUp")}
                      </Button>
                      <Button
                        disabled={fieldIndex === group.fields.length - 1}
                        onClick={() => handleMoveField(groupIndex, fieldIndex, 1)}
                      >
                        {t("projectInformation.moveDown")}
                      </Button>
                      {isNewField ? (
                        <Button
                          danger
                          onClick={() => handleRemoveUnsavedField(groupIndex, fieldIndex)}
                        >
                          {t("projectInformation.cancel")}
                        </Button>
                      ) : field.is_active ? (
                        <Button
                          danger
                          onClick={() => handleToggleFieldActive(groupIndex, fieldIndex, false)}
                        >
                          {t("projectInformation.deactivateField")}
                        </Button>
                      ) : (
                        <Button
                          onClick={() => handleToggleFieldActive(groupIndex, fieldIndex, true)}
                        >
                          {t("projectInformation.reactivateField")}
                        </Button>
                      )}
                    </div>
                  );
                })
              )}
            </section>
          );
        })
      )}

      <Modal
        open={deleteTarget !== null}
        title={t("projectInformation.deleteGroupTitle")}
        okText={t("projectInformation.confirmDelete")}
        cancelText={t("projectInformation.cancel")}
        onOk={() => {
          if (deleteTarget?.kind === "group") {
            handleDeleteGroup(deleteTarget.index);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      >
        <p>{t("projectInformation.deleteGroupPrompt")}</p>
      </Modal>
    </WorkspaceShell>
  );
}
