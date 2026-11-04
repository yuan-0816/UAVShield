export interface ScanIssueControlInfo {
  nearby_text?: string | null;
  title?: string | null;
}

export interface ScanIssueLike {
  kind: string;
  tag?: string | null;
  detail?: Record<string, string>;
  controls?: ScanIssueControlInfo[];
}

export const CONTROL_TYPE_I18N_KEYS: Record<string, string> = {
  plain_text: "declarationTemplate.typePlainText",
  rich_text: "declarationTemplate.typeRichText",
  picture: "declarationTemplate.typePicture",
  combo_box: "declarationTemplate.typeComboBox",
  drop_down: "declarationTemplate.typeDropDown",
  date: "declarationTemplate.typeDate",
  checkbox: "declarationTemplate.typeCheckbox",
  doc_part_list: "declarationTemplate.typeDocPartList",
  mixed: "declarationTemplate.typeMixed",
};

export function controlTypeKey(controlType: string | null): string {
  if (controlType === null || controlType === undefined) {
    return "declarationTemplate.noControl";
  }
  return CONTROL_TYPE_I18N_KEYS[controlType] ?? "declarationTemplate.noControl";
}

export const SCAN_ISSUE_I18N_KEYS = {
  missing: "declarationTemplate.issueMissing",
  count_mismatch: "declarationTemplate.issueCountMismatch",
  blank_tag: "declarationTemplate.issueBlankTag",
  unknown_tag: "declarationTemplate.issueUnknownTag",
  historical_tag: "declarationTemplate.issueHistoricalTag",
  historical_tag_unknown: "declarationTemplate.issueHistoricalTagUnknown",
  deactivated_tag: "declarationTemplate.issueDeactivatedTag",
  unsupported_field_type: "declarationTemplate.issueUnsupportedFieldType",
  type_mismatch: "declarationTemplate.issueTypeMismatch",
  invalid_date: "declarationTemplate.issueInvalidDate",
  unsupported_control_type: "declarationTemplate.issueUnsupportedControlType",
  nested_control: "declarationTemplate.issueNestedControl",
  actual_value: "declarationTemplate.issueActualValue",
  unknown: "declarationTemplate.issueUnknown",
} as const;

type TFn = (key: string, params?: Record<string, string>) => string;

export function scanIssueText(t: TFn, issue: ScanIssueLike): string {
  const detail = issue.detail ?? {};
  const count = detail.count ?? "?";
  switch (issue.kind) {
    case "missing":
      return t(SCAN_ISSUE_I18N_KEYS.missing);
    case "count_mismatch":
      return t(SCAN_ISSUE_I18N_KEYS.count_mismatch, { actual: detail.actual ?? "?" });
    case "blank_tag":
      return t(SCAN_ISSUE_I18N_KEYS.blank_tag, { count });
    case "unknown_tag":
      return t(SCAN_ISSUE_I18N_KEYS.unknown_tag, { count });
    case "historical_tag":
      return detail.current_tag !== undefined && detail.current_tag !== ""
        ? t(SCAN_ISSUE_I18N_KEYS.historical_tag, { currentTag: detail.current_tag, count })
        : t(SCAN_ISSUE_I18N_KEYS.historical_tag_unknown, { count });
    case "deactivated_tag":
      return t(SCAN_ISSUE_I18N_KEYS.deactivated_tag, { count });
    case "unsupported_field_type":
      return t(SCAN_ISSUE_I18N_KEYS.unsupported_field_type, { count });
    case "type_mismatch":
      return t(SCAN_ISSUE_I18N_KEYS.type_mismatch);
    case "invalid_date":
      return t(SCAN_ISSUE_I18N_KEYS.invalid_date);
    case "unsupported_control_type":
      return t(SCAN_ISSUE_I18N_KEYS.unsupported_control_type);
    case "nested_control":
      return t(SCAN_ISSUE_I18N_KEYS.nested_control);
    case "actual_value":
      return t(SCAN_ISSUE_I18N_KEYS.actual_value);
    default:
      return t(SCAN_ISSUE_I18N_KEYS.unknown, { kind: issue.kind });
  }
}
