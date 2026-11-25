import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import "../i18n";
import { InspectionWorkbenchPrototype } from "./InspectionWorkbenchPrototype";

function renderPrototype() {
  return render(
    <MemoryRouter initialEntries={["/projects/workspace?prototype=inspection&variant=A"]}>
      <InspectionWorkbenchPrototype />
    </MemoryRouter>,
  );
}

describe("整合版檢測工作台 Prototype", () => {
  it("只使用單列專案模式頁首並將四個專案入口放入其中", () => {
    const { container } = renderPrototype();

    const header = container.querySelector<HTMLElement>(".prototype-app-header");
    expect(header).not.toBeNull();
    if (header === null) throw new Error("找不到專案模式頁首");
    expect(within(header).getByRole("button", { name: "UAVShield" })).toBeInTheDocument();
    expect(within(header).getByText("智飛高階檢測")).toBeInTheDocument();
    expect(within(header).getByText("已儲存")).toBeInTheDocument();

    const navigation = within(header).getByRole("navigation", { name: "專案主導覽" });
    expect(within(navigation).getByRole("button", { name: "專案總覽" })).toBeInTheDocument();
    expect(within(navigation).getByRole("button", { name: "專案資訊" })).toBeInTheDocument();
    expect(within(navigation).getByRole("button", { name: "檢測工具" })).toBeInTheDocument();
    expect(within(navigation).getByRole("button", { name: /檢測作業/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "檢測作業版面 Prototype" }),
    ).not.toBeInTheDocument();
  });

  it("素材與工具預設開啟且兩側面板可由作業操作列切換", async () => {
    const user = userEvent.setup();
    const { container } = renderPrototype();
    const navigation = screen.getByRole("navigation", { name: "專案主導覽" });

    await user.click(within(navigation).getByRole("button", { name: /檢測作業/ }));

    const workbench = container.querySelector(".workbench-layout-a");
    expect(workbench).not.toBeNull();
    expect(workbench).not.toHaveClass("is-material-panel-closed");
    expect(workbench).not.toHaveClass("is-item-navigation-closed");
    expect(screen.getByText("本作業使用工具")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "素材與工具" }));
    expect(workbench).toHaveClass("is-material-panel-closed");

    await user.click(screen.getByRole("button", { name: "測項導覽" }));
    expect(workbench).toHaveClass("is-item-navigation-closed");
  });
});
