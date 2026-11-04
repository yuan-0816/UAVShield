import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Modal, Radio, Select, Spin, Tabs, Tag } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { ApiRequestError, type ApiIssue } from "../api/client";
import { translateApiError } from "../api/messages";
import {
  fetchTemplateSelection,
  scanDeclarationTemplate,
  type TemplateScanIssue,
  type TemplateScanRow,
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

type TagCandidate = { tag: string };
type TitleCandidate = { title: string; tags: string[] };
type ImportFieldPreview = {
  tag: string;
  displayName: string;
  fieldType: string;
  mode: "create" | "overwrite";
  groupIndex: number;
  fieldIndex: number;
  order: number;
};
type ImportGroupPreview = { prefix: string; fields: ImportFieldPreview[] };

const IMPORT_MISC_PREFIX = "__misc__";

function importPrefix(tag: string): string {
  const dot = tag.indexOf(".");
  if (dot <= 0 || dot === tag.length - 1) {
    return IMPORT_MISC_PREFIX;
  }
  return tag.slice(0, dot);
}

function importDisplayName(row: TemplateScanRow, tag: string): string {
  const titles = sortStrings((row.titles ?? []).filter((title) => title !== ""));
  return titles[0] ?? tag;
}

function rowDocumentOrder(row: TemplateScanRow): number {
  return row.first_seen_order ?? Number.MAX_SAFE_INTEGER;
}

function buildImportPreview(
  scan: { rows: TemplateScanRow[] },
  currentTagIndex: Map<string, { group: number; field: number }>,
  occupiedTags: Set<string>,
): ImportGroupPreview[] {
  const byTag = new Map<string, TemplateScanRow>();
  const tagOrder = new Map<string, number>();
  for (const row of scan.rows ?? []) {
    if (row.tag === null || row.tag === undefined || row.tag === "") {
      continue;
    }
    if (row.control_type !== "plain_text" && row.control_type !== "date") {
      continue;
    }
    const order = rowDocumentOrder(row);
    const prev = byTag.get(row.tag);
    if (prev === undefined) {
      byTag.set(row.tag, row);
      tagOrder.set(row.tag, order);
    } else {
      tagOrder.set(row.tag, Math.min(tagOrder.get(row.tag) ?? order, order));
      byTag.set(row.tag, {
        ...prev,
        titles: [...new Set([...(prev.titles ?? []), ...(row.titles ?? [])])],
        control_type: prev.control_type,
      });
    }
  }
  const grouped = new Map<string, ImportFieldPreview[]>();
  for (const [tag, row] of byTag) {
    const current = currentTagIndex.get(tag);
    const displayName = importDisplayName(row, tag);
    const order = tagOrder.get(tag) ?? Number.MAX_SAFE_INTEGER;
    if (current !== undefined) {
      const prefix = importPrefix(tag);
      const list = grouped.get(prefix) ?? [];
      list.push({
        tag,
        displayName,
        fieldType: "",
        mode: "overwrite",
        groupIndex: current.group,
        fieldIndex: current.field,
        order,
      });
      grouped.set(prefix, list);
      continue;
    }
    if (occupiedTags.has(tag)) {
      continue;
    }
    const prefix = importPrefix(tag);
    const list = grouped.get(prefix) ?? [];
    list.push({
      tag,
      displayName,
      fieldType: row.control_type === "date" ? "date" : "single_line_text",
      mode: "create",
      groupIndex: -1,
      fieldIndex: -1,
      order,
    });
    grouped.set(prefix, list);
  }
  return [...grouped.entries()]
    .map(([prefix, fields]) => ({
      prefix,
      fields: fields.sort((a, b) =>
        a.order === b.order ? (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0) : a.order - b.order,
      ),
      order: Math.min(...fields.map((field) => field.order)),
    }))
    .sort((a, b) => {
      if (a.prefix === IMPORT_MISC_PREFIX) {
        return 1;
      }
      if (b.prefix === IMPORT_MISC_PREFIX) {
        return -1;
      }
      if (a.order !== b.order) {
        return a.order - b.order;
      }
      return a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0;
    })
    .map(({ prefix, fields }) => ({ prefix, fields }));
}

function applyImportPreview(
  draft: ProjectInfoCatalogUpdate,
  preview: ImportGroupPreview[],
  miscLabel: string,
): ProjectInfoCatalogUpdate {
  const groups = draft.groups.map((group) => ({
    ...group,
    fields: group.fields.map((field) => ({ ...field })),
  }));
  for (const group of preview) {
    for (const field of group.fields) {
      if (field.mode === "overwrite") {
        const target = groups[field.groupIndex]?.fields[field.fieldIndex];
        if (target !== undefined) {
          target.display_name = field.displayName;
        }
      }
    }
  }
  for (const group of preview) {
    const creates = group.fields.filter((field) => field.mode === "create");
    if (creates.length === 0) {
      continue;
    }
    const targetName = group.prefix === IMPORT_MISC_PREFIX ? miscLabel : group.prefix;
    let targetIndex = groups.findIndex((item) => item.display_name === targetName);
    if (targetIndex === -1) {
      groups.push({ id: "", display_name: targetName, fields: [] });
      targetIndex = groups.length - 1;
    }
    for (const field of creates) {
      groups[targetIndex]?.fields.push({
        id: "",
        display_name: field.displayName,
        field_type: field.fieldType,
        requirement: "optional",
        declaration_tag: field.tag,
        declaration_tag_history: [],
        is_active: true,
        photo_slots: [],
      });
    }
  }
  return { groups };
}

const TAG_CANDIDATE_EXTRA_ISSUE_KINDS = new Set([
  "historical_tag",
  "deactivated_tag",
  "unsupported_field_type",
]);

function expectedControlType(fieldType: string): string {
  return fieldType === "date" ? "date" : "plain_text";
}

function sortStrings(values: string[]): string[] {
  return [...values].sort();
}

function buildTagCandidates(
  scan: { rows: TemplateScanRow[]; issues: TemplateScanIssue[] },
  fieldType: string,
  occupiedTags: Set<string>,
  currentTag: string | null,
): TagCandidate[] {
  const expected = expectedControlType(fieldType);
  const found = new Set<string>();
  for (const row of scan.rows ?? []) {
    if (row.tag !== null && row.tag !== "" && (row.control_type ?? "") === expected) {
      found.add(row.tag);
    }
  }
  for (const issue of scan.issues ?? []) {
    if (
      issue.tag !== null &&
      issue.tag !== "" &&
      TAG_CANDIDATE_EXTRA_ISSUE_KINDS.has(issue.kind) &&
      (issue.detail?.["control_type"] ?? "") === expected
    ) {
      found.add(issue.tag);
    }
  }
  return sortStrings([...found])
    .filter((tag) => tag === currentTag || !occupiedTags.has(tag))
    .map((tag) => ({ tag }));
}

function buildTitleCandidates(
  scan: {
    rows: TemplateScanRow[];
    issues: TemplateScanIssue[];
  },
  occupiedTags: Set<string>,
  currentTag: string | null,
): TitleCandidate[] {
  const tagsByTitle = new Map<string, Set<string>>();
  for (const row of scan.rows ?? []) {
    for (const title of row.titles ?? []) {
      if (title === "") {
        continue;
      }
      const tags = tagsByTitle.get(title) ?? new Set<string>();
      if (row.tag !== null && row.tag !== "") {
        tags.add(row.tag);
      }
      tagsByTitle.set(title, tags);
    }
  }
  for (const issue of scan.issues ?? []) {
    if (issue.kind !== "blank_tag") {
      continue;
    }
    for (const control of issue.controls ?? []) {
      if (control.title !== null && control.title !== undefined && control.title !== "") {
        if (!tagsByTitle.has(control.title)) {
          tagsByTitle.set(control.title, new Set<string>());
        }
      }
    }
  }
  const result: TitleCandidate[] = [];
  for (const title of sortStrings([...tagsByTitle.keys()])) {
    const tags = sortStrings([...(tagsByTitle.get(title) ?? [])]);
    if (tags.length === 0) {
      result.push({ title, tags });
      continue;
    }
    const available = tags.filter((tag) => tag === currentTag || !occupiedTags.has(tag));
    if (available.length === 0) {
      continue;
    }
    result.push({ title, tags: available });
  }
  return result;
}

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
const PHOTO_GROUP_I18N_KEYS: Record<FixedPhotoGroupId, string> = {
  "uav.photos": "projectInformation.photoGroups.uavPhotos",
  "gcs.photos": "projectInformation.photoGroups.gcsPhotos",
  "environment.photos": "projectInformation.photoGroups.environmentPhotos",
};
const INITIAL_PHOTO_SLOT_DEFS: Record<
  FixedPhotoGroupId,
  Array<{ id: string; key: string; requirement: string }>
> = {
  "uav.photos": [
    {
      id: "uav.front",
      key: "projectInformation.photoSlots.uavFront",
      requirement: "required_before_report",
    },
    {
      id: "uav.back",
      key: "projectInformation.photoSlots.uavBack",
      requirement: "required_before_report",
    },
    {
      id: "uav.left",
      key: "projectInformation.photoSlots.uavLeft",
      requirement: "required_before_report",
    },
    {
      id: "uav.right",
      key: "projectInformation.photoSlots.uavRight",
      requirement: "required_before_report",
    },
    {
      id: "uav.top",
      key: "projectInformation.photoSlots.uavTop",
      requirement: "required_before_report",
    },
    {
      id: "uav.bottom",
      key: "projectInformation.photoSlots.uavBottom",
      requirement: "required_before_report",
    },
  ],
  "gcs.photos": [
    {
      id: "gcs.front",
      key: "projectInformation.photoSlots.gcsFront",
      requirement: "required_before_report",
    },
    {
      id: "gcs.back",
      key: "projectInformation.photoSlots.gcsBack",
      requirement: "required_before_report",
    },
  ],
  "environment.photos": [
    {
      id: "environment.overview",
      key: "projectInformation.photoSlots.environmentOverview",
      requirement: "required_before_report",
    },
  ],
};

function photoGroupDisplayName(t: TFunction, fixedId: FixedPhotoGroupId): string {
  return t(PHOTO_GROUP_I18N_KEYS[fixedId]);
}

function initialPhotoSlots(
  t: TFunction,
  fixedId: FixedPhotoGroupId,
): Array<{ id: string; display_name: string; requirement: string }> {
  return INITIAL_PHOTO_SLOT_DEFS[fixedId].map((slot) => ({
    id: slot.id,
    display_name: t(slot.key),
    requirement: slot.requirement,
  }));
}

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
  const [pickerCandidates, setPickerCandidates] = useState<TagCandidate[]>([]);
  const [pickerSelected, setPickerSelected] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState("");
  const [titleTarget, setTitleTarget] = useState<{ group: number; field: number } | null>(null);
  const [titleLoading, setTitleLoading] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [titleCandidates, setTitleCandidates] = useState<TitleCandidate[]>([]);
  const [titleSelected, setTitleSelected] = useState<string | null>(null);
  const [titleSearch, setTitleSearch] = useState("");
  const [pendingTags, setPendingTags] = useState<string[] | null>(null);
  const [pendingTagSelected, setPendingTagSelected] = useState<string | null>(null);
  const pendingFieldFocus = useRef<string | null>(null);
  const [activeGroup, setActiveGroup] = useState<number | "ungrouped">(0);
  const [importOpen, setImportOpen] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importGroups, setImportGroups] = useState<ImportGroupPreview[]>([]);
  const [importConfirming, setImportConfirming] = useState(false);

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

  const currentTagIndex = useMemo(() => {
    const index = new Map<string, { group: number; field: number }>();
    draft.groups.forEach((group, groupIndex) => {
      group.fields.forEach((field, fieldIndex) => {
        if (field.declaration_tag !== null && field.declaration_tag !== undefined) {
          index.set(field.declaration_tag, { group: groupIndex, field: fieldIndex });
        }
      });
    });
    return index;
  }, [draft]);

  const filteredTagCandidates = useMemo(() => {
    const keyword = pickerSearch.trim().toLowerCase();
    if (keyword === "") {
      return pickerCandidates;
    }
    return pickerCandidates.filter((candidate) => candidate.tag.toLowerCase().includes(keyword));
  }, [pickerCandidates, pickerSearch]);

  const filteredTitleCandidates = useMemo(() => {
    const keyword = titleSearch.trim().toLowerCase();
    if (keyword === "") {
      return titleCandidates;
    }
    return titleCandidates.filter(
      (candidate) =>
        candidate.title.toLowerCase().includes(keyword) ||
        candidate.tags.some((tag) => tag.toLowerCase().includes(keyword)),
    );
  }, [titleCandidates, titleSearch]);

  const filteredPendingTags = useMemo(() => {
    if (pendingTags === null) {
      return null;
    }
    const keyword = titleSearch.trim().toLowerCase();
    if (keyword === "") {
      return pendingTags;
    }
    return pendingTags.filter((tag) => tag.toLowerCase().includes(keyword));
  }, [pendingTags, titleSearch]);

  async function openTagPicker(groupIndex: number, fieldIndex: number): Promise<void> {
    setPickerTarget({ group: groupIndex, field: fieldIndex });
    setPickerLoading(true);
    setPickerError(null);
    setPickerCandidates([]);
    setPickerSelected(null);
    setPickerSearch("");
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
      setPickerCandidates(
        buildTagCandidates(scan, field.field_type, occupiedTags, field.declaration_tag ?? null),
      );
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
    setPickerSearch("");
  }

  function closeTitlePicker(): void {
    setTitleTarget(null);
    setTitleSelected(null);
    setTitleSearch("");
    setPendingTags(null);
    setPendingTagSelected(null);
  }

  function applyTitleChoice(title: string, tag: string | null): void {
    if (titleTarget === null) {
      return;
    }
    const { group: groupIndex, field: fieldIndex } = titleTarget;
    markDirty({
      groups: draft.groups.map((item, i) =>
        i === groupIndex
          ? {
              ...item,
              fields: item.fields.map((entry, j) =>
                j === fieldIndex
                  ? {
                      ...entry,
                      display_name: title,
                      ...(tag === null ? {} : { declaration_tag: tag }),
                    }
                  : entry,
              ),
            }
          : item,
      ),
    });
  }

  async function openTitlePicker(groupIndex: number, fieldIndex: number): Promise<void> {
    setTitleTarget({ group: groupIndex, field: fieldIndex });
    setTitleLoading(true);
    setTitleError(null);
    setTitleCandidates([]);
    setTitleSelected(null);
    setTitleSearch("");
    setPendingTags(null);
    setPendingTagSelected(null);
    try {
      const selection = await fetchTemplateSelection();
      if (selection.path === null || selection.path === undefined || selection.path === "") {
        setTitleError(t("projectInformation.tagPickerNoSelection"));
        return;
      }
      const scan = await scanDeclarationTemplate();
      const field = draft.groups[groupIndex]?.fields[fieldIndex];
      if (field === undefined) {
        return;
      }
      setTitleCandidates(buildTitleCandidates(scan, occupiedTags, field.declaration_tag ?? null));
    } catch {
      setTitleError(t("projectInformation.titlePickerLoadFailed"));
    } finally {
      setTitleLoading(false);
    }
  }

  function confirmTitlePicker(): void {
    if (titleTarget === null || titleSelected === null) {
      return;
    }
    const chosen = titleCandidates.find((candidate) => candidate.title === titleSelected);
    if (chosen === undefined) {
      return;
    }
    if (chosen.tags.length > 1) {
      setPendingTags(chosen.tags);
      setPendingTagSelected(null);
      setTitleSearch("");
      return;
    }
    applyTitleChoice(titleSelected, chosen.tags[0] ?? null);
    closeTitlePicker();
  }

  function confirmPendingTagPicker(): void {
    if (titleSelected === null || pendingTagSelected === null) {
      return;
    }
    applyTitleChoice(titleSelected, pendingTagSelected);
    closeTitlePicker();
  }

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
  const effectiveActive: number | "ungrouped" | null =
    draft.groups.length === 0
      ? missingPhotoGroups.length > 0
        ? "ungrouped"
        : null
      : activeGroup === "ungrouped"
        ? missingPhotoGroups.length > 0
          ? "ungrouped"
          : 0
        : Math.min(activeGroup, draft.groups.length - 1);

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

  useEffect(() => {
    const path = pendingFieldFocus.current;
    if (path === null) {
      return;
    }
    const input = document.querySelector<HTMLInputElement>(`[data-field-path="${path}"] input`);
    if (input === null) {
      return;
    }
    input.scrollIntoView?.({ block: "center" });
    input.focus();
    pendingFieldFocus.current = null;
  }, [draft]);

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

  async function saveDraft(next: ProjectInfoCatalogUpdate): Promise<void> {
    if (saveState === "saving") {
      return;
    }
    setSaveState("saving");
    setIssues([]);
    setFailureMessage(null);
    try {
      const saved = await saveProjectInfoCatalog(next);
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

  async function handleSave(): Promise<void> {
    await saveDraft(draft);
  }

  async function openImportPreview(): Promise<void> {
    setImportOpen(true);
    setImportLoading(true);
    setImportError(null);
    setImportGroups([]);
    try {
      const selection = await fetchTemplateSelection();
      if (selection.path === null || selection.path === undefined || selection.path === "") {
        setImportError(t("projectInformation.importNoSelection"));
        return;
      }
      const scan = await scanDeclarationTemplate();
      setImportGroups(buildImportPreview(scan, currentTagIndex, occupiedTags));
    } catch {
      setImportError(t("projectInformation.importLoadFailed"));
    } finally {
      setImportLoading(false);
    }
  }

  async function confirmImportPreview(): Promise<void> {
    if (importConfirming) {
      return;
    }
    setImportConfirming(true);
    try {
      const next = applyImportPreview(
        draft,
        importGroups,
        t("projectInformation.importOtherGroup"),
      );
      setImportOpen(false);
      await saveDraft(next);
    } finally {
      setImportConfirming(false);
    }
  }

  function handleAddGroup(): void {
    setActiveGroup(draft.groups.length);
    markDirty({
      groups: [...draft.groups, { id: "", display_name: "", fields: [] }],
    });
  }

  function selectGroup(index: number | "ungrouped"): void {
    setActiveGroup(index);
  }

  function handleMoveGroup(index: number, offset: -1 | 1): void {
    const next = swapped(draft.groups, index, offset);
    if (next !== null) {
      if (activeGroup === index) {
        setActiveGroup(index + offset);
      }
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
    setActiveGroup(groupIndex);
    const slots = initialPhotoSlots(t, fixedId).map((slot) => ({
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
                  display_name: photoGroupDisplayName(t, fixedId),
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

  function handleMoveFieldToGroup(
    fromGroupIndex: number,
    fieldIndex: number,
    toGroupIndex: number,
  ): void {
    if (fromGroupIndex === toGroupIndex) {
      return;
    }
    const source = draft.groups[fromGroupIndex];
    const target = draft.groups[toGroupIndex];
    const moving = source?.fields[fieldIndex];
    if (!source || !target || !moving) {
      return;
    }
    const targetFieldIndex = target.fields.length;
    setActiveGroup(toGroupIndex);
    pendingFieldFocus.current = `groups.${toGroupIndex}.fields.${targetFieldIndex}.display_name`;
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
    <div className="project-info-wide">
      <div className="catalog-toolbar">
        <Tag color={saveColors[displayState]}>{t(`projectInformation.save.${displayState}`)}</Tag>
        <Button onClick={() => void openImportPreview()}>
          {t("projectInformation.importFieldsButton")}
        </Button>
        <Button type="primary" onClick={() => void handleSave()} loading={saveState === "saving"}>
          {t("projectInformation.saveSettings")}
        </Button>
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

      <div className="catalog-layout">
        <aside className="catalog-sidebar">
          <nav aria-label={t("projectInformation.groupNav")} className="catalog-sidebar-nav">
            <ul>
              {draft.groups.map((group, groupIndex) => (
                <li key={`nav-groups.${groupIndex}`}>
                  <button
                    type="button"
                    className={
                      effectiveActive === groupIndex
                        ? "catalog-sidebar-item active"
                        : "catalog-sidebar-item"
                    }
                    aria-current={effectiveActive === groupIndex ? "true" : undefined}
                    onClick={() => selectGroup(groupIndex)}
                  >
                    <span>{group.display_name || t("projectInformation.groupName")}</span>
                    <span className="catalog-sidebar-count">
                      {t("projectInformation.groupFieldCount", {
                        count: group.fields.length,
                      })}
                    </span>
                  </button>
                  <Button
                    size="small"
                    onClick={() => {
                      selectGroup(groupIndex);
                      handleAddField(groupIndex);
                    }}
                  >
                    {t("projectInformation.addField")}
                  </Button>
                </li>
              ))}
              {missingPhotoGroups.length > 0 && (
                <li key="nav-groups.ungrouped">
                  <button
                    type="button"
                    className={
                      effectiveActive === "ungrouped"
                        ? "catalog-sidebar-item active"
                        : "catalog-sidebar-item"
                    }
                    aria-current={effectiveActive === "ungrouped" ? "true" : undefined}
                    onClick={() => selectGroup("ungrouped")}
                  >
                    <span>{t("projectInformation.ungroupedPhotoGroups")}</span>
                    <span className="catalog-sidebar-count">
                      {t("projectInformation.groupFieldCount", {
                        count: missingPhotoGroups.length,
                      })}
                    </span>
                  </button>
                </li>
              )}
            </ul>
            <Button onClick={handleAddGroup}>{t("projectInformation.addGroup")}</Button>
          </nav>
        </aside>

        <div className="catalog-main">
          {effectiveActive === null ? (
            <p>{t("projectInformation.emptyGroups")}</p>
          ) : (
            draft.groups.map((group, groupIndex) => {
              if (groupIndex !== effectiveActive) {
                return null;
              }
              const groupPath = `groups.${groupIndex}`;
              return (
                <section
                  key={groupPath}
                  id={`project-info-group-${groupIndex}`}
                  className="catalog-group-section"
                  aria-label={`${t("projectInformation.groupName")} ${groupIndex + 1}`}
                >
                  <h2>{`${group.display_name || t("projectInformation.groupName")}`}</h2>
                  <div data-field-path={`${groupPath}.display_name`}>
                    <label>
                      {t("projectInformation.groupName")}
                      <Input
                        value={group.display_name}
                        onChange={(event) =>
                          markDirty({
                            groups: draft.groups.map((item, i) =>
                              i === groupIndex
                                ? { ...item, display_name: event.target.value }
                                : item,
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
                    <Button
                      disabled={groupIndex === 0}
                      onClick={() => handleMoveGroup(groupIndex, -1)}
                    >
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
                                    issueByPath.has(`${fieldPath}.display_name`)
                                      ? "error"
                                      : undefined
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
                                {t("projectInformation.fieldGroup")}
                                <Select
                                  value={null}
                                  placeholder={t("projectInformation.moveToGroup")}
                                  onChange={(value: string) =>
                                    handleMoveFieldToGroup(groupIndex, fieldIndex, Number(value))
                                  }
                                  options={draft.groups.flatMap((target, i) =>
                                    i === groupIndex
                                      ? []
                                      : [
                                          {
                                            value: String(i),
                                            label:
                                              target.display_name ||
                                              t("projectInformation.groupName"),
                                          },
                                        ],
                                  )}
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
                                                            photo_slots: (
                                                              entry.photo_slots ?? []
                                                            ).map((s, k) =>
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
                                        status={
                                          issueByPath.has(`${slotPath}.id`) ? "error" : undefined
                                        }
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
                                                            photo_slots: (
                                                              entry.photo_slots ?? []
                                                            ).map((s, k) =>
                                                              k === slotIndex
                                                                ? {
                                                                    ...s,
                                                                    display_name:
                                                                      event.target.value,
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
                                      <p role="alert">
                                        {issueByPath.get(`${slotPath}.display_name`)}
                                      </p>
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
                                                            photo_slots: (
                                                              entry.photo_slots ?? []
                                                            ).map((s, k) =>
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
                                            label: t(
                                              "projectInformation.requirementRequiredOnCreate",
                                            ),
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
                                      <p role="alert">
                                        {issueByPath.get(`${slotPath}.requirement`)}
                                      </p>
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
                                    onClick={() =>
                                      handleMoveSlot(groupIndex, fieldIndex, slotIndex, 1)
                                    }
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
                                        handleToggleSlotActive(
                                          groupIndex,
                                          fieldIndex,
                                          slotIndex,
                                          false,
                                        )
                                      }
                                    >
                                      {t("projectInformation.deactivateSlot")}
                                    </Button>
                                  ) : (
                                    <Button
                                      onClick={() =>
                                        handleToggleSlotActive(
                                          groupIndex,
                                          fieldIndex,
                                          slotIndex,
                                          true,
                                        )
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
                            {isTextType && (
                              <Button
                                size="small"
                                onClick={() => void openTitlePicker(groupIndex, fieldIndex)}
                              >
                                {t("projectInformation.titlePickerButton")}
                              </Button>
                            )}
                            {issueByPath.get(`${fieldPath}.display_name`) && (
                              <p role="alert">{issueByPath.get(`${fieldPath}.display_name`)}</p>
                            )}
                          </div>
                          <div>
                            <label>
                              {t("projectInformation.fieldGroup")}
                              <Select
                                value={null}
                                placeholder={t("projectInformation.moveToGroup")}
                                onChange={(value: string) =>
                                  handleMoveFieldToGroup(groupIndex, fieldIndex, Number(value))
                                }
                                options={draft.groups.flatMap((target, i) =>
                                  i === groupIndex
                                    ? []
                                    : [
                                        {
                                          value: String(i),
                                          label:
                                            target.display_name ||
                                            t("projectInformation.groupName"),
                                        },
                                      ],
                                )}
                              />
                            </label>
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
                                  issueByPath.has(`${fieldPath}.declaration_tag`)
                                    ? "error"
                                    : undefined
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

          {effectiveActive === "ungrouped" && missingPhotoGroups.length > 0 && (
            <section aria-label={t("projectInformation.ungroupedPhotoGroups")}>
              <h2>{t("projectInformation.ungroupedPhotoGroups")}</h2>
              <p>{t("projectInformation.ungroupedPhotoGroupsHint")}</p>
              {missingPhotoGroups.map((fixedId) => (
                <div key={fixedId}>
                  <Tag color="warning">{t("projectInformation.photoGroup")}</Tag>
                  <span>{photoGroupDisplayName(t, fixedId as FixedPhotoGroupId)}</span>
                  {draft.groups.length === 0 ? null : (
                    <Select
                      placeholder={t("projectInformation.placeIntoGroup")}
                      value={undefined}
                      onChange={(value: string) =>
                        handlePlaceMissingPhotoGroup(fixedId as FixedPhotoGroupId, Number(value))
                      }
                      options={draft.groups.map((group, i) => ({
                        value: String(i),
                        label: `${group.display_name || t("projectInformation.groupName")}`,
                      }))}
                    />
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      </div>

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

      {pickerTarget !== null && (
        <Modal
          open
          title={t("projectInformation.tagPickerTitle")}
          styles={{ body: { maxHeight: "60vh", overflowY: "auto" } }}
          okText={t("projectInformation.tagPickerConfirm")}
          cancelText={t("projectInformation.cancel")}
          okButtonProps={{ disabled: pickerSelected === null, autoInsertSpace: false }}
          cancelButtonProps={{ autoInsertSpace: false }}
          onOk={confirmTagPicker}
          onCancel={() => {
            setPickerTarget(null);
            setPickerSearch("");
          }}
        >
          {pickerLoading && <Spin tip={t("projectInformation.tagPickerLoading")} />}
          {!pickerLoading && pickerError !== null && (
            <Alert type="error" showIcon title={pickerError} />
          )}
          {!pickerLoading && pickerError === null && pickerCandidates.length === 0 && (
            <p>{t("projectInformation.tagPickerEmpty")}</p>
          )}
          {!pickerLoading && pickerError === null && pickerCandidates.length > 0 && (
            <>
              <Input
                className="picker-search"
                placeholder={t("projectInformation.tagPickerSearchPlaceholder")}
                value={pickerSearch}
                onChange={(event) => setPickerSearch(event.target.value)}
                allowClear
              />
              {filteredTagCandidates.length === 0 ? (
                <p>{t("projectInformation.tagPickerEmpty")}</p>
              ) : (
                <Radio.Group
                  className="picker-options"
                  value={pickerSelected}
                  onChange={(event) => setPickerSelected(event.target.value as string)}
                >
                  {filteredTagCandidates.map((candidate) => (
                    <Radio key={candidate.tag} value={candidate.tag} className="picker-option">
                      <span className="picker-option-title">{candidate.tag}</span>
                    </Radio>
                  ))}
                </Radio.Group>
              )}
            </>
          )}
        </Modal>
      )}

      {titleTarget !== null && (
        <Modal
          open
          title={t("projectInformation.titlePickerTitle")}
          styles={{ body: { maxHeight: "60vh", overflowY: "auto" } }}
          okText={t("projectInformation.titlePickerConfirm")}
          cancelText={
            pendingTags === null
              ? t("projectInformation.cancel")
              : t("projectInformation.titlePickerBack")
          }
          okButtonProps={{
            disabled: pendingTags === null ? titleSelected === null : pendingTagSelected === null,
            autoInsertSpace: false,
          }}
          cancelButtonProps={{ autoInsertSpace: false }}
          onOk={pendingTags === null ? confirmTitlePicker : confirmPendingTagPicker}
          onCancel={() => {
            if (pendingTags === null) {
              closeTitlePicker();
            } else {
              setPendingTags(null);
              setPendingTagSelected(null);
            }
          }}
        >
          {titleLoading && <Spin tip={t("projectInformation.titlePickerLoading")} />}
          {!titleLoading && titleError !== null && (
            <Alert type="error" showIcon title={titleError} />
          )}
          {!titleLoading && titleError === null && pendingTags === null && (
            <>
              {titleCandidates.length === 0 ? (
                <p>{t("projectInformation.titlePickerEmpty")}</p>
              ) : (
                <>
                  <Input
                    className="picker-search"
                    placeholder={t("projectInformation.titlePickerSearchPlaceholder")}
                    value={titleSearch}
                    onChange={(event) => setTitleSearch(event.target.value)}
                    allowClear
                  />
                  {filteredTitleCandidates.length === 0 ? (
                    <p>{t("projectInformation.titlePickerEmpty")}</p>
                  ) : (
                    <Radio.Group
                      className="picker-options"
                      value={titleSelected}
                      onChange={(event) => setTitleSelected(event.target.value as string)}
                    >
                      {filteredTitleCandidates.map((candidate) => (
                        <Radio
                          key={candidate.title}
                          value={candidate.title}
                          className="picker-option"
                        >
                          <span className="picker-option-title">{candidate.title}</span>
                          <span className="picker-option-tags">
                            {candidate.tags.length === 0 ? (
                              <Tag>{t("projectInformation.titlePickerUntagged")}</Tag>
                            ) : (
                              candidate.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)
                            )}
                          </span>
                        </Radio>
                      ))}
                    </Radio.Group>
                  )}
                </>
              )}
            </>
          )}
          {!titleLoading && titleError === null && pendingTags !== null && (
            <>
              <p>{t("projectInformation.titlePickerChooseTag", { title: titleSelected ?? "" })}</p>
              <Input
                className="picker-search"
                placeholder={t("projectInformation.tagPickerSearchPlaceholder")}
                value={titleSearch}
                onChange={(event) => setTitleSearch(event.target.value)}
                allowClear
              />
              <Radio.Group
                className="picker-options"
                value={pendingTagSelected}
                onChange={(event) => setPendingTagSelected(event.target.value as string)}
              >
                {(filteredPendingTags ?? []).map((tag) => (
                  <Radio key={tag} value={tag} className="picker-option">
                    {t("projectInformation.titlePickerTagOption", {
                      title: titleSelected ?? "",
                      tag,
                    })}
                  </Radio>
                ))}
              </Radio.Group>
            </>
          )}
        </Modal>
      )}

      {importOpen && (
        <Modal
          open
          title={t("projectInformation.importTitle")}
          styles={{ body: { maxHeight: "60vh", overflowY: "auto" } }}
          okText={t("projectInformation.importConfirm")}
          cancelText={t("projectInformation.cancel")}
          okButtonProps={{
            disabled: importLoading || importError !== null || importGroups.length === 0,
            loading: importConfirming,
            autoInsertSpace: false,
          }}
          cancelButtonProps={{ autoInsertSpace: false }}
          onOk={() => void confirmImportPreview()}
          onCancel={() => setImportOpen(false)}
        >
          {importLoading && <Spin tip={t("projectInformation.importLoading")} />}
          {!importLoading && importError !== null && (
            <Alert type="error" showIcon title={importError} />
          )}
          {!importLoading && importError === null && importGroups.length === 0 && (
            <p>{t("projectInformation.importEmpty")}</p>
          )}
          {!importLoading &&
            importError === null &&
            importGroups.map((group) => {
              const creates = group.fields.filter((field) => field.mode === "create").length;
              const overwrites = group.fields.length - creates;
              return (
                <section key={group.prefix}>
                  <h3>
                    {group.prefix === IMPORT_MISC_PREFIX
                      ? t("projectInformation.importOtherGroup")
                      : group.prefix}
                  </h3>
                  <p>
                    {t("projectInformation.importGroupSummary", {
                      create: creates,
                      overwrite: overwrites,
                    })}
                  </p>
                  <ul>
                    {group.fields.map((field) => (
                      <li key={field.tag}>
                        <Tag color={field.mode === "create" ? "success" : "warning"}>
                          {t(
                            field.mode === "create"
                              ? "projectInformation.importNew"
                              : "projectInformation.importOverwrite",
                          )}
                        </Tag>
                        <span>{field.displayName}</span> <Tag>{field.tag}</Tag>
                        {field.mode === "create" && (
                          <span>
                            {t(
                              field.fieldType === "date"
                                ? "projectInformation.date"
                                : "projectInformation.singleLineText",
                            )}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
        </Modal>
      )}
    </div>
  );
}
