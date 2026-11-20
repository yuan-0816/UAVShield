import { useTranslation } from "react-i18next";

const SECTION_ORDER = ["overview", "info", "tools", "inspection"] as const;

export type ProjectSection = (typeof SECTION_ORDER)[number];

type ProjectMainNavProps = {
  section: ProjectSection;
  collapsed: boolean;
  onSectionChange: (section: ProjectSection) => void;
  onCollapsedChange: (collapsed: boolean) => void;
};

export function ProjectMainNav({
  section,
  collapsed,
  onSectionChange,
  onCollapsedChange,
}: ProjectMainNavProps) {
  const { t } = useTranslation();

  return (
    <nav
      aria-label={t("projectWorkspace.mainNav.label")}
      className={collapsed ? "project-nav project-nav-collapsed" : "project-nav"}
    >
      <ul className="project-nav-items">
        {SECTION_ORDER.map((item) => (
          <li key={item}>
            <button
              type="button"
              className="project-nav-item"
              aria-current={section === item ? "page" : undefined}
              aria-label={t(`projectWorkspace.mainNav.sections.${item}`)}
              onClick={() => onSectionChange(item)}
            >
              {collapsed
                ? t(`projectWorkspace.mainNav.short.${item}`)
                : t(`projectWorkspace.mainNav.sections.${item}`)}
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="project-nav-toggle"
        aria-expanded={!collapsed}
        aria-label={
          collapsed ? t("projectWorkspace.mainNav.expand") : t("projectWorkspace.mainNav.collapse")
        }
        title={
          collapsed ? t("projectWorkspace.mainNav.expand") : t("projectWorkspace.mainNav.collapse")
        }
        onClick={() => onCollapsedChange(!collapsed)}
      >
        <svg
          className="project-nav-toggle-icon"
          viewBox="0 0 16 16"
          width="16"
          height="16"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d={collapsed ? "M6 3l5 5-5 5" : "M10 3L5 8l5 5"}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </nav>
  );
}
