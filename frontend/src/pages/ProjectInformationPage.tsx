import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Radio, Select, Spin, Tabs, Tag } from "antd";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  fetchTemplateSelection,
  scanDeclarationTemplate,
} from "../api/declarationTemplate";
import {
  fetchProjectInfoCatalog,
  saveProjectInfoCatalog,
  type ProjectInfoCatalog,
  type ProjectInfoCatalogUpdate,
} from "../api/projectInformation";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { DeclarationTemplateTab } from "./DeclarationTemplateTab";

type SaveState = "unsaved" | "saving" | "saved" | "failed";
type FieldIssue = { path: string; message: string };
type DeleteTarget = { kind: "group"; index: number };

const saveColors: Record<SaveState, string> = {
  unsaved: "warning",
  saving: "processing",
  saved: "success",
  failed: "error",
};

const TEXT_TYPES = new Set(["single_line_text", "multi_line_text", "date"]);
const FIXED_PHOTO_GROUPS = ["uav.photos", "gcs.photos", "environment.photos"] as const;
type FixedPhotoGroupId = (typeof FIXED_PHOTO_GROUPS)[number];
const PHOTO_SLOT_PREFIXES: Record<FixedPhotoGroupId, string> = {
  "uav.photos": "uav.",
  "gcs.photos": "gcs.",
  "environment.photos": "environment.",
};
const PHOTO_GROUP_DISPLAY_NAMES: Record<FixedPhotoGroupId, string> = {
  "uav.photos": "UAV 照片",
  "gcs.photos": "GCS 照片",
  "environment.photos": "環境照片",
};
const INITIAL_PHOTO_SLOTS: Record<
  FixedPhotoGroupId,
  Array<{ id: string; display_name: string; requirement: string }>
> = {
  "uav.photos": [
    { id: "uav.front", display_name: "UAV 正面", requirement: "required_before_report" },
    { id: "uav.back", display_name: "UAV 背面", requirement: "required_before_report" },
    { id: "uav.left", display_name: "UAV 左側", requirement: "required_before_report" },
    { id: "uav.right", display_name: "UAV 右側", requirement: "required_before_report" },
    { id: "uav.top", display_name: "UAV 上方", requirement: "required_before_report" },
    { id: "uav.bottom", display_name: "UAV 下方", requirement: "required_before_report" },
  ],
  "gcs.photos": [
    { id: "gcs.front", display_name: "GCS 正面", requirement: "required_before_report" },
    { id: "gcs.back", display_name: "GCS 背面", requirement: "required_before_report" },
  ],
  "environment.photos": [
    {
      id: "environment.overview",
      display_name: "檢測環境總覽",
      requirement: "required_before_report",
    },
  ],
};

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
        photo_slots: (field.photo_slots ?? []).map((slot) => ({
          id: slot.id,
          display_name: slot.display_name,
          requirement: slot.requirement,
          is_active: slot.is_active,
        })),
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

  return (
    <WorkspaceShell title={t("workspaces.projectInformation")}>
      <Tabs
        defaultActiveKey="fields"
        items={[
          {
            key: "fields",
            label: t("declarationTemplate.tabFields"),
            children: <CatalogEditor initial={catalogQuery.data} />,
          },
          {
            key: "template",
            label: t("declarationTemplate.tabTemplate"),
            children: <DeclarationTemplateTab catalog={catalogQuery.data} />,
          },
        ]}
      />
    </WorkspaceShell>
  );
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
  const [pickerTarget, setPickerTarget] = useState<{ group: number; field: number } | null>(null);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerCandidates, setPickerCandidates] = useState<string[]>([]);
  const [pickerSelected, setPickerSelected] = useState<string | null>(null);

  const occupiedTags = useMemo(() => {
    const tags = new Set<string>();
    for (const group of draft.groups) {
      for (const field of group.fields) {
        if (field.declaration_tag !== null && field.declaration_tag !== undefined) {
          tags.add(field.declaration_tag);
        }
        for (const history of field.declaration_tag_history ?? []) {
          tags.add(history);
        }
      }
    }
    return tags;
  }, [draft]);

  async function openTagPicker(groupIndex: number, fieldIndex: number): Promise<void> {
    setPickerTarget({ group: groupIndex, field: fieldIndex });
    setPickerLoading(true);
    setPickerError(null);
    setPickerCandidates([]);
    setPickerSelected(null);
    try {
      const selection = await fetchTemplateSelection();
      if (selection.path === null || selection.path === undefined || selection.path === "") {
        setPickerError(t("projectInformation.tagPickerNoSelection"));
        return;
      }
      const scan = await scanDeclarationTemplate();
      const field = draft.groups[groupIndex]?.fields[fieldIndex];
      if (field === undefined) {
        return;
      }
      const expected = field.field_type === "date" ? "date" : "plain_text";
      const candidates = scan.issues
        .filter(
          (issue) =>
            issue.kind === "unknown_tag" &&
            issue.tag !== null &&
            issue.tag !== "" &&
            (issue.detail["control_type"] ?? "") === expected &&
            !occupiedTags.has(issue.tag),
        )
        .map((issue) => issue.tag as string);
      setPickerCandidates([...new Set(candidates)].sort());
    } catch {
      setPickerError(t("projectInformation.tagPickerLoadFailed"));
    } finally {
      setPickerLoading(false);
    }
  }

  function confirmTagPicker(): void {
    if (pickerTarget === null || pickerSelected === null) {
      return;
    }
    const { group: groupIndex, field: fieldIndex } = pickerTarget;
    markDirty({
      groups: draft.groups.map((item, i) =>
        i === groupIndex
          ? {
              ...item,
              fields: item.fields.map((entry, j) =>
                j === fieldIndex ? { ...entry, declaration_tag: pickerSelected } : entry,
              ),
            }
          : item,
      ),
    });
    setPickerTarget(null);
  }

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
  const savedSlotIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of savedSnapshot?.groups ?? []) {
      for (const field of group.fields) {
        for (const slot of field.photo_slots ?? []) {
          ids.add(slot.id);
        }
      }
    }
    return ids;
  }, [savedSnapshot]);
  const presentPhotoGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of draft.groups) {
      for (const field of group.fields) {
        if ((FIXED_PHOTO_GROUPS as readonly string[]).includes(field.id)) {
          ids.add(field.id);
        }
      }
    }
    return ids;
  }, [draft]);
  const missingPhotoGroups = (FIXED_PHOTO_GROUPS as readonly string[]).filter(
    (id) => !presentPhotoGroupIds.has(id),
  );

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
                  photo_slots: [],
                },
              ],
            }
          : group,
      ),
    });
  }

  function handlePlaceMissingPhotoGroup(fixedId: FixedPhotoGroupId, groupIndex: number): void {
    const target = draft.groups[groupIndex];
    if (!target) {
      return;
    }
    const slots = INITIAL_PHOTO_SLOTS[fixedId].map((slot) => ({
      ...slot,
      is_active: true,
    }));
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: [
                ...group.fields,
                {
                  id: fixedId,
                  display_name: PHOTO_GROUP_DISPLAY_NAMES[fixedId],
                  field_type: "photo_group",
                  requirement: "optional",
                  declaration_tag: null,
                  declaration_tag_history: [],
                  is_active: true,
                  photo_slots: slots,
                },
              ],
            }
          : group,
      ),
    });
  }

  function handleMovePhotoGroup(
    fromGroupIndex: number,
    fieldIndex: number,
    toGroupIndex: number,
  ): void {
    if (fromGroupIndex === toGroupIndex) {
      return;
    }
    const source = draft.groups[fromGroupIndex];
    const moving = source?.fields[fieldIndex];
    if (!source || !moving) {
      return;
    }
    markDirty({
      groups: draft.groups.map((group, i) => {
        if (i === fromGroupIndex) {
          return { ...group, fields: group.fields.filter((_, j) => j !== fieldIndex) };
        }
        if (i === toGroupIndex) {
          return { ...group, fields: [...group.fields, moving] };
        }
        return group;
      }),
    });
  }

  function handleAddPhotoSlot(groupIndex: number, fieldIndex: number): void {
    const field = draft.groups[groupIndex]?.fields[fieldIndex];
    if (!field) {
      return;
    }
    const prefix = PHOTO_SLOT_PREFIXES[field.id as FixedPhotoGroupId] ?? "";
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: group.fields.map((entry, j) =>
                j === fieldIndex
                  ? {
                      ...entry,
                      photo_slots: [
                        ...(entry.photo_slots ?? []),
                        {
                          id: prefix,
                          display_name: "",
                          requirement: "optional",
                          is_active: true,
                        },
                      ],
                    }
                  : entry,
              ),
            }
          : group,
      ),
    });
  }

  function handleMoveSlot(
    groupIndex: number,
    fieldIndex: number,
    slotIndex: number,
    offset: -1 | 1,
  ): void {
    const slots = draft.groups[groupIndex]?.fields[fieldIndex]?.photo_slots ?? [];
    const next = swapped(slots, slotIndex, offset);
    if (next === null) {
      return;
    }
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: group.fields.map((entry, j) =>
                j === fieldIndex ? { ...entry, photo_slots: next } : entry,
              ),
            }
          : group,
      ),
    });
  }

  function handleRemoveUnsavedSlot(
    groupIndex: number,
    fieldIndex: number,
    slotIndex: number,
  ): void {
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: group.fields.map((entry, j) =>
                j === fieldIndex
                  ? {
                      ...entry,
                      photo_slots: (entry.photo_slots ?? []).filter((_, k) => k !== slotIndex),
                    }
                  : entry,
              ),
            }
          : group,
      ),
    });
  }

  function handleToggleSlotActive(
    groupIndex: number,
    fieldIndex: number,
    slotIndex: number,
    isActive: boolean,
  ): void {
    markDirty({
      groups: draft.groups.map((group, i) =>
        i === groupIndex
          ? {
              ...group,
              fields: group.fields.map((entry, j) =>
                j === fieldIndex
                  ? {
                      ...entry,
                      photo_slots: (entry.photo_slots ?? []).map((slot, k) =>
                        k === slotIndex ? { ...slot, is_active: isActive } : slot,
                      ),
                    }
                  : entry,
              ),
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
    <>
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
              key={groupPath}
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
                  if (field.field_type === "photo_group") {
                    return (
                      <div key={fieldPath}>
                        <div>
                          <Tag color="processing">{t("projectInformation.photoGroup")}</Tag>
                        </div>
                        <div data-field-path={`${fieldPath}.id`}>
                          <label>
                            {t("projectInformation.fieldId")}
                            <Input value={field.id} disabled />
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
                        {issueByPath.get(fieldPath) && (
                          <p role="alert">{issueByPath.get(fieldPath)}</p>
                        )}
                        <div>
                          <label>
                            {t("projectInformation.movePhotoGroup")}
                            <Select
                              value={String(groupIndex)}
                              onChange={(value: string) =>
                                handleMovePhotoGroup(groupIndex, fieldIndex, Number(value))
                              }
                              options={draft.groups.map((target, i) => ({
                                value: String(i),
                                label: `${target.display_name || t("projectInformation.groupName")} (${target.id || "-"})`,
                              }))}
                            />
                          </label>
                          <Button onClick={() => handleAddPhotoSlot(groupIndex, fieldIndex)}>
                            {t("projectInformation.addPhotoSlot")}
                          </Button>
                        </div>
                        {(field.photo_slots ?? []).map((slot, slotIndex) => {
                          const slotPath = `${fieldPath}.photo_slots.${slotIndex}`;
                          const slotLocked =
                            slot.id !== "" &&
                            slot.id !== PHOTO_SLOT_PREFIXES[field.id as FixedPhotoGroupId] &&
                            savedSlotIds.has(slot.id);
                          const isNewSlot = !savedSlotIds.has(slot.id) || slot.id === "";
                          return (
                            <div key={slotPath}>
                              <div>
                                <Tag color={slot.is_active ? "success" : "default"}>
                                  {t(
                                    slot.is_active
                                      ? "projectInformation.slotActive"
                                      : "projectInformation.slotInactive",
                                  )}
                                </Tag>
                              </div>
                              <div data-field-path={`${slotPath}.id`}>
                                <label>
                                  {t("projectInformation.photoSlotId")}
                                  <Input
                                    value={slot.id}
                                    disabled={slotLocked}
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
                                                        photo_slots: (entry.photo_slots ?? []).map(
                                                          (s, k) =>
                                                            k === slotIndex
                                                              ? { ...s, id: event.target.value }
                                                              : s,
                                                        ),
                                                      }
                                                    : entry,
                                                ),
                                              }
                                            : item,
                                        ),
                                      })
                                    }
                                    status={issueByPath.has(`${slotPath}.id`) ? "error" : undefined}
                                  />
                                </label>
                                {issueByPath.get(`${slotPath}.id`) && (
                                  <p role="alert">{issueByPath.get(`${slotPath}.id`)}</p>
                                )}
                              </div>
                              <div data-field-path={`${slotPath}.display_name`}>
                                <label>
                                  {t("projectInformation.photoSlotName")}
                                  <Input
                                    value={slot.display_name}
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
                                                        photo_slots: (entry.photo_slots ?? []).map(
                                                          (s, k) =>
                                                            k === slotIndex
                                                              ? {
                                                                  ...s,
                                                                  display_name: event.target.value,
                                                                }
                                                              : s,
                                                        ),
                                                      }
                                                    : entry,
                                                ),
                                              }
                                            : item,
                                        ),
                                      })
                                    }
                                    status={
                                      issueByPath.has(`${slotPath}.display_name`)
                                        ? "error"
                                        : undefined
                                    }
                                  />
                                </label>
                                {issueByPath.get(`${slotPath}.display_name`) && (
                                  <p role="alert">{issueByPath.get(`${slotPath}.display_name`)}</p>
                                )}
                              </div>
                              <div data-field-path={`${slotPath}.requirement`}>
                                <label>
                                  {t("projectInformation.photoSlotRequirement")}
                                  <Select
                                    value={slot.requirement}
                                    onChange={(value: string) =>
                                      markDirty({
                                        groups: draft.groups.map((item, i) =>
                                          i === groupIndex
                                            ? {
                                                ...item,
                                                fields: item.fields.map((entry, j) =>
                                                  j === fieldIndex
                                                    ? {
                                                        ...entry,
                                                        photo_slots: (entry.photo_slots ?? []).map(
                                                          (s, k) =>
                                                            k === slotIndex
                                                              ? { ...s, requirement: value }
                                                              : s,
                                                        ),
                                                      }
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
                                        label: t(
                                          "projectInformation.requirementRequiredBeforeReport",
                                        ),
                                      },
                                      {
                                        value: "optional",
                                        label: t("projectInformation.requirementOptional"),
                                      },
                                    ]}
                                  />
                                </label>
                                {issueByPath.get(`${slotPath}.requirement`) && (
                                  <p role="alert">{issueByPath.get(`${slotPath}.requirement`)}</p>
                                )}
                              </div>
                              <Button
                                disabled={slotIndex === 0}
                                onClick={() =>
                                  handleMoveSlot(groupIndex, fieldIndex, slotIndex, -1)
                                }
                              >
                                {t("projectInformation.moveUp")}
                              </Button>
                              <Button
                                disabled={slotIndex === (field.photo_slots ?? []).length - 1}
                                onClick={() => handleMoveSlot(groupIndex, fieldIndex, slotIndex, 1)}
                              >
                                {t("projectInformation.moveDown")}
                              </Button>
                              {isNewSlot ? (
                                <Button
                                  danger
                                  onClick={() =>
                                    handleRemoveUnsavedSlot(groupIndex, fieldIndex, slotIndex)
                                  }
                                >
                                  {t("projectInformation.cancel")}
                                </Button>
                              ) : slot.is_active ? (
                                <Button
                                  danger
                                  onClick={() =>
                                    handleToggleSlotActive(groupIndex, fieldIndex, slotIndex, false)
                                  }
                                >
                                  {t("projectInformation.deactivateSlot")}
                                </Button>
                              ) : (
                                <Button
                                  onClick={() =>
                                    handleToggleSlotActive(groupIndex, fieldIndex, slotIndex, true)
                                  }
                                >
                                  {t("projectInformation.reactivateSlot")}
                                </Button>
                              )}
                            </div>
                          );
                        })}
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
                      </div>
                    );
                  }
                  const fieldLocked = field.id !== "" && savedFieldIds.has(field.id);
                  const isNewField = !fieldLocked;
                  const isTextType = TEXT_TYPES.has(field.field_type);
                  return (
                    <div key={fieldPath}>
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
                        {isTextType && (
                          <Button
                            size="small"
                            onClick={() => void openTagPicker(groupIndex, fieldIndex)}
                          >
                            {t("projectInformation.tagPickerButton")}
                          </Button>
                        )}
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

      {missingPhotoGroups.length > 0 && (
        <section aria-label={t("projectInformation.ungroupedPhotoGroups")}>
          <h2>{t("projectInformation.ungroupedPhotoGroups")}</h2>
          <p>{t("projectInformation.ungroupedPhotoGroupsHint")}</p>
          {missingPhotoGroups.map((fixedId) => (
            <div key={fixedId}>
              <Tag color="warning">{t("projectInformation.photoGroup")}</Tag>
              <span>{`${PHOTO_GROUP_DISPLAY_NAMES[fixedId as FixedPhotoGroupId]} (${fixedId})`}</span>
              {draft.groups.length === 0 ? null : (
                <Select
                  placeholder={t("projectInformation.placeIntoGroup")}
                  value={undefined}
                  onChange={(value: string) =>
                    handlePlaceMissingPhotoGroup(fixedId as FixedPhotoGroupId, Number(value))
                  }
                  options={draft.groups.map((group, i) => ({
                    value: String(i),
                    label: `${group.display_name || t("projectInformation.groupName")} (${group.id || "-"})`,
                  }))}
                />
              )}
            </div>
          ))}
        </section>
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

      <Modal
        open={pickerTarget !== null}
        title={t("projectInformation.tagPickerTitle")}
        okText={t("projectInformation.tagPickerConfirm")}
        cancelText={t("projectInformation.cancel")}
        okButtonProps={{ disabled: pickerSelected === null, autoInsertSpace: false }}
        cancelButtonProps={{ autoInsertSpace: false }}
        onOk={confirmTagPicker}
        onCancel={() => setPickerTarget(null)}
      >
        {pickerLoading && <Spin tip={t("projectInformation.tagPickerLoading")} />}
        {!pickerLoading && pickerError !== null && (
          <Alert type="error" showIcon title={pickerError} />
        )}
        {!pickerLoading && pickerError === null && pickerCandidates.length === 0 && (
          <p>{t("projectInformation.tagPickerEmpty")}</p>
        )}
        {!pickerLoading && pickerCandidates.length > 0 && (
          <Radio.Group
            value={pickerSelected}
            onChange={(event) => setPickerSelected(event.target.value as string)}
          >
            {pickerCandidates.map((tag) => (
              <Radio key={tag} value={tag}>
                {tag}
              </Radio>
            ))}
          </Radio.Group>
        )}
      </Modal>
    </>
  );
}
