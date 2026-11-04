import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import "../i18n";
import { ScanIssueItem } from "./ScanIssueItem";

describe("ScanIssueItem 空白 Tag 補充資訊", () => {
  it("顯示每個控制項的附近文字與標題", () => {
    render(
      <ScanIssueItem
        issue={{
          kind: "blank_tag",
          tag: null,
          detail: { count: "2" },
          controls: [
            { nearby_text: "委託單位-", title: "漏填一" },
            { nearby_text: "聯絡電話", title: "漏填二" },
          ],
        }}
      />,
    );

    expect(screen.getByText("空白 Tag，控制項 2 個")).toBeInTheDocument();
    expect(screen.getByText("附近文字：委託單位-")).toBeInTheDocument();
    expect(screen.getByText("標題：漏填一")).toBeInTheDocument();
    expect(screen.getByText("附近文字：聯絡電話")).toBeInTheDocument();
    expect(screen.getByText("標題：漏填二")).toBeInTheDocument();
  });

  it("缺漏時省略該部分且全空標題不顯示標題區塊", () => {
    render(
      <ScanIssueItem
        issue={{
          kind: "blank_tag",
          tag: null,
          detail: { count: "2" },
          controls: [
            { nearby_text: null, title: null },
            { nearby_text: "聯絡電話", title: null },
          ],
        }}
      />,
    );

    expect(screen.getByText("附近文字：聯絡電話")).toBeInTheDocument();
    expect(screen.queryByText("無")).not.toBeInTheDocument();
    expect(screen.queryByText(/找不到/)).not.toBeInTheDocument();
    expect(screen.queryByText(/標題：/)).not.toBeInTheDocument();
  });

  it("其他問題種類不受影響", () => {
    render(
      <ScanIssueItem issue={{ kind: "unknown_tag", tag: "UNKNOWN-X", detail: { count: "1" } }} />,
    );

    expect(screen.getByText("未知 Tag，出現 1 次")).toBeInTheDocument();
    expect(screen.getByText("UNKNOWN-X")).toBeInTheDocument();
  });
});
