import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { ProjectInfoCatalog } from "../api/projectInformation";
import { DeclarationTemplateTab } from "./DeclarationTemplateTab";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const catalog: ProjectInfoCatalog = {
  groups: [
    {
      id: "client",
      display_name: "委託方",
      fields: [
        {
          id: "client.name",
          display_name: "客戶名稱",
          field_type: "single_line_text",
          requirement: "optional",
          declaration_tag: "TAG-CLIENT-NAME",
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
        {
          id: "client.date",
          display_name: "檢測日期",
          field_type: "date",
          requirement: "optional",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
      ],
    },
  ],
};

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DeclarationTemplateTab catalog={catalog} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("自我宣告表範本頁籤", () => {
  it("顯示預期製作清單且尚未掃描", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ path: null, exists: false }));
    renderTab();

    expect(await screen.findByText("預期製作清單")).toBeInTheDocument();
    expect(await screen.findByText("客戶名稱")).toBeInTheDocument();
    expect(screen.queryByText("檢測日期")).not.toBeInTheDocument();
    expect(await screen.findByText("尚未選擇範本")).toBeInTheDocument();
    expect(await screen.findByText("尚未掃描")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/declaration-template/selection",
      expect.anything(),
    );
  });

  it("載入已儲存路徑後自動掃描並顯示逐欄結果", async () => {
    const scanBody = {
      path: "C:/docs/template.docx",
      valid: true,
      nested_detected: false,
      rows: [
        {
          field_id: "client.name",
          display_name: "客戶名稱",
          tag: "TAG-CLIENT-NAME",
          expected_count: 1,
          actual_count: 1,
          control_type: "plain_text",
          sync_status: "single",
          text_status: "placeholder",
          status: "valid",
          nearby_text: "委託單位-",
        },
      ],
      issues: [],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(scanBody))
      .mockResolvedValueOnce(jsonResponse(scanBody));
    const user = userEvent.setup();
    renderTab();

    expect(await screen.findByDisplayValue("C:/docs/template.docx")).toBeInTheDocument();
    const row = await screen.findByRole("row", { name: /客戶名稱/ });
    expect(within(row).getAllByText("1")).toHaveLength(2);
    expect(within(row).getByText("純文字")).toBeInTheDocument();
    expect(within(row).getByText("單一")).toBeInTheDocument();
    expect(within(row).getByText("空白")).toBeInTheDocument();
    expect(within(row).getByText("正確")).toBeInTheDocument();
    expect(within(row).getByText("委託單位-")).toBeInTheDocument();
    expect(await screen.findByText("掃描通過")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新掃描" }));
    expect(await screen.findByText("掃描通過")).toBeInTheDocument();
  });

  it("選擇 DOCX 後儲存路徑並顯示未知 Tag 問題", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ path: null, exists: false }))
      .mockResolvedValueOnce(jsonResponse({ status: "selected", path: "C:/docs/picked.docx" }))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/picked.docx", exists: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          path: "C:/docs/picked.docx",
          valid: false,
          nested_detected: false,
          rows: [
            {
              field_id: "client.name",
              display_name: "客戶名稱",
              tag: "TAG-CLIENT-NAME",
              expected_count: 1,
              actual_count: 1,
              control_type: "rich_text",
              sync_status: "single",
              text_status: "placeholder",
              status: "error",
              nearby_text: null,
            },
          ],
          issues: [
            { kind: "unknown_tag", tag: "UNKNOWN-TAG", detail: {} },
            {
              kind: "unsupported_control_type",
              tag: "TAG-CLIENT-NAME",
              detail: { control_type: "rich_text" },
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "選擇 DOCX" }));
    expect(await screen.findByDisplayValue("C:/docs/picked.docx")).toBeInTheDocument();
    expect(await screen.findByText("發現問題 2 項")).toBeInTheDocument();
    expect(await screen.findByText("未知 Tag")).toBeInTheDocument();
    expect(await screen.findByText("UNKNOWN-TAG")).toBeInTheDocument();
    expect(await screen.findByText("不支援的控制項型別")).toBeInTheDocument();
    expect(await screen.findByText("錯誤")).toBeInTheDocument();
  });

  it("範本檔案遺失時保留路徑並顯示提示", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/gone.docx", exists: false }))
      .mockResolvedValueOnce(
        errorResponse(404, {
          code: "template_not_found",
          message_key: "errors.declarationTemplate.notFound",
          field_path: null,
          params: {},
        }),
      );
    const user = userEvent.setup();
    renderTab();

    expect(await screen.findByText("檔案不存在，路徑已保留，請重新選擇")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "重新掃描" }));
    expect(await screen.findByText("找不到範本檔案，原路徑已保留")).toBeInTheDocument();
  });
});
