import {
  CaretRightOutlined,
  CloseOutlined,
  DeleteOutlined,
  FileTextOutlined,
  PauseOutlined,
  PictureOutlined,
  ReloadOutlined,
  StopOutlined,
  UndoOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Dropdown, Input, Modal, Progress, Radio, Tag } from "antd";
import type { MenuProps } from "antd";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";

import {
  confirmInspectionMaterialMissing,
  copyInspectionMaterial,
  deleteInspectionMaterial,
  fetchInspectionMaterialTrash,
  fetchInspectionMaterials,
  inspectionMaterialContentUrl,
  purgeInspectionMaterial,
  restoreInspectionMaterial,
  scanInspectionMaterials,
  updateInspectionMaterialDescription,
  type InspectionMaterialListResponse,
  type InspectionMaterialRecord,
  type InspectionWorkTarget,
  type MaterialTrashRecord,
} from "../api/inspectionWork";
import { translateApiError, translateApiIssues } from "../api/messages";
import { InspectionMaterialViewer } from "./InspectionMaterialViewer";
import { MaterialFacts } from "./MaterialFacts";
import { FIGURE_MATERIAL_MIME } from "./inspectionFigureNumbers";
import { useMaterialUploadJobs, useMaterialUploads } from "./MaterialUploadsContext";

type MaterialsProps = {
  projectPath: string;
  testItemId: string;
  target: InspectionWorkTarget;
  /** Works of the same test item that the current mode disabled, if any. */
  inactiveTargets?: InspectionWorkTarget[];
  /** A completed work is read-only: every material write stays client-gated. */
  locked?: boolean;
};

type Kind = "photo" | "file";

/** How often a list with processing derivatives asks the server again. */
const DERIVED_POLL_MS = 1500;

type Category = "photos" | "files" | "trash";

type MaterialFilter = "all" | "used" | "unused" | "missing";

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function replaceRecord(
  list: InspectionMaterialListResponse,
  updated: InspectionMaterialRecord,
): InspectionMaterialListResponse {
  const bucket = updated.kind === "photo" ? "photos" : "files";
  return {
    ...list,
    [bucket]: list[bucket].map((record) =>
      record.material_id === updated.material_id ? updated : record,
    ),
  };
}

function MaterialRow({
  projectPath,
  testItemId,
  target,
  locked = false,
  record,
  onUpdated,
  onRemoved,
  onView,
  copyTargets,
  onCopied,
}: MaterialsProps & {
  record: InspectionMaterialRecord;
  onUpdated: (r: InspectionMaterialRecord) => void;
  onRemoved: () => void;
  onView: (record: InspectionMaterialRecord) => void;
  copyTargets: InspectionWorkTarget[];
  onCopied: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmFailure, setConfirmFailure] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailure, setDeleteFailure] = useState<unknown>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyFailure, setCopyFailure] = useState<unknown>(null);
  const [copyDestination, setCopyDestination] = useState<InspectionWorkTarget | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const rowRef = useRef<HTMLLIElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Only a keyboard-opened menu moves focus into itself and returns it to the row.
  const keyboardMenuRef = useRef(false);

  const kind: Kind = record.kind;
  const downloadUrl = inspectionMaterialContentUrl(
    projectPath,
    testItemId,
    target,
    record.material_id,
    record.content_version ?? null,
    "original",
  );
  const thumbnailUrl = inspectionMaterialContentUrl(
    projectPath,
    testItemId,
    target,
    record.material_id,
    record.content_version ?? null,
    "thumb",
  );

  async function saveDescription(): Promise<void> {
    if (locked || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      const updated = await updateInspectionMaterialDescription({
        path: projectPath,
        test_item_id: testItemId,
        target,
        material_id: record.material_id,
        description: draft,
      });
      onUpdated(updated);
      setEditing(false);
    } catch (error) {
      setFailure(translateApiError(t, error));
    } finally {
      setSaving(false);
    }
  }

  async function confirmMissing(): Promise<void> {
    if (locked || confirming) return;
    setConfirming(true);
    setConfirmFailure(null);
    try {
      const updated = await confirmInspectionMaterialMissing({
        path: projectPath,
        test_item_id: testItemId,
        target,
        material_id: record.material_id,
      });
      onUpdated(updated);
    } catch (error) {
      setConfirmFailure(translateApiError(t, error));
    } finally {
      setConfirming(false);
    }
  }

  async function moveToTrash(): Promise<void> {
    if (locked || deleting) return;
    setDeleting(true);
    setDeleteFailure(null);
    try {
      await deleteInspectionMaterial({
        path: projectPath,
        test_item_id: testItemId,
        target,
        material_id: record.material_id,
      });
      onRemoved();
    } catch (error) {
      setDeleteFailure(error);
    } finally {
      setDeleting(false);
    }
  }

  function openCopy(): void {
    setCopyDestination(copyTargets[0] ?? null);
    setCopyFailure(null);
    setCopyOpen(true);
  }

  async function copyToTarget(): Promise<void> {
    if (locked || copying || copyDestination === null) return;
    setCopying(true);
    setCopyFailure(null);
    try {
      await copyInspectionMaterial({
        path: projectPath,
        test_item_id: testItemId,
        source_target: target,
        destination_target: copyDestination,
        material_id: record.material_id,
      });
      setCopyOpen(false);
      onCopied();
    } catch (error) {
      setCopyFailure(error);
    } finally {
      setCopying(false);
    }
  }

  function startEditing(): void {
    setDraft(record.description);
    setFailure(null);
    setEditing(true);
  }

  function downloadContent(): void {
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = record.original_filename;
    document.body.append(link);
    link.click();
    link.remove();
  }

  function handleRowKeyDown(event: ReactKeyboardEvent<HTMLLIElement>): void {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    keyboardMenuRef.current = true;
    setMenuOpen(true);
  }

  function handleMenuOpenChange(open: boolean): void {
    setMenuOpen(open);
    if (open) return;
    const returnFocus = keyboardMenuRef.current;
    keyboardMenuRef.current = false;
    if (returnFocus) {
      rowRef.current?.focus();
    }
  }

  /** Keep arrow navigation working in the same menu regardless of layout metrics. */
  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Enter") {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.getAttribute("role") === "menuitem" &&
        menuRef.current?.contains(active) === true
      ) {
        event.preventDefault();
        event.stopPropagation();
        active.click();
      }
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"])',
      ) ?? [],
    );
    if (items.length === 0) return;
    const current = items.findIndex((item) => item === document.activeElement);
    let next: number;
    if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = items.length - 1;
    } else if (event.key === "ArrowDown") {
      next = current < 0 ? 0 : (current + 1) % items.length;
    } else {
      next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  }

  // Keyboard-opened menus take focus on their first item so arrows and Enter work.
  // The popup mounts in a portal on a later frame, so retry briefly until it exists.
  useLayoutEffect(() => {
    if (!menuOpen || !keyboardMenuRef.current) return undefined;
    let frame = 0;
    let attempts = 0;
    let cancelled = false;
    const focusFirst = () => {
      if (cancelled) return;
      const first = menuRef.current?.querySelector<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"])',
      );
      if (first !== undefined && first !== null) {
        first.focus();
        return;
      }
      attempts += 1;
      if (attempts < 30) {
        frame = window.requestAnimationFrame(focusFirst);
      }
    };
    frame = window.requestAnimationFrame(focusFirst);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        handleMenuOpenChange(false);
      }
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  const readOnlyItem =
    kind === "photo"
      ? {
          key: "view",
          label: t("inspectionWork.materials.view"),
          onClick: () => {
            setMenuOpen(false);
            onView(record);
          },
        }
      : {
          key: "download",
          label: t("inspectionWork.materials.download"),
          onClick: () => {
            setMenuOpen(false);
            downloadContent();
          },
        };
  const menuItems: MenuProps["items"] = [
    readOnlyItem,
    ...(locked
      ? []
      : [
          {
            key: "edit",
            label: t("inspectionWork.materials.editDescription"),
            onClick: () => {
              setMenuOpen(false);
              startEditing();
            },
          },
          {
            key: "copy",
            label: t("inspectionWork.materials.copyToTarget"),
            onClick: () => {
              setMenuOpen(false);
              openCopy();
            },
          },
          ...(record.presence === "missing"
            ? [
                {
                  key: "confirm",
                  label: t("inspectionWork.materials.confirmMissing"),
                  disabled: confirming,
                  onClick: () => {
                    setMenuOpen(false);
                    void confirmMissing();
                  },
                },
              ]
            : []),
          { type: "divider" as const },
          {
            key: "trash",
            label: t("inspectionWork.materials.moveToTrash"),
            danger: true,
            disabled: deleting,
            onClick: () => {
              setMenuOpen(false);
              void moveToTrash();
            },
          },
        ]),
  ];

  return (
    <>
      <Dropdown
        menu={{ items: menuItems }}
        trigger={["contextMenu"]}
        open={menuOpen}
        onOpenChange={handleMenuOpenChange}
        popupRender={(node) => (
          <div ref={menuRef} onKeyDownCapture={handleMenuKeyDown}>
            {node}
          </div>
        )}
      >
        <li
          ref={rowRef}
          className={
            kind === "photo"
              ? "inspection-material-row inspection-material-row--photo"
              : "inspection-material-row"
          }
          tabIndex={0}
          draggable={kind === "photo"}
          onDragStart={
            kind === "photo"
              ? (event) => {
                  event.dataTransfer.setData(FIGURE_MATERIAL_MIME, record.material_id);
                  event.dataTransfer.effectAllowed = "copy";
                }
              : undefined
          }
          onKeyDown={handleRowKeyDown}
          title={kind === "photo" ? t("inspectionWork.materials.dragToFigure") : undefined}
        >
          {kind === "photo" ? (
            record.presence === "normal" ? (
              // 只有成功渲染的縮圖是檢視器入口；列本身不再開啟檢視器。
              <button
                type="button"
                className="inspection-material-row__thumb"
                draggable={false}
                aria-label={t("inspectionWork.materials.viewPhoto", {
                  name: record.display_name,
                })}
                onClick={() => onView(record)}
              >
                <img src={thumbnailUrl} alt="" draggable={false} />
              </button>
            ) : (
              <span className="inspection-material-row__thumb" aria-hidden="true">
                <PictureOutlined />
              </span>
            )
          ) : (
            <span className="inspection-material-row__icon" aria-hidden="true">
              <FileTextOutlined />
            </span>
          )}
          <div className="inspection-material-row__body">
            <div className="inspection-material-row__heading">
              <strong className="inspection-material-row__name" title={record.display_name}>
                {record.display_name}
              </strong>
              {record.presence !== "normal" && (
                <Tag color={record.presence === "missing" ? "warning" : "default"}>
                  {t(
                    record.presence === "missing"
                      ? "inspectionWork.materials.presenceMissing"
                      : "inspectionWork.materials.presenceMissingConfirmed",
                  )}
                </Tag>
              )}
              {kind === "photo" && record.derived_status === "processing" && (
                <Tag color="blue">{t("inspectionWork.materials.derivedProcessing")}</Tag>
              )}
              {kind === "photo" && record.derived_status === "failed" && (
                <Tag color="warning">{t("inspectionWork.materials.derivedFailed")}</Tag>
              )}
            </div>
            <MaterialFacts
              variant="row"
              record={record}
              used={kind === "photo" ? record.used : undefined}
              showOriginal={kind !== "photo"}
            />
          </div>
          <div className="inspection-material-row__footer">
            {confirmFailure !== null && (
              <Alert
                type="error"
                message={t("inspectionWork.materials.confirmMissingFailed")}
                description={confirmFailure}
                showIcon
                closable
                onClose={() => setConfirmFailure(null)}
              />
            )}
            {deleteFailure !== null && (
              <Alert
                type="error"
                message={t("inspectionWork.materials.deleteFailed")}
                description={
                  <>
                    <span>{translateApiError(t, deleteFailure)}</span>
                    {translateApiIssues(t, deleteFailure).map((line) => (
                      <span key={line}>{line}</span>
                    ))}
                  </>
                }
                showIcon
                closable
                onClose={() => setDeleteFailure(null)}
              />
            )}
          </div>
        </li>
      </Dropdown>
      {editing && (
        <Modal
          open
          title={t("inspectionWork.materials.editDescription")}
          okText={t("inspectionWork.materials.saveDescription")}
          cancelText={t("inspectionWork.materials.cancelEdit")}
          okButtonProps={{ autoInsertSpace: false }}
          cancelButtonProps={{ autoInsertSpace: false }}
          confirmLoading={saving}
          onOk={() => void saveDescription()}
          onCancel={() => {
            setEditing(false);
            setFailure(null);
          }}
        >
          <Input.TextArea
            value={draft}
            rows={3}
            aria-label={t("inspectionWork.materials.descriptionLabel")}
            placeholder={t("inspectionWork.materials.descriptionPlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
          />
          {failure !== null && (
            <Alert
              type="error"
              message={t("inspectionWork.materials.descriptionSaveFailed")}
              description={failure}
              showIcon
            />
          )}
        </Modal>
      )}
      {copyOpen && (
        <Modal
          open
          title={t("inspectionWork.materials.copyTitle")}
          okText={t("inspectionWork.materials.copyConfirm")}
          cancelText={t("inspectionWork.materials.copyCancel")}
          okButtonProps={{ autoInsertSpace: false, disabled: copyDestination === null }}
          cancelButtonProps={{ autoInsertSpace: false }}
          confirmLoading={copying}
          onOk={() => void copyToTarget()}
          onCancel={() => {
            setCopyOpen(false);
            setCopyFailure(null);
          }}
        >
          <p>{t("inspectionWork.materials.copyHint")}</p>
          {copyTargets.length === 0 ? (
            <p>{t("inspectionWork.materials.copyNoTargets")}</p>
          ) : (
            <Radio.Group
              value={copyDestination}
              onChange={(event) => setCopyDestination(event.target.value as InspectionWorkTarget)}
              options={copyTargets.map((item) => ({
                value: item,
                label: t(`inspectionWork.targets.${item}`),
              }))}
              aria-label={t("inspectionWork.materials.copyTargetLabel")}
            />
          )}
          {copyFailure !== null && (
            <Alert
              type="error"
              message={t("inspectionWork.materials.copyFailed")}
              description={translateApiError(t, copyFailure)}
              showIcon
            />
          )}
        </Modal>
      )}
    </>
  );
}

type TrashGroup = {
  date: string;
  items: MaterialTrashRecord[];
};

/** Newest deletion dates first; rows keep the order the trash list returns. */
function groupTrashItems(items: MaterialTrashRecord[]): TrashGroup[] {
  const dates: string[] = [];
  const byDate = new Map<string, TrashGroup>();
  for (const item of items) {
    let group = byDate.get(item.deleted_date);
    if (group === undefined) {
      group = { date: item.deleted_date, items: [] };
      byDate.set(item.deleted_date, group);
      dates.push(item.deleted_date);
    }
    group.items.push(item);
  }
  return dates
    .sort()
    .reverse()
    .map((date) => byDate.get(date) as TrashGroup);
}

function TrashRow({
  projectPath,
  testItemId,
  target,
  locked = false,
  record,
  onRestored,
  onPurged,
}: MaterialsProps & {
  record: MaterialTrashRecord;
  onRestored: () => void;
  onPurged: () => void;
}) {
  const { t } = useTranslation();
  const [restoring, setRestoring] = useState(false);
  const [restoreFailure, setRestoreFailure] = useState<unknown>(null);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeFailure, setPurgeFailure] = useState<unknown>(null);

  async function restore(): Promise<void> {
    if (locked || restoring) return;
    setRestoring(true);
    setRestoreFailure(null);
    try {
      await restoreInspectionMaterial({
        path: projectPath,
        test_item_id: testItemId,
        target,
        material_id: record.material_id,
      });
      onRestored();
    } catch (error) {
      setRestoreFailure(error);
    } finally {
      setRestoring(false);
    }
  }

  async function purge(): Promise<void> {
    if (locked || purging) return;
    setPurging(true);
    setPurgeFailure(null);
    try {
      await purgeInspectionMaterial({
        path: projectPath,
        test_item_id: testItemId,
        target,
        material_id: record.material_id,
        confirm: true,
      });
      setPurgeOpen(false);
      onPurged();
    } catch (error) {
      setPurgeFailure(error);
    } finally {
      setPurging(false);
    }
  }

  return (
    <li className="inspection-material-row inspection-material-row--trash">
      <span className="inspection-material-row__icon" aria-hidden="true">
        {record.kind === "photo" ? <PictureOutlined /> : <FileTextOutlined />}
      </span>
      <div className="inspection-material-row__body">
        <div className="inspection-material-row__heading">
          <strong className="inspection-material-row__name" title={record.display_name}>
            {record.display_name}
          </strong>
        </div>
        <MaterialFacts
          variant="row"
          record={record}
          showDescription={false}
          extra={
            <span>{t("inspectionWork.materials.deletedAt", { value: record.deleted_at })}</span>
          }
        />
      </div>
      <div className="inspection-material-row__actions">
        <Button
          type="text"
          disabled={locked}
          loading={restoring}
          icon={<UndoOutlined />}
          aria-label={t("inspectionWork.materials.restore")}
          title={t("inspectionWork.materials.restore")}
          onClick={() => void restore()}
        />
        <Button
          type="text"
          danger
          disabled={locked}
          icon={<DeleteOutlined />}
          aria-label={t("inspectionWork.materials.purge")}
          title={t("inspectionWork.materials.purge")}
          onClick={() => {
            setPurgeOpen(true);
            setPurgeFailure(null);
          }}
        />
      </div>
      <div className="inspection-material-row__footer">
        {restoreFailure !== null && (
          <Alert
            type="error"
            message={t("inspectionWork.materials.restoreFailed")}
            description={translateApiError(t, restoreFailure)}
            showIcon
          />
        )}
        {purgeOpen && (
          <Modal
            open
            title={t("inspectionWork.materials.purgeTitle")}
            okText={t("inspectionWork.materials.purgeConfirm")}
            cancelText={t("inspectionWork.materials.purgeCancel")}
            okButtonProps={{ danger: true, autoInsertSpace: false }}
            cancelButtonProps={{ autoInsertSpace: false }}
            confirmLoading={purging}
            onOk={() => void purge()}
            onCancel={() => {
              setPurgeOpen(false);
              setPurgeFailure(null);
            }}
          >
            <p>{t("inspectionWork.materials.purgeMessage", { name: record.display_name })}</p>
            {purgeFailure !== null && (
              <Alert
                type="error"
                message={t("inspectionWork.materials.purgeFailed")}
                description={translateApiError(t, purgeFailure)}
                showIcon
              />
            )}
          </Modal>
        )}
      </div>
    </li>
  );
}

function InactiveMaterialSource({
  projectPath,
  testItemId,
  currentTarget,
  sourceTarget,
  locked,
  onCopied,
}: {
  projectPath: string;
  testItemId: string;
  currentTarget: InspectionWorkTarget;
  sourceTarget: InspectionWorkTarget;
  locked: boolean;
  onCopied: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [copying, setCopying] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const query = useQuery({
    queryKey: ["inspection-materials-inactive", projectPath, testItemId, sourceTarget],
    queryFn: () => fetchInspectionMaterials(projectPath, testItemId, sourceTarget, true),
    retry: false,
    // A job that was already in flight when the mode switched still finishes
    // into this disabled work; keep the list current without a manual reload.
    refetchInterval: 5000,
  });
  const records = query.data === undefined ? [] : [...query.data.photos, ...query.data.files];

  async function copy(record: InspectionMaterialRecord): Promise<void> {
    if (locked || copying !== null) return;
    setCopying(record.material_id);
    setFailure(null);
    try {
      await copyInspectionMaterial({
        path: projectPath,
        test_item_id: testItemId,
        source_target: sourceTarget,
        destination_target: currentTarget,
        material_id: record.material_id,
      });
      await queryClient.invalidateQueries({
        queryKey: ["inspection-materials", projectPath, testItemId, currentTarget],
      });
      onCopied();
    } catch (error) {
      setFailure(error);
    } finally {
      setCopying(null);
    }
  }

  return (
    <div className="inspection-materials__inactive-source">
      <h4>
        {`${t(`inspectionWork.targets.${sourceTarget}`)}${t(
          "inspectionWork.materials.inactiveSuffix",
        )}`}
      </h4>
      {query.isError && (
        <Alert
          type="error"
          message={t("inspectionWork.materials.loadFailed")}
          description={translateApiError(t, query.error)}
          showIcon
        />
      )}
      {query.isSuccess && records.length === 0 && (
        <p>{t("inspectionWork.materials.inactiveEmpty")}</p>
      )}
      {records.length > 0 && (
        <ul
          className="inspection-material-list"
          aria-label={t("inspectionWork.materials.inactiveListLabel", {
            target: t(`inspectionWork.targets.${sourceTarget}`),
          })}
        >
          {records.map((record) => (
            <li key={record.material_id}>
              <span title={record.display_name}>{record.display_name}</span>
              <span title={record.original_filename}>{record.original_filename}</span>
              <Button
                size="small"
                disabled={locked}
                loading={copying === record.material_id}
                aria-label={t("inspectionWork.materials.inactiveCopyAction", {
                  name: record.display_name,
                })}
                onClick={() => void copy(record)}
              >
                {t("inspectionWork.materials.inactiveCopy")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failure !== null && (
        <Alert
          type="error"
          message={t("inspectionWork.materials.inactiveCopyFailed")}
          description={translateApiError(t, failure)}
          showIcon
        />
      )}
    </div>
  );
}

export function ProjectInspectionWorkMaterials({
  projectPath,
  testItemId,
  target,
  copyTargets = [],
  inactiveTargets = [],
  locked = false,
}: MaterialsProps & { copyTargets?: InspectionWorkTarget[] }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = ["inspection-materials", projectPath, testItemId, target];
  const destination = `${projectPath}|${testItemId}|${target}`;
  const [scanned, setScanned] = useState<string | null>(null);
  const [scanError, setScanError] = useState<unknown>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [materialFilter, setMaterialFilter] = useState<MaterialFilter>("all");
  const [category, setCategory] = useState<Category>("photos");
  const [viewedMaterialId, setViewedMaterialId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [inactiveOpen, setInactiveOpen] = useState(false);
  const uploads = useMaterialUploads(projectPath);
  const allJobs = useMaterialUploadJobs(uploads);
  const queue = allJobs.filter((job) => job.testItemId === testItemId && job.target === target);
  const abortRef = useRef<AbortController>(new AbortController());
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const materialsQuery = useQuery({
    queryKey,
    queryFn: () => fetchInspectionMaterials(projectPath, testItemId, target),
    retry: false,
    enabled: scanned === destination,
  });

  // A committed photo is usable while its thumbnail or display copy is still
  // being made. Keep checking until every processing derivative settles so the
  // row does not stay on 處理中 forever.
  const derivedProcessing =
    (materialsQuery.data?.photos ?? []).some((record) => record.derived_status === "processing") ||
    (materialsQuery.data?.files ?? []).some((record) => record.derived_status === "processing");
  useEffect(() => {
    if (!derivedProcessing) return;
    const timer = window.setInterval(() => {
      void queryClient.invalidateQueries({
        queryKey: ["inspection-materials", projectPath, testItemId, target],
      });
    }, DERIVED_POLL_MS);
    return () => window.clearInterval(timer);
  }, [derivedProcessing, projectPath, testItemId, target, queryClient]);

  const trashQueryKey = ["inspection-material-trash", projectPath, testItemId, target];
  const trashQuery = useQuery({
    queryKey: trashQueryKey,
    queryFn: () => fetchInspectionMaterialTrash(projectPath, testItemId, target),
    retry: false,
    enabled: scanned === destination,
  });

  // Adjust the scan state as soon as the destination changes; the shared
  // upload queue is not reset because it belongs to the project, not the panel.
  const [previousDestination, setPreviousDestination] = useState(destination);
  if (previousDestination !== destination) {
    setPreviousDestination(destination);
    setScanError(null);
    setRefreshing(false);
    setMaterialFilter("all");
    setViewedMaterialId(null);
    setDragActive(false);
    dragDepthRef.current = 0;
  }

  /** One scan per opened material area; the plain list read follows it. */
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    let cancelled = false;
    void runScan(controller).then((settled) => {
      if (!cancelled && settled) {
        setScanned(destination);
      }
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destination]);

  async function runScan(controller: AbortController): Promise<boolean> {
    try {
      const list = await scanInspectionMaterials(
        { path: projectPath, test_item_id: testItemId, target },
        { signal: controller.signal },
      );
      if (abortRef.current !== controller) return false;
      queryClient.setQueryData<InspectionMaterialListResponse>(queryKey, list);
      setScanError(null);
      return true;
    } catch (error) {
      if (abortRef.current !== controller || isAbortError(error)) return false;
      setScanError(error);
      return true;
    }
  }

  async function refresh(): Promise<void> {
    const controller = abortRef.current;
    setRefreshing(true);
    await runScan(controller);
    if (abortRef.current === controller) {
      setRefreshing(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    enqueueFiles(files);
  }

  function enqueueFiles(files: File[]): void {
    if (locked || files.length === 0) return;
    uploads.enqueue({ testItemId, target }, files);
  }

  /** Only operating-system file drags are uploads; internal photo drags carry
   * the figure-group MIME type and must keep their own drop behaviour. */
  function isFileDrag(event: ReactDragEvent<HTMLElement>): boolean {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  function handleDragEnter(event: ReactDragEvent<HTMLElement>): void {
    if (locked || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleDragOver(event: ReactDragEvent<HTMLElement>): void {
    if (locked || !isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(): void {
    // Some browsers clear the transfer types before dragleave, so release the
    // hint whenever a tracked drag leaves a child instead of re-checking files.
    if (dragDepthRef.current === 0) return;
    dragDepthRef.current -= 1;
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  }

  function handleDrop(event: ReactDragEvent<HTMLElement>): void {
    if (locked || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    enqueueFiles(Array.from(event.dataTransfer.files));
  }

  function retryItem(key: string): void {
    uploads.retry(key);
  }

  /** 失敗、完成或取消的項目都可以關掉，不必一直留在角落。 */
  function dismissItem(key: string): void {
    uploads.dismiss(key);
  }

  function handleUpdated(updated: InspectionMaterialRecord): void {
    queryClient.setQueryData<InspectionMaterialListResponse>(queryKey, (current) =>
      current === undefined ? current : replaceRecord(current, updated),
    );
  }

  function handleRemoved(): void {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: trashQueryKey });
  }

  function handleCopied(): void {
    void queryClient.invalidateQueries({ queryKey });
  }

  function refreshTrash(): void {
    void queryClient.invalidateQueries({ queryKey: trashQueryKey });
    void queryClient.invalidateQueries({ queryKey });
  }

  /** Walk the viewer through the filtered photo list without wrapping. */
  function stepViewed(delta: -1 | 1): void {
    if (viewedIndex < 0) return;
    const next = photos[viewedIndex + delta];
    if (next !== undefined) {
      setViewedMaterialId(next.material_id);
    }
  }

  const allPhotos = materialsQuery.data?.photos ?? [];
  const allFiles = materialsQuery.data?.files ?? [];
  // Photos only: usage filters follow the row badge, and 缺檔 covers both
  // unconfirmed and confirmed loss, told apart by the row tags.
  const photos = allPhotos.filter((record) => {
    if (materialFilter === "used") return record.used;
    if (materialFilter === "unused") return !record.used;
    if (materialFilter === "missing") return record.presence !== "normal";
    return true;
  });
  const viewedIndex =
    viewedMaterialId === null
      ? -1
      : photos.findIndex((record) => record.material_id === viewedMaterialId);
  const viewedRecord = viewedIndex >= 0 ? (photos[viewedIndex] ?? null) : null;
  const photosEmptyKey =
    allPhotos.length === 0
      ? "inspectionWork.materials.photosEmpty"
      : "inspectionWork.materials.photosFilterEmpty";
  const filesEmptyKey = "inspectionWork.materials.filesEmpty";

  const trashItems = trashQuery.data?.items ?? [];
  const trashGroups = groupTrashItems(trashItems);

  const listViews = {
    photos: {
      records: photos,
      emptyKey: photosEmptyKey,
      listLabel: "inspectionWork.materials.photosTitle",
    },
    files: {
      records: allFiles,
      emptyKey: filesEmptyKey,
      listLabel: "inspectionWork.materials.filesTitle",
    },
  } as const;
  const visible = listViews[category === "photos" ? "photos" : "files"];
  const visibleRecords = visible.records;
  const visibleEmptyKey = visible.emptyKey;
  const visibleListLabel = visible.listLabel;
  const categories = [
    {
      value: "photos" as const,
      labelKey: "inspectionWork.materials.categoryPhotos",
      count: allPhotos.length,
    },
    {
      value: "files" as const,
      labelKey: "inspectionWork.materials.categoryFiles",
      count: allFiles.length,
    },
    {
      value: "trash" as const,
      labelKey: "inspectionWork.materials.categoryTrash",
      count: trashItems.length,
    },
  ];

  return (
    <section
      aria-label={t("inspectionWork.materials.sectionLabel")}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {locked && <p>{t("inspectionWork.materials.locked")}</p>}
      <div className="inspection-materials">
        <nav
          className="inspection-materials__rail"
          aria-label={t("inspectionWork.materials.categoriesLabel")}
        >
          {categories.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={category === option.value}
              onClick={() => setCategory(option.value)}
            >
              <span>{t(option.labelKey)}</span>
              <span className="inspection-materials__rail-count">{option.count}</span>
            </button>
          ))}
        </nav>
        <div className="inspection-materials__main">
          <div className="inspection-materials__toolbar">
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => handleFileChange(event)}
            />
            <Button
              type="text"
              disabled={locked}
              icon={<UploadOutlined />}
              aria-label={t("inspectionWork.materials.upload")}
              title={t("inspectionWork.materials.upload")}
              onClick={() => inputRef.current?.click()}
            />
            {category === "photos" && materialsQuery.isSuccess && (
              <Radio.Group
                value={materialFilter}
                onChange={(event) => setMaterialFilter(event.target.value as MaterialFilter)}
                optionType="button"
                aria-label={t("inspectionWork.materials.filterLabel")}
                options={[
                  { value: "all", label: t("inspectionWork.materials.filterAll") },
                  { value: "used", label: t("inspectionWork.materials.filterUsed") },
                  { value: "unused", label: t("inspectionWork.materials.filterUnused") },
                  { value: "missing", label: t("inspectionWork.materials.filterMissing") },
                ]}
              />
            )}
            {category !== "trash" && (
              <Button
                type="text"
                loading={refreshing}
                icon={<ReloadOutlined />}
                aria-label={t("inspectionWork.materials.refresh")}
                title={t("inspectionWork.materials.refresh")}
                onClick={() => void refresh()}
              />
            )}
            {inactiveTargets.length > 0 && (
              <Button
                type="text"
                aria-label={t("inspectionWork.materials.inactiveOpen", {
                  count: inactiveTargets.length,
                })}
                onClick={() => setInactiveOpen(true)}
              >
                {t("inspectionWork.materials.inactiveOpen", {
                  count: inactiveTargets.length,
                })}
              </Button>
            )}
          </div>
          {scanError !== null && (
            <Alert
              type="error"
              message={t("inspectionWork.materials.scanFailed")}
              description={translateApiError(t, scanError)}
              showIcon
            />
          )}
          {queue.length > 0 && (
            <ul
              className="inspection-materials__queue"
              aria-label={t("inspectionWork.materials.queueLabel")}
            >
              {queue.map((item) => (
                <li key={item.key}>
                  <span className="inspection-materials__queue-name" title={item.file.name}>
                    {item.file.name}
                  </span>
                  {item.phase === "waiting" && (
                    <span>{t("inspectionWork.materials.queueWaiting")}</span>
                  )}
                  {item.phase === "uploading" && (
                    <span className="inspection-materials__queue-progress">
                      <Progress
                        percent={item.percent}
                        size="small"
                        showInfo={false}
                        aria-label={t("inspectionWork.materials.uploading", {
                          value: item.percent,
                        })}
                      />
                      <span>
                        {t("inspectionWork.materials.uploading", { value: item.percent })}
                      </span>
                    </span>
                  )}
                  {item.phase === "verifying" && (
                    <span>{t("inspectionWork.materials.uploadVerifying")}</span>
                  )}
                  {item.phase === "paused" && (
                    <span>{t("inspectionWork.materials.uploadPaused")}</span>
                  )}
                  {item.phase === "completed" && (
                    <span>{t("inspectionWork.materials.uploadCompleted")}</span>
                  )}
                  {item.phase === "cancelled" && (
                    <span>{t("inspectionWork.materials.uploadCancelled")}</span>
                  )}
                  {item.phase === "failed" && (
                    <span className="inspection-materials__queue-failed">
                      <span>{translateApiError(t, item.error)}</span>
                      <Button size="small" onClick={() => retryItem(item.key)}>
                        {t("inspectionWork.materials.retryUpload")}
                      </Button>
                    </span>
                  )}
                  <span className="inspection-materials__queue-actions">
                    {(item.phase === "waiting" || item.phase === "uploading") && (
                      <Button
                        size="small"
                        type="text"
                        icon={<PauseOutlined />}
                        aria-label={t("inspectionWork.materials.pauseUpload")}
                        title={t("inspectionWork.materials.pauseUpload")}
                        onClick={() => uploads.pause(item.key)}
                      />
                    )}
                    {item.phase === "paused" && (
                      <Button
                        size="small"
                        type="text"
                        icon={<CaretRightOutlined />}
                        aria-label={t("inspectionWork.materials.resumeUpload")}
                        title={t("inspectionWork.materials.resumeUpload")}
                        onClick={() => uploads.resume(item.key)}
                      />
                    )}
                    {item.phase !== "verifying" &&
                      item.phase !== "completed" &&
                      item.phase !== "cancelled" && (
                        <Button
                          size="small"
                          type="text"
                          icon={<StopOutlined />}
                          aria-label={t("inspectionWork.materials.cancelUpload")}
                          title={t("inspectionWork.materials.cancelUpload")}
                          onClick={() => uploads.cancel(item.key)}
                        />
                      )}
                    {(item.phase === "failed" ||
                      item.phase === "completed" ||
                      item.phase === "cancelled") && (
                      <Button
                        size="small"
                        type="text"
                        icon={<CloseOutlined />}
                        aria-label={t("inspectionWork.materials.dismissUpload")}
                        title={t("inspectionWork.materials.dismissUpload")}
                        onClick={() => dismissItem(item.key)}
                      />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {materialsQuery.isError && (
            <Alert
              type="error"
              message={t("inspectionWork.materials.loadFailed")}
              description={translateApiError(t, materialsQuery.error)}
              showIcon
            />
          )}
          {category !== "trash" && materialsQuery.isSuccess && (
            <>
              {visibleRecords.length === 0 && <p>{t(visibleEmptyKey)}</p>}
              <ul className="inspection-material-list" aria-label={t(visibleListLabel)}>
                {visibleRecords.map((record) => (
                  <MaterialRow
                    key={record.material_id}
                    projectPath={projectPath}
                    testItemId={testItemId}
                    target={target}
                    locked={locked}
                    record={record}
                    onUpdated={handleUpdated}
                    onRemoved={handleRemoved}
                    onView={(viewed) => setViewedMaterialId(viewed.material_id)}
                    copyTargets={copyTargets}
                    onCopied={handleCopied}
                  />
                ))}
              </ul>
            </>
          )}
          {category === "trash" && (
            <div className="inspection-materials__trash">
              {trashQuery.isError && (
                <Alert
                  type="error"
                  message={t("inspectionWork.materials.loadTrashFailed")}
                  description={translateApiError(t, trashQuery.error)}
                  showIcon
                />
              )}
              {trashQuery.isSuccess && (
                <div>
                  {trashItems.length === 0 && <p>{t("inspectionWork.materials.trashEmpty")}</p>}
                  {trashGroups.map((group) => (
                    <div key={group.date}>
                      <h5>{group.date}</h5>
                      <ul
                        className="inspection-material-list"
                        aria-label={t("inspectionWork.materials.trashDateListLabel", {
                          value: group.date,
                        })}
                      >
                        {group.items.map((record) => (
                          <TrashRow
                            key={record.material_id}
                            projectPath={projectPath}
                            testItemId={testItemId}
                            target={target}
                            locked={locked}
                            record={record}
                            onRestored={refreshTrash}
                            onPurged={refreshTrash}
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {inactiveOpen && inactiveTargets.length > 0 && (
            <Modal
              open={inactiveOpen}
              title={t("inspectionWork.materials.inactiveTitle")}
              footer={null}
              width={640}
              onCancel={() => setInactiveOpen(false)}
            >
              <p>{t("inspectionWork.materials.inactiveHint")}</p>
              {inactiveTargets.map((inactiveTarget) => (
                <InactiveMaterialSource
                  key={inactiveTarget}
                  projectPath={projectPath}
                  testItemId={testItemId}
                  currentTarget={target}
                  sourceTarget={inactiveTarget}
                  locked={locked}
                  onCopied={handleCopied}
                />
              ))}
            </Modal>
          )}
        </div>
        {dragActive && (
          <div className="inspection-materials__drop-hint" role="status">
            <p>{t("inspectionWork.materials.dropHint")}</p>
            <span>{t("inspectionWork.materials.dropHintDetail")}</span>
          </div>
        )}
      </div>
      {viewedRecord !== null && (
        <InspectionMaterialViewer
          key={viewedRecord.material_id}
          projectPath={projectPath}
          testItemId={testItemId}
          target={target}
          record={viewedRecord}
          position={viewedIndex + 1}
          total={photos.length}
          onPrevious={() => stepViewed(-1)}
          onNext={() => stepViewed(1)}
          onClose={() => setViewedMaterialId(null)}
        />
      )}
    </section>
  );
}
