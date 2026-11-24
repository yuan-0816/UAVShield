/** The four project entries shown in the single-row project header.

  Currently only ProjectModeHeader renders from this list; the workspace page's
  section branches and the overview screen still name their sections inline.
  Keeping the list outside the component lets the header's order be read and
  tested without rendering it. */
export const PROJECT_SECTIONS = ["overview", "info", "tools", "inspection"] as const;

export type ProjectSection = (typeof PROJECT_SECTIONS)[number];
