import { Button, Dropdown, Popover, Tag } from "antd";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";

import { managementWorkspaces } from "../workspaces";
import { ExternalUploadQr } from "./ExternalUploadQr";
import { PROJECT_SECTIONS, type ProjectSection } from "./projectSections";

export type ProjectSaveState = "saved" | "saving" | "unsaved" | "failed";

/** DOM slots App renders inside the single-row project header (ticket 35). */
export type ProjectHeaderSlots = {
  context: HTMLElement | null;
  nav: HTMLElement | null;
  actions: HTMLElement | null;
};

type ProjectModeHeaderProps = {
  projectId: string;
  projectPath: string;
  projectName: string;
  standardLabel: string;
  section: ProjectSection;
  onSectionChange: (section: ProjectSection) => void;
  saveState: ProjectSaveState;
  saveMessages: string[];
  /** App 提供的頁首插槽；沒有 App 時（測試、載入狀態）改為就地渲染。 */
  slots?: ProjectHeaderSlots | null;
};

/**
  Project half of the single-row `app-header`: project identity with a copyable
  summary popover, the four project entries, save state, external upload and
  system management (ticket 35). Renders into App's header slots through
  portals so the header stays one row owned by App; without App (unit tests,
  loading states) the same markup renders inline.
*/
export function ProjectModeHeader({
  projectId,
  projectPath,
  projectName,
  standardLabel,
  section,
  onSectionChange,
  saveState,
  saveMessages,
  slots,
}: ProjectModeHeaderProps) {
  const { t } = useTranslation();
  const contextSlot = slots?.context ?? null;
  const navSlot = slots?.nav ?? null;
  const actionsSlot = slots?.actions ?? null;
  // 窄寬度時「外部上傳」收進「更多」，兩個入口共用同一個 QR 對話框。
  const [qrOpen, setQrOpen] = useState(false);
  // 摘要複製要有同範圍回饋：成功換成「已複製」，失敗在 popover 內顯示錯誤。
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [copyFailure, setCopyFailure] = useState(false);

  async function copyFact(label: string, value: string): Promise<void> {
    setCopyFailure(false);
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      window.setTimeout(() => {
        setCopiedLabel((current) => (current === label ? null : current));
      }, 2000);
    } catch {
      setCopyFailure(true);
    }
  }

  const facts: Array<{ label: string; value: string }> = [
    { label: t("projectWorkspace.projectId"), value: projectId },
    { label: t("projectWorkspace.path"), value: projectPath },
    { label: t("projectWorkspace.standard"), value: standardLabel },
  ];

  const summary = (
    <div className="project-summary">
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd title={fact.value}>{fact.value}</dd>
          <Button
            size="small"
            type="text"
            aria-label={`${t("projectWorkspace.summaryCopy")}：${fact.label}`}
            onClick={() => void copyFact(fact.label, fact.value)}
          >
            {copiedLabel === fact.label
              ? t("projectWorkspace.summaryCopied")
              : t("projectWorkspace.summaryCopy")}
          </Button>
        </div>
      ))}
      {copyFailure && (
        <p className="project-summary-error" role="alert">
          {t("projectWorkspace.summaryCopyFailed")}
        </p>
      )}
    </div>
  );

  const context = (
    <Popover
      placement="bottomLeft"
      trigger="click"
      title={t("projectWorkspace.summaryTitle")}
      content={summary}
    >
      <button type="button" className="project-context">
        <span>{t("projectWorkspace.projectLabel")}</span>
        <strong>{projectName}</strong>
      </button>
    </Popover>
  );

  const sectionItems = PROJECT_SECTIONS.map((entry) => ({
    key: entry,
    label: t(`projectWorkspace.mainNav.sections.${entry}`),
  }));
  const activeLabel = t(`projectWorkspace.mainNav.sections.${section}`);

  const nav = (
    <>
      <nav className="app-project-navigation" aria-label={t("projectWorkspace.mainNav.label")}>
        {PROJECT_SECTIONS.map((entry) => {
          const active = entry === section;
          return (
            <button
              key={entry}
              type="button"
              aria-current={active ? "page" : undefined}
              className={`app-project-navigation-link${active ? " is-active" : ""}`}
              onClick={() => onSectionChange(entry)}
            >
              {t(`projectWorkspace.mainNav.sections.${entry}`)}
            </button>
          );
        })}
      </nav>
      <Dropdown
        trigger={["click"]}
        menu={{
          items: sectionItems,
          selectedKeys: [section],
          onClick: ({ key }) => onSectionChange(key as ProjectSection),
        }}
      >
        <Button className="app-workspace-trigger" autoInsertSpace={false}>
          {activeLabel}
        </Button>
      </Dropdown>
    </>
  );

  const systemItems = managementWorkspaces.map((workspace) => ({
    key: workspace.path,
    label: <Link to={workspace.path}>{t(workspace.key)}</Link>,
  }));

  const actions = (
    <>
      <Tag
        className="app-header-save"
        color={
          saveState === "saved"
            ? "success"
            : saveState === "failed"
              ? "error"
              : saveState === "saving"
                ? "processing"
                : "warning"
        }
      >
        {t(`projectWorkspace.${saveState}`)}
      </Tag>
      {saveMessages.map((message) => (
        <span className="app-header-message" key={message}>
          {message}
        </span>
      ))}
      <div className="app-header-upload">
        <ExternalUploadQr projectPath={projectPath} open={qrOpen} onOpenChange={setQrOpen} />
      </div>
      <Dropdown trigger={["click"]} menu={{ items: systemItems }}>
        <Button className="app-header-management">{t("app.systemManagement")}</Button>
      </Dropdown>
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            {
              key: "upload",
              label: t("projectWorkspace.qrUpload.open"),
            },
            { type: "divider" as const },
            ...systemItems,
          ],
          onClick: ({ key }) => {
            if (key === "upload") setQrOpen(true);
          },
        }}
      >
        <Button className="app-header-more" autoInsertSpace={false}>
          {t("projectWorkspace.headerMore")}
        </Button>
      </Dropdown>
    </>
  );

  return (
    <>
      {contextSlot === null ? context : createPortal(context, contextSlot)}
      {navSlot === null ? nav : createPortal(nav, navSlot)}
      {actionsSlot === null ? actions : createPortal(actions, actionsSlot)}
    </>
  );
}
