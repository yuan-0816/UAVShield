/** The four project entries shown in the single-row project header.

  Kept outside any component so the header, the workspace page and the overview
  screen share one ordering instead of repeating the section list. */
export const PROJECT_SECTIONS = ["overview", "info", "tools", "inspection"] as const;

export type ProjectSection = (typeof PROJECT_SECTIONS)[number];
