import { Tag } from "antd";
import { useTranslation } from "react-i18next";

import { scanIssueText, type ScanIssueLike } from "./scanIssues";

export function ScanIssueItem({
  issue,
  tone = "error",
}: {
  issue: ScanIssueLike;
  tone?: "error" | "warning";
}) {
  const { t } = useTranslation();
  const blankControls = issue.kind === "blank_tag" ? (issue.controls ?? []) : [];
  return (
    <li>
      <Tag color={tone}>{scanIssueText(t, issue)}</Tag>
      {issue.tag !== null && issue.tag !== undefined && <span>{issue.tag}</span>}
      {blankControls.length > 0 && (
        <ul>
          {blankControls.map((control, index) => {
            const nearby =
              control.nearby_text !== null &&
              control.nearby_text !== undefined &&
              control.nearby_text.trim() !== ""
                ? control.nearby_text
                : null;
            const title =
              control.title !== null && control.title !== undefined && control.title.trim() !== ""
                ? control.title
                : null;
            if (nearby === null && title === null) {
              return null;
            }
            return (
              <li key={`${index}-${nearby ?? ""}-${title ?? ""}`}>
                {nearby !== null && (
                  <div>{t("declarationTemplate.issueBlankNearby", { text: nearby })}</div>
                )}
                {title !== null && <div>{t("declarationTemplate.issueBlankTitle", { title })}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
