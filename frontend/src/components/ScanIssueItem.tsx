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
  return (
    <li>
      <Tag color={tone}>{scanIssueText(t, issue)}</Tag>
      {issue.tag !== null && issue.tag !== undefined && <span>{issue.tag}</span>}
    </li>
  );
}
