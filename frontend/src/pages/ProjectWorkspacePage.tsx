import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Checkbox, Input, Spin, Tabs, Tag } from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useOutletContext, useSearchParams } from "react-router-dom";

import { ApiRequestError, type ApiIssue } from "../api/client";
import type { ImageEditState, InspectionPeriod } from "../api/inspectionWork";
import { translateApiError } from "../api/messages";
import { fetchProjectInfoCatalog } from "../api/projectInformation";
import {
  closeProject,
  discardStagedPhotos,
  openProject,
  photoContentUrl,
  savePhotoEdit,
  saveProject,
  stagePhoto,
} from "../api/projects";
import type { PhotoChange, ProjectCreateResponse, ProjectOpenResponse } from "../api/projects";
import { discardStagedDeclaration } from "../api/declarations";
import { fetchStandard } from "../api/standards";
import { ProjectModeHeader, type ProjectHeaderSlots } from "../components/ProjectModeHeader";
import type { ProjectSection } from "../components/projectSections";
import { UploadRealtime } from "../components/UploadRealtime";
import { WorkspaceShell } from "../components/WorkspaceShell";
import { useUnsavedChanges } from "../useUnsavedChanges";
import { formatTaipeiDateTime } from "../format";
import { defaultPeriodIssue } from "../period";
import { ProjectInspectionPeriod } from "./ProjectInspectionPeriod";
import { ProjectInspectionWorkTab } from "./ProjectInspectionWorkTab";
import { InspectionImageEditor, type ImageEditorSaveState } from "./InspectionImageEditor";
import type { EditState } from "./imageEditState";
import { MaterialUploadsProvider } from "./MaterialUploadsProvider";
import { ProjectUploadCenter } from "./ProjectUploadCenter";
import { useWorkspacePanels, WorkspacePanelsContext } from "./workspacePanels";
import { ProjectToolsTab } from "./ProjectToolsTab";
import { ProjectWorkspaceOverview } from "./ProjectWorkspaceOverview";
import {
  ProjectWorkspaceDeclaration,
  type CurrentDeclaration,
  type DeclarationPending,
} from "./ProjectWorkspaceDeclaration";
import {
  ProjectWorkspacePhotos,
  type PhotoGroupView,
  type PhotoPending,
} from "./ProjectWorkspacePhotos";

type FieldError = { path: string; message: string };

type PhotoEditMap = Record<string, Record<string, ImageEditState | null>>;

function copyPhotoEdits(
  source: Record<string, Record<string, ImageEditState>> | undefined,
): PhotoEditMap {
  const copy: PhotoEditMap = {};
  for (const [groupId, slots] of Object.entries(source ?? {})) {
    copy[groupId] = { ...slots };
  }
  return copy;
}

function withPhotoEdit(
  map: PhotoEditMap,
  groupId: string,
  slotId: string,
  edit: ImageEditState | null,
): PhotoEditMap {
  return {
    ...map,
    [groupId]: { ...(map[groupId] ?? {}), [slotId]: edit },
  };
}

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

function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split("-").map((part) => Number(part));
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (year === undefined || month === undefined || day === undefined) return false;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const checked = new Date(Date.UTC(year, month - 1, day));
  return (
    checked.getUTCFullYear() === year &&
    checked.getUTCMonth() === month - 1 &&
    checked.getUTCDate() === day
  );
}

function isStoredCompatible(fieldType: string, stored: unknown): boolean {
  if (stored === null || stored === undefined) return true;
  if (fieldType === "single_line_text" || fieldType === "multi_line_text") {
    return typeof stored === "string";
  }
  if (fieldType === "date") {
    return typeof stored === "string" && isValidDateString(stored);
  }
  if (fieldType === "datetime_hour") {
    if (typeof stored !== "string") return false;
    const candidate =
      stored.includes(" ") && !stored.includes("T") ? stored.replace(" ", "T") : stored;
    return !Number.isNaN(Date.parse(candidate));
  }
  if (fieldType === "name_list") {
    return Array.isArray(stored) && stored.every((item) => typeof item === "string");
  }
  return true;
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
      <WorkspaceShell title={t("projectWorkspace.title")} showHeader={false}>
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
  const queryClient = useQueryClient();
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
          photos: {},
          photo_versions: {},
          photo_edits: {},
          declaration: { current_path: null, confirmed_at: null },
          tools: [],
        }
      : undefined,
  });

  // Every successful open mints a new upload token (ADR-0035), so the QR
  // query must refetch after each open or the displayed link would be stale.
  const openDataUpdatedAt = openQuery.dataUpdatedAt;
  useEffect(() => {
    if (openDataUpdatedAt === 0) {
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["upload-session"] });
  }, [openDataUpdatedAt, queryClient]);

  // Leaving the workspace closes the project, which revokes the external
  // upload session so an old QR link stops working immediately.
  const openedPath = openQuery.data?.path ?? null;
  useEffect(() => {
    if (openedPath === null) {
      return;
    }
    return () => {
      try {
        void closeProject(openedPath).catch(() => undefined);
      } catch {
        // A closed or unreachable session must never block leaving the project.
      }
    };
  }, [openedPath]);

  if (openQuery.isPending) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")} showHeader={false}>
        <Spin tip={t("projectWorkspace.loading")} />
      </WorkspaceShell>
    );
  }

  if (openQuery.isError) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")} showHeader={false}>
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
      <WorkspaceShell title={t("projectWorkspace.title")} showHeader={false}>
        <Spin tip={t("projectWorkspace.loading")} />
      </WorkspaceShell>
    );
  }

  if (catalogQuery.isError || standardQuery.isError) {
    return (
      <WorkspaceShell title={t("projectWorkspace.title")} showHeader={false}>
        <p>{t("projectWorkspace.loadFailed")}</p>
        <p>{translateApiError(t, catalogQuery.error ?? standardQuery.error)}</p>
      </WorkspaceShell>
    );
  }

  return (
    <MaterialUploadsProvider projectPath={project.path} key={project.path}>
      <ProjectForm project={project} catalog={catalogQuery.data} standard={standardQuery.data} />
    </MaterialUploadsProvider>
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
  // App 透過 Outlet context 提供單列頁首的插槽；沒有 App 時改為就地渲染。
  const headerSlots = useOutletContext<ProjectHeaderSlots | null>();
  // 面板狀態放在專案層：切換頁籤回來保留手動收合結果，換專案時隨本元件重建。
  const panels = useWorkspacePanels();

  const fieldById = useMemo(() => {
    const map = new Map<
      string,
      {
        field_type: string;
        display_name: string;
        requirement: string;
        is_active: boolean;
        group_id: string;
      }
    >();
    for (const group of catalog.groups ?? []) {
      for (const field of group.fields ?? []) {
        if (field.field_type === "photo_group") continue;
        map.set(field.id, {
          field_type: field.field_type,
          display_name: field.display_name,
          requirement: (field as { requirement?: string }).requirement ?? "optional",
          is_active: field.is_active,
          group_id: group.id,
        });
      }
    }
    return map;
  }, [catalog]);

  const fieldTypeById = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, meta] of fieldById) {
      map.set(id, meta.field_type);
    }
    return map;
  }, [fieldById]);

  const storedValues = useMemo(() => {
    return { ...((project.values ?? {}) as Record<string, unknown>) };
  }, [project]);

  const initialValues = useMemo(() => {
    const record: Record<string, string> = {};
    for (const [fieldId, value] of Object.entries(storedValues)) {
      const fieldType = fieldTypeById.get(fieldId) ?? "single_line_text";
      record[fieldId] = toEditableString(fieldType, value);
    }
    return record;
  }, [storedValues, fieldTypeById]);

  const [savedName, setSavedName] = useState(project.name);
  const [savedValues, setSavedValues] = useState<Record<string, string>>(initialValues);
  const [savedChapters, setSavedChapters] = useState<string[]>([...project.chapter_ids]);
  const [savedRaw, setSavedRaw] = useState<Record<string, unknown>>(() => ({ ...storedValues }));
  const [savedPhotos, setSavedPhotos] = useState<Record<string, Record<string, string>>>(() => ({
    ...((project.photos ?? {}) as Record<string, Record<string, string>>),
  }));
  const [savedPhotoVersions, setSavedPhotoVersions] = useState<
    Record<string, Record<string, string>>
  >(() => ({
    ...((project.photo_versions ?? {}) as Record<string, Record<string, string>>),
  }));
  // Photo edit state is saved one slot at a time by its own endpoint, so it is
  // kept beside the saved values instead of inside the project save payload.
  const [savedPhotoEdits, setSavedPhotoEdits] = useState<PhotoEditMap>(() =>
    copyPhotoEdits(project.photo_edits),
  );
  const [photoEdits, setPhotoEdits] = useState<PhotoEditMap>(() =>
    copyPhotoEdits(project.photo_edits),
  );
  const [photoEditErrors, setPhotoEditErrors] = useState<Record<string, string>>({});
  const [photoEditor, setPhotoEditor] = useState<{
    slotId: string;
    groupId: string;
    displayName: string;
    initialEdit: ImageEditState | null;
  } | null>(null);
  const [photoSaveState, setPhotoSaveState] = useState<ImageEditorSaveState>("saved");
  const photoSaveTimer = useRef<number | null>(null);
  // One monotonic token per scheduled edit. A response may only land when its
  // token is still the newest for that slot, so an older failed save can never
  // overwrite or retry over a newer state.
  const photoSaveRevision = useRef(0);
  const latestPhotoRevision = useRef<Record<string, number>>({});
  const pendingPhotoSave = useRef<{
    slotId: string;
    groupId: string;
    edit: EditState;
    revision: number;
  } | null>(null);
  const photoSaveInFlight = useRef<Promise<boolean> | null>(null);
  const [savedDeclaration, setSavedDeclaration] = useState<CurrentDeclaration>(() => ({
    current_path: (project.declaration?.current_path ?? null) as string | null,
    confirmed_at: (project.declaration?.confirmed_at ?? null) as string | null,
  }));
  const [pendingDeclaration, setPendingDeclaration] = useState<DeclarationPending | null>(null);
  const [removalPending, setRemovalPending] = useState(false);
  const [pendingPhotos, setPendingPhotos] = useState<Record<string, PhotoPending>>({});
  const [stagingSlot, setStagingSlot] = useState<string | null>(null);
  const [savedPeriod, setSavedPeriod] = useState<InspectionPeriod | null>(
    project.inspection_period ?? null,
  );

  const [name, setName] = useState(project.name);
  const [values, setValues] = useState<Record<string, string>>(initialValues);
  const [chapterIds, setChapterIds] = useState<string[]>([...project.chapter_ids]);
  const [periodStart, setPeriodStart] = useState<string | null>(
    project.inspection_period?.start ?? null,
  );
  const [periodEnd, setPeriodEnd] = useState<string | null>(project.inspection_period?.end ?? null);
  const [issues, setIssues] = useState<FieldError[]>([]);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [section, setSection] = useState<ProjectSection>("overview");
  const [infoTab, setInfoTab] = useState("info");
  const [currentTestItemId, setCurrentTestItemId] = useState<string | null>(null);
  const [currentTarget, setCurrentTarget] = useState<string | null>(null);

  const displayGroups = useMemo(() => {
    const groups: Array<{
      id: string;
      display_name: string;
      fields: Array<{
        id: string;
        display_name: string;
        field_type: string;
        requirement: string;
        is_active: boolean;
      }>;
      photoGroups: PhotoGroupView[];
    }> = [];
    for (const group of catalog.groups ?? []) {
      const fields: Array<{
        id: string;
        display_name: string;
        field_type: string;
        requirement: string;
        is_active: boolean;
      }> = [];
      const photoGroups: PhotoGroupView[] = [];
      for (const field of group.fields ?? []) {
        if (field.field_type === "photo_group") {
          const slots: PhotoGroupView["slots"] = [];
          for (const slot of field.photo_slots ?? []) {
            const savedFile = savedPhotos[field.id]?.[slot.id] ?? null;
            if (!slot.is_active && savedFile === null) continue;
            slots.push({
              slotId: slot.id,
              groupId: field.id,
              displayName: slot.display_name,
              requirement: slot.requirement ?? "optional",
              isActive: slot.is_active,
              savedFile,
              contentVersion: savedPhotoVersions[field.id]?.[slot.id] ?? null,
              edit: photoEdits[field.id]?.[slot.id] ?? null,
              editIssue: photoEditErrors[slot.id],
              pending: pendingPhotos[slot.id],
              staging: stagingSlot === slot.id,
            });
          }
          if (slots.length > 0) {
            photoGroups.push({
              fieldId: field.id,
              displayName: field.display_name,
              slots,
            });
          }
          continue;
        }
        const requirement = (field as { requirement?: string }).requirement ?? "optional";
        if (field.is_active) {
          fields.push({
            id: field.id,
            display_name: field.display_name,
            field_type: field.field_type,
            requirement,
            is_active: true,
          });
        } else {
          const savedRawValue = savedRaw[field.id];
          if (savedRawValue !== undefined) {
            fields.push({
              id: field.id,
              display_name: field.display_name,
              field_type: field.field_type,
              requirement,
              is_active: false,
            });
          }
        }
      }
      if (fields.length > 0 || photoGroups.length > 0) {
        groups.push({
          id: group.id,
          display_name: group.display_name,
          fields,
          photoGroups,
        });
      }
    }
    return groups;
  }, [
    catalog,
    savedRaw,
    savedPhotos,
    savedPhotoVersions,
    pendingPhotos,
    stagingSlot,
    photoEdits,
    photoEditErrors,
  ]);

  const savedChapterSet = useMemo(() => new Set(savedChapters), [savedChapters]);
  const currentChapterSet = useMemo(() => new Set(chapterIds), [chapterIds]);
  const scopeDirty =
    savedChapterSet.size !== currentChapterSet.size ||
    [...currentChapterSet].some((id) => !savedChapterSet.has(id));
  const photosDirty = Object.keys(pendingPhotos).length > 0 || stagingSlot !== null;
  const declarationDirty = pendingDeclaration !== null || removalPending;
  const valuesDirty =
    savedName !== name || JSON.stringify(savedValues) !== JSON.stringify(values) || scopeDirty;
  const periodDirty =
    (periodStart ?? null) !== (savedPeriod?.start ?? null) ||
    (periodEnd ?? null) !== (savedPeriod?.end ?? null);
  const dirty = valuesDirty || photosDirty || declarationDirty || periodDirty;
  const displayState = saving ? "saving" : saveFailed ? "failed" : dirty ? "unsaved" : "saved";
  const periodIssue = defaultPeriodIssue(periodStart, periodEnd);

  const discardWorkspaceStaged = useCallback(async () => {
    const stagedIds = Object.values(pendingPhotos).flatMap((pending) =>
      pending.kind === "replace" ? [pending.stagedId] : [],
    );
    if (stagedIds.length > 0) {
      await discardStagedPhotos({ path: project.path, staged_ids: stagedIds });
    }
    if (pendingDeclaration !== null) {
      await discardStagedDeclaration({
        path: project.path,
        staged_ids: [pendingDeclaration.stagedId],
      });
    }
  }, [project.path, pendingPhotos, pendingDeclaration]);
  useUnsavedChanges(dirty || saveFailed, discardWorkspaceStaged);

  const issueByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const issue of issues) {
      if (!map.has(issue.path)) map.set(issue.path, issue.message);
    }
    return map;
  }, [issues]);

  const incompatibleByField = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const [fieldId, meta] of fieldById) {
      const stored = savedRaw[fieldId];
      if (stored !== undefined && !isStoredCompatible(meta.field_type, stored)) {
        map.set(fieldId, true);
      }
    }
    return map;
  }, [fieldById, savedRaw]);

  const missingByField = useMemo(() => {
    const map = new Map<string, "required_on_create" | "required_before_report">();
    for (const [fieldId, meta] of fieldById) {
      if (!meta.is_active) continue;
      if (
        meta.requirement !== "required_on_create" &&
        meta.requirement !== "required_before_report"
      ) {
        continue;
      }
      const current = (values[fieldId] ?? "").trim();
      if (current === "") {
        map.set(fieldId, meta.requirement);
      }
    }
    return map;
  }, [fieldById, values]);

  const incompleteCount = useMemo(() => {
    let missingPhotos = 0;
    for (const group of displayGroups) {
      for (const photoGroup of group.photoGroups) {
        for (const slot of photoGroup.slots) {
          if (!slot.isActive || slot.requirement === "optional") continue;
          if (slot.savedFile === null && slot.pending?.kind !== "replace") {
            missingPhotos += 1;
          }
        }
      }
    }
    return missingByField.size + missingPhotos;
  }, [missingByField, displayGroups]);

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

  async function handleSlotFile(slotId: string, file: File): Promise<void> {
    if (!/\.(jpe?g|png)$/i.test(file.name)) {
      setIssues((previous) => [
        ...previous.filter((issue) => issue.path !== `photos.${slotId}`),
        { path: `photos.${slotId}`, message: t("projectWorkspace.photos.invalidType") },
      ]);
      setSaveFailed(true);
      return;
    }
    setStagingSlot(slotId);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      const chunk = 0x8000;
      for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
      }
      const contentBase64 = btoa(binary);
      const staged = await stagePhoto({
        path: project.path,
        slot_id: slotId,
        file_name: file.name,
        content_base64: contentBase64,
      });
      const superseded = pendingPhotos[slotId];
      if (superseded?.kind === "replace") {
        try {
          await discardStagedPhotos({
            path: project.path,
            staged_ids: [superseded.stagedId],
          });
        } catch {
          // Superseded temp files are harmless; the new selection takes precedence.
        }
      }
      setPendingPhotos((previous) => ({
        ...previous,
        [slotId]: {
          kind: "replace",
          stagedId: staged.staged_id,
          fileName: staged.file_name,
          previewUrl: `data:${staged.content_type};base64,${contentBase64}`,
        },
      }));
      setIssues((previous) => previous.filter((issue) => issue.path !== `photos.${slotId}`));
    } catch (error) {
      const fieldIssues = issuesFromError(error);
      const message =
        fieldIssues.length > 0
          ? fieldIssues[0]?.message
          : (translateApiError(t, error) ?? t("projectWorkspace.photos.stageFailed"));
      setIssues((previous) => [
        ...previous.filter((issue) => issue.path !== `photos.${slotId}`),
        { path: `photos.${slotId}`, message: message ?? t("projectWorkspace.photos.stageFailed") },
      ]);
      setSaveFailed(true);
    } finally {
      setStagingSlot(null);
    }
  }

  async function handleRemoveSlot(slotId: string): Promise<void> {
    const existing = pendingPhotos[slotId];
    if (existing?.kind === "replace") {
      try {
        await discardStagedPhotos({ path: project.path, staged_ids: [existing.stagedId] });
      } catch {
        // Temp files are cleaned on save or discard; keep the pending removal.
      }
    }
    setPendingPhotos((previous) => ({ ...previous, [slotId]: { kind: "remove" } }));
  }

  function handleCancelPending(slotId: string): void {
    const existing = pendingPhotos[slotId];
    if (existing?.kind === "replace") {
      void discardStagedPhotos({ path: project.path, staged_ids: [existing.stagedId] }).catch(
        () => undefined,
      );
    }
    setPendingPhotos((previous) => {
      const next = { ...previous };
      delete next[slotId];
      return next;
    });
  }

  /** Save the pending slot edit now; callers await this before closing. */
  async function flushPhotoEdit(): Promise<boolean> {
    if (photoSaveTimer.current !== null) {
      window.clearTimeout(photoSaveTimer.current);
      photoSaveTimer.current = null;
    }
    if (photoSaveInFlight.current !== null) {
      const ok = await photoSaveInFlight.current;
      if (!ok) return false;
      return pendingPhotoSave.current !== null ? flushPhotoEdit() : true;
    }
    const pending = pendingPhotoSave.current;
    if (pending === null) return true;
    pendingPhotoSave.current = null;
    const isStale = (): boolean => latestPhotoRevision.current[pending.slotId] !== pending.revision;
    setPhotoSaveState("saving");
    const run = (async () => {
      try {
        const response = await savePhotoEdit({
          path: project.path,
          slot_id: pending.slotId,
          edit: pending.edit,
        });
        if (isStale()) {
          // A newer gesture owns this slot now. Keep its preview and let the
          // pending save (if any) decide the final state.
          return true;
        }
        const normalized = response.edit ?? null;
        setSavedPhotoEdits((previous) =>
          withPhotoEdit(previous, pending.groupId, pending.slotId, normalized),
        );
        setPhotoEdits((previous) =>
          withPhotoEdit(previous, pending.groupId, pending.slotId, normalized),
        );
        setPhotoEditErrors((previous) => {
          const next = { ...previous };
          delete next[pending.slotId];
          return next;
        });
        setPhotoSaveState(pendingPhotoSave.current === null ? "saved" : "unsaved");
        return true;
      } catch (error) {
        if (isStale()) {
          // Do not requeue or report an old failure over a newer edit; the
          // flush loop will send the newest state next.
          return true;
        }
        if (pendingPhotoSave.current === null) {
          // Keep the unsaved state so the editor's retry button resends it.
          pendingPhotoSave.current = pending;
        }
        setPhotoSaveState("failed");
        setPhotoEditErrors((previous) => ({
          ...previous,
          [pending.slotId]:
            translateApiError(t, error) || t("projectWorkspace.photos.editSaveFailed"),
        }));
        return false;
      } finally {
        photoSaveInFlight.current = null;
      }
    })();
    photoSaveInFlight.current = run;
    return run;
  }

  /** One finished gesture updates the preview and debounces its own save. */
  function schedulePhotoEdit(slotId: string, groupId: string, edit: EditState): void {
    photoSaveRevision.current += 1;
    const revision = photoSaveRevision.current;
    latestPhotoRevision.current[slotId] = revision;
    pendingPhotoSave.current = { slotId, groupId, edit, revision };
    setPhotoEdits((previous) => withPhotoEdit(previous, groupId, slotId, edit));
    setPhotoSaveState("unsaved");
    if (photoSaveTimer.current !== null) {
      window.clearTimeout(photoSaveTimer.current);
    }
    photoSaveTimer.current = window.setTimeout(() => {
      photoSaveTimer.current = null;
      void flushPhotoEdit();
    }, 600);
  }

  function openPhotoEditor(slotId: string, groupId: string, displayName: string): void {
    // Any in-flight save for this slot is older than the state the editor is
    // about to show, so its late response must not touch the preview.
    photoSaveRevision.current += 1;
    latestPhotoRevision.current[slotId] = photoSaveRevision.current;
    pendingPhotoSave.current = null;
    setPhotoSaveState("saved");
    setPhotoEditor({
      slotId,
      groupId,
      displayName,
      initialEdit: savedPhotoEdits[groupId]?.[slotId] ?? null,
    });
  }

  /** Closing waits for the last scheduled save; a failure keeps the editor
    open with its local state and the retry affordance instead of losing it. */
  async function closePhotoEditor(): Promise<boolean> {
    if (photoSaveState === "failed") {
      return false;
    }
    const ok = await flushPhotoEdit();
    if (!ok) return false;
    setPhotoEditor(null);
    return true;
  }

  /** Reset clears only this slot's edit state; other slots and the file stay. */
  async function resetPhotoEdit(slotId: string, groupId: string): Promise<void> {
    // A queued autosave for this slot would restore the state being cleared.
    photoSaveRevision.current += 1;
    latestPhotoRevision.current[slotId] = photoSaveRevision.current;
    if (pendingPhotoSave.current?.slotId === slotId) {
      pendingPhotoSave.current = null;
    }
    try {
      const response = await savePhotoEdit({ path: project.path, slot_id: slotId, edit: null });
      const cleared = response.edit ?? null;
      setSavedPhotoEdits((previous) => withPhotoEdit(previous, groupId, slotId, cleared));
      setPhotoEdits((previous) => withPhotoEdit(previous, groupId, slotId, null));
      setPhotoEditErrors((previous) => {
        const next = { ...previous };
        delete next[slotId];
        return next;
      });
    } catch (error) {
      setPhotoEditErrors((previous) => ({
        ...previous,
        [slotId]: translateApiError(t, error) || t("projectWorkspace.photos.editSaveFailed"),
      }));
    }
  }

  async function handleSave(): Promise<void> {
    const local: FieldError[] = [];
    if (!isNameValid(name)) {
      local.push({ path: "name", message: t("errors.projects.nameInvalid") });
    }
    if (chapterIds.length === 0) {
      local.push({ path: "chapter_ids", message: t("errors.projects.chapterRequired") });
    }
    if (periodIssue !== null) {
      local.push({
        path: "inspection_period",
        message: t(`errors.inspectionPeriod.${periodIssue}`),
      });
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
      const payloadValues: Record<string, string | string[] | unknown> = {};
      for (const [fieldId, raw] of Object.entries(values)) {
        const fieldType = fieldTypeById.get(fieldId);
        if (fieldType === undefined) continue;
        if (fieldType === "photo_group") continue;
        const storedForField = savedRaw[fieldId];
        const isIncompatible =
          storedForField !== undefined && !isStoredCompatible(fieldType, storedForField);
        if (isIncompatible) {
          if (raw.trim() === "") continue;
          if (raw === (savedValues[fieldId] ?? "")) {
            (payloadValues as Record<string, unknown>)[fieldId] = storedForField;
            continue;
          }
        }
        const converted = toPayloadValue(fieldType, raw);
        if (converted !== undefined) payloadValues[fieldId] = converted;
      }
      const photoChanges: Record<string, PhotoChange> = {};
      for (const [slotId, pending] of Object.entries(pendingPhotos)) {
        if (pending.kind === "replace") {
          photoChanges[slotId] = { action: "replace", staged_id: pending.stagedId };
        } else {
          photoChanges[slotId] = { action: "remove" };
        }
      }
      const saved = await saveProject({
        path: project.path,
        name,
        chapter_ids: chapterIds,
        values: payloadValues as Record<string, string | string[]>,
        photo_changes: photoChanges,
        declaration_staged_id: pendingDeclaration?.stagedId ?? null,
        declaration_file_name: pendingDeclaration?.fileName ?? null,
        declaration_remove: removalPending,
        inspection_period:
          periodStart !== null && periodEnd !== null
            ? { start: periodStart, end: periodEnd }
            : null,
      });
      const nextValues: Record<string, string> = {};
      const stored = (saved.values ?? {}) as Record<string, unknown>;
      for (const [fieldId, value] of Object.entries(stored)) {
        const fieldType = fieldTypeById.get(fieldId) ?? "single_line_text";
        nextValues[fieldId] = toEditableString(fieldType, value);
      }
      setSavedName(saved.name);
      setSavedValues(nextValues);
      setSavedRaw({ ...(stored as Record<string, unknown>) });
      setSavedChapters([...saved.chapter_ids]);
      setSavedPhotos({ ...((saved.photos ?? {}) as Record<string, Record<string, string>>) });
      setSavedPhotoVersions({
        ...((saved.photo_versions ?? {}) as Record<string, Record<string, string>>),
      });
      const nextEdits = copyPhotoEdits(saved.photo_edits);
      setSavedPhotoEdits(nextEdits);
      setPhotoEdits(nextEdits);
      setPhotoEditErrors({});
      setSavedDeclaration({
        current_path: (saved.declaration?.current_path ?? null) as string | null,
        confirmed_at: (saved.declaration?.confirmed_at ?? null) as string | null,
      });
      setSavedPeriod(saved.inspection_period ?? null);
      setPeriodStart(saved.inspection_period?.start ?? null);
      setPeriodEnd(saved.inspection_period?.end ?? null);
      setPendingPhotos({});
      setName(saved.name);
      setValues(nextValues);
      setChapterIds([...saved.chapter_ids]);
      // Ticket 17 unifies declaration promotion, archiving, and removal into
      // this same save transaction: a new staged DOCX becomes current with the
      // previous file archived, and removal clears the association. Either
      // intent is durable now, so no pending declaration state remains.
      setPendingDeclaration(null);
      setRemovalPending(false);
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

  async function handleDiscard(): Promise<void> {
    const stagedIds = Object.values(pendingPhotos)
      .filter((pending) => pending.kind === "replace")
      .map((pending) => (pending as { stagedId: string }).stagedId);
    const declarationStaged = pendingDeclaration !== null ? [pendingDeclaration.stagedId] : [];
    setName(savedName);
    setValues(savedValues);
    setChapterIds([...savedChapters]);
    setPeriodStart(savedPeriod?.start ?? null);
    setPeriodEnd(savedPeriod?.end ?? null);
    setPendingPhotos({});
    setPendingDeclaration(null);
    setRemovalPending(false);
    setIssues([]);
    setFailureMessage(null);
    setSuccessMessage(null);
    setSaveFailed(false);
    if (stagedIds.length > 0) {
      try {
        await discardStagedPhotos({ path: project.path, staged_ids: stagedIds });
      } catch {
        // Temp files from this session are harmless without a save.
      }
    }
    if (declarationStaged.length > 0) {
      try {
        await discardStagedDeclaration({ path: project.path, staged_ids: declarationStaged });
      } catch {
        // Temp declaration files are harmless without a save.
      }
    }
  }

  const chapters = standard.chapters ?? [];

  return (
    <WorkspacePanelsContext.Provider value={panels}>
      <WorkspaceShell title={t("projectWorkspace.title")} showHeader={false}>
        <ProjectModeHeader
          projectId={project.project_id}
          projectPath={project.path}
          projectName={name}
          standardLabel={`${standard.name || standard.standard_id} ${standard.version}`}
          section={section}
          onSectionChange={setSection}
          saveState={displayState}
          saveMessages={[
            ...(dirty ? [t("projectWorkspace.unsavedHint")] : []),
            ...(successMessage !== null ? [successMessage] : []),
          ]}
          slots={headerSlots}
          uploadCenter={<ProjectUploadCenter projectPath={project.path} />}
        />

        <UploadRealtime
          projectPath={project.path}
          view={
            section === "inspection" && currentTestItemId !== null && currentTarget !== null
              ? { testItemId: currentTestItemId, target: currentTarget }
              : null
          }
        />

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

        <div className="project-layout" data-section={section}>
          <div className="project-section">
            {section === "overview" && (
              <ProjectWorkspaceOverview projectPath={project.path} onNavigate={setSection} />
            )}
            {section === "tools" && (
              <ProjectToolsTab projectPath={project.path} currentTestItemId={currentTestItemId} />
            )}
            {section === "inspection" && (
              <ProjectInspectionWorkTab
                projectPath={project.path}
                onSelectionChange={(testItemId, target) => {
                  setCurrentTestItemId(testItemId);
                  setCurrentTarget(target);
                }}
              />
            )}
            {section === "info" && (
              <Tabs
                activeKey={infoTab}
                onChange={setInfoTab}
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
                        <ProjectInspectionPeriod
                          start={periodStart}
                          end={periodEnd}
                          onChange={(start, end) => {
                            setPeriodStart(start);
                            setPeriodEnd(end);
                          }}
                          issue={periodIssue}
                        />
                        <section aria-label={t("projectWorkspace.values")}>
                          <h2>{t("projectWorkspace.values")}</h2>
                          {incompleteCount > 0 && (
                            <Alert
                              type="warning"
                              message={t("projectWorkspace.incompleteReport", {
                                count: incompleteCount,
                              })}
                              showIcon
                            />
                          )}
                          {displayGroups.length === 0 && <p>{t("projectWorkspace.noFields")}</p>}
                          {displayGroups.map((group) => (
                            <section key={group.id} aria-label={group.display_name}>
                              <h3>{group.display_name}</h3>
                              {group.fields.map((field) => {
                                const fieldPath = `values.${field.id}`;
                                const value = values[field.id] ?? "";
                                const isLong =
                                  field.field_type === "multi_line_text" ||
                                  field.field_type === "name_list";
                                const storedIncompatible =
                                  incompatibleByField.get(field.id) ?? false;
                                const isIncompatible = storedIncompatible && value.trim() !== "";
                                const missing = missingByField.get(field.id);
                                const fieldError =
                                  issueByPath.get(fieldPath) ??
                                  (isIncompatible
                                    ? t("projectWorkspace.incompatible")
                                    : undefined) ??
                                  (missing === "required_on_create"
                                    ? t("projectWorkspace.missingRequiredOnCreate")
                                    : missing === "required_before_report"
                                      ? t("projectWorkspace.missingRequiredBeforeReport")
                                      : undefined);
                                const hasError =
                                  issueByPath.has(fieldPath) ||
                                  isIncompatible ||
                                  missing !== undefined;
                                return (
                                  <div key={field.id} data-field-path={fieldPath}>
                                    <label>
                                      <span>{field.display_name}</span>
                                      {!field.is_active && (
                                        <Tag color="default">
                                          {t("projectWorkspace.deactivated")}
                                        </Tag>
                                      )}
                                      {field.is_active &&
                                        field.requirement === "required_on_create" && (
                                          <Tag color="error">
                                            {t("projectWorkspace.requiredOnCreate")}
                                          </Tag>
                                        )}
                                      {field.is_active &&
                                        field.requirement === "required_before_report" && (
                                          <Tag color="warning">
                                            {t("projectWorkspace.requiredBeforeReport")}
                                          </Tag>
                                        )}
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
                                          status={hasError ? "error" : undefined}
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
                                          status={hasError ? "error" : undefined}
                                        />
                                      )}
                                    </label>
                                    {fieldError && <p role="alert">{fieldError}</p>}
                                  </div>
                                );
                              })}
                              {group.photoGroups.length > 0 && (
                                <ProjectWorkspacePhotos
                                  groups={group.photoGroups}
                                  projectPath={project.path}
                                  issueByPath={issueByPath}
                                  onSelectFile={(slotId, file) => void handleSlotFile(slotId, file)}
                                  onRemove={(slotId) => void handleRemoveSlot(slotId)}
                                  onCancelPending={handleCancelPending}
                                  onEditPhoto={(slotId, groupId, displayName) =>
                                    openPhotoEditor(slotId, groupId, displayName)
                                  }
                                  onResetEdit={(slotId, groupId) =>
                                    void resetPhotoEdit(slotId, groupId)
                                  }
                                />
                              )}
                            </section>
                          ))}
                        </section>
                        <ProjectWorkspaceDeclaration
                          projectPath={project.path}
                          current={savedDeclaration}
                          values={values}
                          onApplyValues={(updates) =>
                            setValues((prev) => ({ ...prev, ...updates }))
                          }
                          pending={pendingDeclaration}
                          onPendingChange={setPendingDeclaration}
                          removalPending={removalPending}
                          onRemovalChange={setRemovalPending}
                        />
                      </div>
                    ),
                  },
                  {
                    key: "scope",
                    label: t("projectWorkspace.scopeTab"),
                    children: (
                      <div data-field-path="chapter_ids">
                        <p>{t("projectWorkspace.scopeHint")}</p>
                        {scopeDirty && (
                          <Tag color="warning">{t("projectWorkspace.scopeUnsaved")}</Tag>
                        )}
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
            )}
          </div>
        </div>

        {photoEditor !== null && (
          <InspectionImageEditor
            key={photoEditor.slotId}
            name={photoEditor.displayName}
            contentUrl={photoContentUrl(
              project.path,
              photoEditor.slotId,
              savedPhotoVersions[photoEditor.groupId]?.[photoEditor.slotId] ?? null,
            )}
            initialEdit={photoEditor.initialEdit}
            saveState={photoSaveState}
            onCommit={(edit) => schedulePhotoEdit(photoEditor.slotId, photoEditor.groupId, edit)}
            onRetrySave={() => void flushPhotoEdit()}
            onClose={closePhotoEditor}
          />
        )}

        {/* 檢測作業由自動儲存保存，專案表單的儲存列在作業頁只於有未儲存內容時
          出現：既不佔用畫布高度，使用者也不會在作業頁存不了專案層修改（票 35）。 */}
        {(section !== "inspection" || dirty || saveFailed) && (
          <div className="project-form-actions">
            <Button type="primary" onClick={() => void handleSave()} loading={saving}>
              {saving ? t("projectWorkspace.saving") : t("projectWorkspace.saveProject")}
            </Button>
            <Button onClick={() => void handleDiscard()} disabled={!dirty && !saveFailed}>
              {t("projectWorkspace.discardChanges")}
            </Button>
          </div>
        )}
      </WorkspaceShell>
    </WorkspacePanelsContext.Provider>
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
