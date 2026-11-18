import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { StandardTestItem } from "../api/standards";
import type { InspectionTool } from "../api/tools";
import { TestItemPanel } from "./StandardEditorPanels";

const tools: InspectionTool[] = [
  { tool_id: "t-active", name: "Wireshark", active: true, versions: ["4.4.5"] },
  { tool_id: "t-linked", name: "Nmap", active: false, versions: ["7.95"] },
  { tool_id: "t-off", name: "Burp Suite", active: false, versions: ["2026.1"] },
];

function itemWithLinks(toolSourceIds: string[]): StandardTestItem {
  return {
    test_item_id: "6.1.1",
    name: "測項",
    targets: ["UAV"],
    purpose: "目的",
    method: "方法",
    criteria: ["條件"],
    criteria_logic: "AND",
    tool_source_ids: toolSourceIds,
  };
}

function renderPanel(overrides: {
  mode?: "draft" | "view";
  item?: StandardTestItem;
  onToolIdsChange?: (values: (string | number | boolean)[]) => void;
}) {
  const noop = vi.fn();
  return render(
    <TestItemPanel
      item={overrides.item ?? itemWithLinks(["t-linked"])}
      index={0}
      itemCount={1}
      saving={false}
      mode={overrides.mode ?? "draft"}
      tools={tools}
      fieldError={() => null}
      fieldInvalid={() => false}
      onChange={noop}
      onTargetsChange={noop}
      onToolIdsChange={overrides.onToolIdsChange ?? noop}
      onLogicChange={noop}
      onCriterionChange={noop}
      onAddCriterion={noop}
      onRemoveCriterion={noop}
      onMoveCriterion={noop}
      onSave={noop}
      onMove={noop}
      onDelete={noop}
    />,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("測項適用檢測工具", () => {
  it("列出啟用工具並顯示已停用的既有關聯、隱藏未關聯的停用工具", () => {
    renderPanel({});

    expect(screen.getByRole("checkbox", { name: "Wireshark" })).toBeInTheDocument();
    const linked = screen.getByRole("checkbox", { name: "Nmap（已停用）" });
    expect(linked).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Burp Suite" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Nmap（已停用）" })).toBeInTheDocument();
    expect(screen.getByText(/建立專案時依此關聯保存工具快照/)).toBeInTheDocument();
  });

  it("勾選工具時以工具來源 ID 通知上層更新", async () => {
    const onToolIdsChange = vi.fn();
    const user = userEvent.setup();
    renderPanel({ onToolIdsChange });

    await user.click(screen.getByRole("checkbox", { name: "Wireshark" }));

    expect(onToolIdsChange).toHaveBeenCalledTimes(1);
    const values = onToolIdsChange.mock.calls[0]?.[0] as (string | number | boolean)[];
    expect(values).toHaveLength(2);
    expect(values).toEqual(expect.arrayContaining(["t-active", "t-linked"]));
  });

  it("檢視模式下停用工具選取但仍然顯示關聯", () => {
    renderPanel({ mode: "view" });

    const linked = screen.getByRole("checkbox", { name: "Nmap（已停用）" });
    expect(linked).toBeDisabled();
    expect(linked).toBeChecked();
    const block = screen.getByText("適用檢測工具").closest("div") as HTMLElement;
    expect(within(block).getAllByRole("checkbox")).toHaveLength(2);
  });
});
