import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider } from "antd";
import zhTW from "antd/locale/zh_TW";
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

const unapproved = {
  selection_path: null,
  selection_exists: false,
  approved: false,
  needs_update: false,
  approved_path: null,
  approved_exists: false,
  approved_at: null,
  baseline_fields: [],
};

function validScanBody() {
  return {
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
        titles: ["委託單位名稱"],
      },
    ],
    issues: [],
  };
}

function mockFetch(routes: Record<string, Array<unknown | Response>>) {
  const queues = new Map<string, Array<unknown | Response>>(
    Object.entries(routes).map(([url, bodies]) => [url, [...bodies]]),
  );
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const queue = queues.get(url);
    if (queue === undefined || queue.length === 0) {
      throw new Error(`unexpected fetch: ${url}`);
    }
    const next = queue.shift();
    if (typeof next === "object" && next !== null && "ok" in next) {
      return next as Response;
    }
    if (next instanceof Response) {
      return next;
    }
    return jsonResponse(next);
  });
}

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <ConfigProvider locale={zhTW}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <DeclarationTemplateTab catalog={catalog} />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("自我宣告表範本頁籤", () => {
  it("顯示預期製作清單且尚未掃描", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: null, exists: false }],
      "/api/declaration-template/approval": [unapproved],
    });
    renderTab();

    expect(await screen.findByText("預期製作清單")).toBeInTheDocument();
    expect(await screen.findByText("客戶名稱")).toBeInTheDocument();
    expect(screen.queryByText("檢測日期")).not.toBeInTheDocument();
    expect(await screen.findByText("尚未選擇範本")).toBeInTheDocument();
    expect(await screen.findByText("尚未掃描")).toBeInTheDocument();
    expect(await screen.findByText("尚未確認")).toBeInTheDocument();
    expect(screen.queryByText("目前沒有重複 Tag，無需同步。")).not.toBeInTheDocument();
  });

  it("載入已儲存路徑後自動掃描並顯示逐欄結果", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [validScanBody(), validScanBody()],
    });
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
    expect(within(row).getByText("委託單位名稱")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "標題" })).toBeInTheDocument();
    expect(await screen.findByText("掃描通過")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新掃描" }));
    expect(await screen.findByText("掃描通過")).toBeInTheDocument();
  });

  it("掃描結果區塊使用寬版樣式突破全站寬度限制", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [validScanBody()],
    });
    renderTab();

    await screen.findByRole("row", { name: /客戶名稱/ });
    const resultSection = document.querySelector('section[aria-label="掃描結果"]');
    expect(resultSection).not.toBeNull();
    expect(resultSection).toHaveClass("declaration-scan-wide");
  });

  it("同 Tag 多標題全部列出，沒有標題時標題欄留空", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [
            {
              field_id: "client.name",
              display_name: "客戶名稱",
              tag: "TAG-TITLE-MULTI",
              expected_count: 1,
              actual_count: 2,
              control_type: "plain_text",
              sync_status: "synced",
              text_status: "placeholder",
              status: "valid",
              nearby_text: null,
              titles: ["委託單位", "公司名稱"],
            },
            {
              field_id: "client.blank",
              display_name: "備註",
              tag: "TAG-TITLE-BLANK",
              expected_count: 1,
              actual_count: 0,
              control_type: null,
              sync_status: "single",
              text_status: "placeholder",
              status: "error",
              nearby_text: null,
              titles: [],
            },
          ],
          issues: [],
        },
      ],
    });
    renderTab();

    const multiple = await screen.findByRole("row", { name: /TAG-TITLE-MULTI/ });
    expect(within(multiple).getByText("委託單位、公司名稱")).toBeInTheDocument();
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    const titleIndex = headers.indexOf("標題");
    expect(titleIndex).toBeGreaterThan(-1);
    const blank = screen.getByRole("row", { name: /TAG-TITLE-BLANK/ });
    expect(within(blank).getAllByRole("cell")[titleIndex]?.textContent).toBe("");
  });

  it("選擇 DOCX 後儲存路徑並顯示未知 Tag 問題", async () => {
    mockFetch({
      "/api/declaration-template/selection": [
        { path: null, exists: false },
        { path: "C:/docs/picked.docx", exists: true },
      ],
      "/api/declaration-template/approval": [unapproved, unapproved],
      "/api/picker/docx": [{ status: "selected", path: "C:/docs/picked.docx" }],
      "/api/declaration-template/scan": [
        {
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
              titles: [],
            },
          ],
          issues: [
            { kind: "unknown_tag", tag: "UNKNOWN-TAG", detail: { count: "1" } },
            {
              kind: "unsupported_control_type",
              tag: "TAG-CLIENT-NAME",
              detail: { control_type: "rich_text" },
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "選擇 DOCX" }));
    expect(await screen.findByDisplayValue("C:/docs/picked.docx")).toBeInTheDocument();
    expect(await screen.findByText("發現問題 2 項")).toBeInTheDocument();
    expect(await screen.findByText("錯誤：未知 Tag，出現 1 次")).toBeInTheDocument();
    expect(await screen.findByText("UNKNOWN-TAG")).toBeInTheDocument();
    expect(await screen.findByText("錯誤：不支援的控制項型別")).toBeInTheDocument();
    expect(await screen.findByText("掃描尚未完全通過，無法確認")).toBeInTheDocument();
  });

  it("範本檔案遺失時保留路徑並顯示提示", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/gone.docx", exists: false }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        errorResponse(404, {
          code: "template_not_found",
          message_key: "errors.declarationTemplate.notFound",
          field_path: null,
          params: {},
        }),
      ],
    });
    const user = userEvent.setup();
    renderTab();

    expect(await screen.findByText("檔案不存在，路徑已保留，請重新選擇")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "重新掃描" }));
    expect(await screen.findByText("找不到範本檔案，原路徑已保留")).toBeInTheDocument();
  });

  it("同步計畫顯示待同步項目並可套用", async () => {
    const plan = {
      path: "C:/docs/template.docx",
      entries: [
        {
          tag: "TAG-CLIENT-NAME",
          field_id: "client.name",
          control_count: 2,
          store_item_id: "{STORE}",
          xpath: "/ns:fields/ns:field[@id='client.name']",
          already_synced: false,
          has_conflict: false,
          conflict_values: [],
        },
      ],
      can_apply: true,
      conflict_tags: [],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved],
      "/api/declaration-template/scan": [validScanBody(), validScanBody()],
      "/api/declaration-template/sync-plan": [plan, plan],
      "/api/declaration-template/sync-apply": [
        {
          path: "C:/docs/template.docx",
          bound_tags: ["TAG-CLIENT-NAME"],
          store_item_id: "{STORE}",
          created_parts: [],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "查看同步計畫" }));
    expect(await screen.findByText("待同步")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "套用同步" }));
    expect(await screen.findByText("同步已套用，共綁定 1 組重複控制項")).toBeInTheDocument();
  });

  it("同步計畫顯示值衝突並停用套用", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [validScanBody()],
      "/api/declaration-template/sync-plan": [
        {
          path: "C:/docs/template.docx",
          entries: [
            {
              tag: "TAG-CLIENT-NAME",
              field_id: "client.name",
              control_count: 2,
              store_item_id: "{STORE}",
              xpath: "/ns:fields/ns:field[@id='client.name']",
              already_synced: false,
              has_conflict: true,
              conflict_values: ["甲公司", "乙公司"],
            },
          ],
          can_apply: false,
          conflict_tags: ["TAG-CLIENT-NAME"],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    await user.click(await screen.findByRole("button", { name: "查看同步計畫" }));
    expect(await screen.findByText("值衝突")).toBeInTheDocument();
    expect(await screen.findByText(/衝突值：/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "套用同步" })).toBeDisabled();
    expect(await screen.findByText(/以下 Tag 存在不同實際值，已停止同步/)).toBeInTheDocument();
  });

  it("掃描通過後可確認為範本標準", async () => {
    const approved = {
      selection_path: "C:/docs/template.docx",
      selection_exists: true,
      approved: true,
      needs_update: false,
      approved_path: "C:/docs/template.docx",
      approved_exists: true,
      approved_at: "2026-10-29T00:00:00+00:00",
      baseline_fields: [{ field_id: "client.name", tag: "TAG-CLIENT-NAME" }],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, approved],
      "/api/declaration-template/scan": [validScanBody()],
      "/api/declaration-template/approve": [approved],
    });
    const user = userEvent.setup();
    renderTab();

    expect(await screen.findByText("尚未確認")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "確認為範本標準" }));
    expect(await screen.findByText("範本標準已確認")).toBeInTheDocument();
  });

  it("Word 開啟佔用時解除鎖定顯示關閉 Word 提示", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved],
      "/api/declaration-template/scan": [validScanBody(), validScanBody()],
      "/api/declaration-template/unlock": [
        errorResponse(409, {
          code: "template_locked",
          message_key: "errors.declarationTemplate.locked",
          field_path: null,
          params: {},
        }),
      ],
    });
    const user = userEvent.setup();
    renderTab();

    const unlockButton = await screen.findByRole("button", { name: "進入範本編輯模式" });
    await waitFor(() => expect(unlockButton).toBeEnabled());
    await user.click(unlockButton);
    const dialog = await screen.findByRole("dialog");
    const dialogButtons = within(dialog).getAllByRole("button");
    const okButton = dialogButtons[dialogButtons.length - 1];
    if (okButton === undefined) {
      throw new Error("找不到確認按鈕");
    }
    await user.click(okButton);

    const message = "檔案被 Word 開啟佔用中，請先關閉 Word 再試";
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(await screen.findAllByText(message)).toHaveLength(2);
  });

  it("目錄變更後顯示需重新確認", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [
        {
          selection_path: "C:/docs/template.docx",
          selection_exists: true,
          approved: true,
          needs_update: true,
          approved_path: "C:/docs/template.docx",
          approved_exists: true,
          approved_at: "2026-10-29T00:00:00+00:00",
          baseline_fields: [{ field_id: "client.name", tag: "TAG-CLIENT-NAME" }],
        },
      ],
      "/api/declaration-template/scan": [validScanBody()],
    });
    renderTab();

    expect(await screen.findByText("目錄已變更，需重新確認")).toBeInTheDocument();
  });

  it("重複 Tag 在編輯模式才顯示斷開按鈕且單一不顯示", async () => {
    const repeatedSynced = {
      path: "C:/docs/template.docx",
      valid: true,
      nested_detected: false,
      rows: [
        {
          field_id: "client.name",
          display_name: "客戶名稱",
          tag: "TAG-CLIENT-NAME",
          expected_count: 1,
          actual_count: 2,
          control_type: "plain_text",
          sync_status: "synced",
          text_status: "placeholder",
          status: "valid",
          nearby_text: null,
          titles: [],
        },
        {
          field_id: "client.other",
          display_name: "其他",
          tag: "TAG-SINGLE",
          expected_count: 1,
          actual_count: 1,
          control_type: "plain_text",
          sync_status: "single",
          text_status: "placeholder",
          status: "valid",
          nearby_text: null,
          titles: [],
        },
      ],
      issues: [],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved, unapproved],
      "/api/declaration-template/scan": [repeatedSynced],
      "/api/declaration-template/unlock": [{ path: "C:/docs/template.docx", unlocked_count: 2 }],
    });
    const user = userEvent.setup();
    renderTab();

    const repeatedRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    expect(within(repeatedRow).queryByRole("button", { name: /斷\s*開/ })).not.toBeInTheDocument();

    const unlockButton = await screen.findByRole("button", { name: "進入範本編輯模式" });
    await waitFor(() => expect(unlockButton).toBeEnabled());
    await user.click(unlockButton);
    const dialog = await screen.findByRole("dialog");
    const dialogButtons = within(dialog).getAllByRole("button");
    const okButton = dialogButtons[dialogButtons.length - 1];
    if (okButton === undefined) {
      throw new Error("找不到確認按鈕");
    }
    await user.click(okButton);

    const editedRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    expect(await within(editedRow).findByRole("button", { name: /斷\s*開/ })).toBeInTheDocument();
    const singleRow = await screen.findByRole("row", { name: /TAG-SINGLE/ });
    expect(within(singleRow).queryByRole("button", { name: /斷\s*開/ })).not.toBeInTheDocument();
    expect(within(singleRow).queryByRole("button", { name: /重\s*連/ })).not.toBeInTheDocument();
  });

  it("未同步重複 Tag 在編輯模式顯示重連按鈕", async () => {
    const repeatedUnsynced = {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        {
          field_id: "client.name",
          display_name: "客戶名稱",
          tag: "TAG-CLIENT-NAME",
          expected_count: 1,
          actual_count: 2,
          control_type: "plain_text",
          sync_status: "unsynced",
          text_status: "placeholder",
          status: "error",
          nearby_text: null,
          titles: [],
        },
      ],
      issues: [{ kind: "unsynced", tag: "TAG-CLIENT-NAME", detail: { actual: "2" } }],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved],
      "/api/declaration-template/scan": [repeatedUnsynced],
      "/api/declaration-template/unlock": [{ path: "C:/docs/template.docx", unlocked_count: 2 }],
    });
    const user = userEvent.setup();
    renderTab();

    await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    const unlockButton = await screen.findByRole("button", { name: "進入範本編輯模式" });
    await waitFor(() => expect(unlockButton).toBeEnabled());
    await user.click(unlockButton);
    const dialog = await screen.findByRole("dialog");
    const dialogButtons = within(dialog).getAllByRole("button");
    const okButton = dialogButtons[dialogButtons.length - 1];
    if (okButton === undefined) {
      throw new Error("找不到確認按鈕");
    }
    await user.click(okButton);

    const editedRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    expect(await within(editedRow).findByRole("button", { name: /重\s*連/ })).toBeInTheDocument();
    expect(within(editedRow).queryByRole("button", { name: /斷\s*開/ })).not.toBeInTheDocument();
  });

  it("斷開後重掃並顯示未同步", async () => {
    const syncedBody = {
      path: "C:/docs/template.docx",
      valid: true,
      nested_detected: false,
      rows: [
        {
          field_id: "client.name",
          display_name: "客戶名稱",
          tag: "TAG-CLIENT-NAME",
          expected_count: 1,
          actual_count: 2,
          control_type: "plain_text",
          sync_status: "synced",
          text_status: "placeholder",
          status: "valid",
          nearby_text: null,
          titles: [],
        },
      ],
      issues: [],
    };
    const unsyncedBody = {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        {
          field_id: "client.name",
          display_name: "客戶名稱",
          tag: "TAG-CLIENT-NAME",
          expected_count: 1,
          actual_count: 2,
          control_type: "plain_text",
          sync_status: "unsynced",
          text_status: "placeholder",
          status: "error",
          nearby_text: null,
          titles: [],
        },
      ],
      issues: [{ kind: "unsynced", tag: "TAG-CLIENT-NAME", detail: { actual: "2" } }],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved, unapproved],
      "/api/declaration-template/scan": [syncedBody, unsyncedBody],
      "/api/declaration-template/unlock": [{ path: "C:/docs/template.docx", unlocked_count: 2 }],
      "/api/declaration-template/sync-disconnect": [
        { path: "C:/docs/template.docx", tag: "TAG-CLIENT-NAME", disconnected_count: 2 },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    const unlockButton = await screen.findByRole("button", { name: "進入範本編輯模式" });
    await waitFor(() => expect(unlockButton).toBeEnabled());
    await user.click(unlockButton);
    const dialog = await screen.findByRole("dialog");
    const dialogButtons = within(dialog).getAllByRole("button");
    const okButton = dialogButtons[dialogButtons.length - 1];
    if (okButton === undefined) {
      throw new Error("找不到確認按鈕");
    }
    await user.click(okButton);

    const syncedRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    const disconnectButton = await within(syncedRow).findByRole("button", { name: /斷\s*開/ });
    await user.click(disconnectButton);

    const rescannedRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    expect(await within(rescannedRow).findByText("未同步")).toBeInTheDocument();
    expect(
      await within(rescannedRow).findByRole("button", { name: /重\s*連/ }),
    ).toBeInTheDocument();
  });

  it("斷開失敗時在同一視窗內顯示錯誤", async () => {
    const syncedBody = {
      path: "C:/docs/template.docx",
      valid: true,
      nested_detected: false,
      rows: [
        {
          field_id: "client.name",
          display_name: "客戶名稱",
          tag: "TAG-CLIENT-NAME",
          expected_count: 1,
          actual_count: 2,
          control_type: "plain_text",
          sync_status: "synced",
          text_status: "placeholder",
          status: "valid",
          nearby_text: null,
          titles: [],
        },
      ],
      issues: [],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved],
      "/api/declaration-template/scan": [syncedBody],
      "/api/declaration-template/unlock": [{ path: "C:/docs/template.docx", unlocked_count: 2 }],
      "/api/declaration-template/sync-disconnect": [
        errorResponse(422, {
          code: "template_unreadable",
          message_key: "errors.declarationTemplate.unreadable",
          field_path: null,
          params: {},
        }),
      ],
    });
    const user = userEvent.setup();
    renderTab();

    await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    const unlockButton = await screen.findByRole("button", { name: "進入範本編輯模式" });
    await waitFor(() => expect(unlockButton).toBeEnabled());
    await user.click(unlockButton);
    const dialog = await screen.findByRole("dialog");
    const dialogButtons = within(dialog).getAllByRole("button");
    const okButton = dialogButtons[dialogButtons.length - 1];
    if (okButton === undefined) {
      throw new Error("找不到確認按鈕");
    }
    await user.click(okButton);

    const syncedRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    const disconnectButton = await within(syncedRow).findByRole("button", { name: /斷\s*開/ });
    await user.click(disconnectButton);

    expect(await screen.findByText("範本文件無法讀取，請確認檔案未損壞")).toBeInTheDocument();
  });

  it("未知 Tag 列顯示未定且阻擋確認", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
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
              titles: ["委託單位名稱"],
            },
            {
              field_id: null,
              display_name: null,
              tag: "UNKNOWN-TAG",
              expected_count: 0,
              actual_count: 1,
              control_type: "plain_text",
              sync_status: "single",
              text_status: "placeholder",
              status: "error",
              nearby_text: "備註-",
              titles: ["未知標題"],
            },
          ],
          issues: [{ kind: "unknown_tag", tag: "UNKNOWN-TAG", detail: { count: "1" } }],
        },
      ],
    });
    renderTab();

    const unknownRow = await screen.findByRole("row", { name: /UNKNOWN-TAG/ });
    expect(within(unknownRow).getByText("未定")).toBeInTheDocument();
    expect(within(unknownRow).getByText("未知標題")).toBeInTheDocument();
    expect(within(unknownRow).getByText("純文字")).toBeInTheDocument();
    expect(within(unknownRow).getByText("單一")).toBeInTheDocument();
    expect(within(unknownRow).getByText("空白")).toBeInTheDocument();
    expect(within(unknownRow).getByText("備註-")).toBeInTheDocument();
    expect(within(unknownRow).getByText("錯誤：未知 Tag，出現 1 次")).toBeInTheDocument();
    expect(await screen.findByText("掃描尚未完全通過，無法確認")).toBeInTheDocument();
  });

  it("未知重複 Tag 在編輯模式不提供同步動作", async () => {
    const unknownRepeated = {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        {
          field_id: null,
          display_name: null,
          tag: "UNKNOWN-X",
          expected_count: 0,
          actual_count: 2,
          control_type: "plain_text",
          sync_status: "unsynced",
          text_status: "placeholder",
          status: "error",
          nearby_text: null,
          titles: ["甲", "乙"],
        },
      ],
      issues: [{ kind: "unknown_tag", tag: "UNKNOWN-X", detail: { count: "2" } }],
    };
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved, unapproved],
      "/api/declaration-template/scan": [unknownRepeated],
      "/api/declaration-template/unlock": [{ path: "C:/docs/template.docx", unlocked_count: 2 }],
    });
    const user = userEvent.setup();
    renderTab();

    const unknownRow = await screen.findByRole("row", { name: /UNKNOWN-X/ });
    expect(within(unknownRow).getByText("未定")).toBeInTheDocument();
    expect(within(unknownRow).getByText("甲、乙")).toBeInTheDocument();

    const unlockButton = await screen.findByRole("button", { name: "進入範本編輯模式" });
    await waitFor(() => expect(unlockButton).toBeEnabled());
    await user.click(unlockButton);
    const dialog = await screen.findByRole("dialog");
    const dialogButtons = within(dialog).getAllByRole("button");
    const okButton = dialogButtons[dialogButtons.length - 1];
    if (okButton === undefined) {
      throw new Error("找不到確認按鈕");
    }
    await user.click(okButton);

    const editedRow = await screen.findByRole("row", { name: /UNKNOWN-X/ });
    expect(within(editedRow).queryByRole("button", { name: /斷\s*開/ })).not.toBeInTheDocument();
    expect(within(editedRow).queryByRole("button", { name: /重\s*連/ })).not.toBeInTheDocument();
  });

  it("狀態欄顯示原因並補齊空白、歷史、停用與非文字欄位 Tag 列", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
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
              titles: ["委託單位名稱"],
            },
            {
              field_id: "client.date",
              display_name: "檢測日期",
              tag: "TAG-CLIENT-DATE",
              expected_count: 1,
              actual_count: 2,
              control_type: "date",
              sync_status: "unsynced",
              text_status: "placeholder",
              status: "error",
              nearby_text: "檢測日期-",
              titles: ["檢測日期"],
            },
          ],
          issues: [
            { kind: "unsynced", tag: "TAG-CLIENT-DATE", detail: { actual: "2" } },
            {
              kind: "blank_tag",
              tag: null,
              detail: { count: "2" },
              controls: [
                { nearby_text: "備註-", title: "空白標題" },
                { nearby_text: "其他-", title: "其他標題" },
              ],
            },
            {
              kind: "historical_tag",
              tag: "OLD-TAG",
              detail: {
                count: "2",
                current_tag: "TAG-CLIENT-NAME",
                control_type: "plain_text",
              },
            },
            {
              kind: "deactivated_tag",
              tag: "OFF-TAG",
              detail: { count: "1", control_type: "plain_text" },
            },
            {
              kind: "unsupported_field_type",
              tag: "PHOTO-TAG",
              detail: { count: "1", control_type: "picture" },
            },
          ],
        },
      ],
    });
    renderTab();

    const unsyncedRow = await screen.findByRole("row", { name: /TAG-CLIENT-DATE/ });
    expect(within(unsyncedRow).getByText("錯誤：未同步")).toBeInTheDocument();

    const blankRow = await screen.findByRole("row", { name: /（空白）/ });
    expect(within(blankRow).getByText("未定")).toBeInTheDocument();
    expect(within(blankRow).getByText("2")).toBeInTheDocument();
    expect(within(blankRow).getByText("空白標題、其他標題")).toBeInTheDocument();
    expect(within(blankRow).getByText("備註-")).toBeInTheDocument();
    expect(within(blankRow).getAllByText("-")).toHaveLength(3);
    expect(within(blankRow).getByText("錯誤：空白 Tag，控制項 2 個")).toBeInTheDocument();

    const historicalRow = await screen.findByRole("row", { name: /OLD-TAG/ });
    expect(
      within(historicalRow).getByText("錯誤：歷史 Tag，應改用 TAG-CLIENT-NAME，出現 2 次"),
    ).toBeInTheDocument();
    expect(within(historicalRow).getByText("純文字")).toBeInTheDocument();
    expect(within(historicalRow).getByText("無")).toBeInTheDocument();

    const deactivatedRow = await screen.findByRole("row", { name: /OFF-TAG/ });
    expect(within(deactivatedRow).getByText("錯誤：已停用欄位 Tag，出現 1 次")).toBeInTheDocument();

    const unsupportedRow = await screen.findByRole("row", { name: /PHOTO-TAG/ });
    expect(within(unsupportedRow).getByText("錯誤：非文字欄位 Tag，出現 1 次")).toBeInTheDocument();
    expect(within(unsupportedRow).getByText("圖片")).toBeInTheDocument();

    const resultSection = document.querySelector('section[aria-label="掃描結果"]');
    expect(resultSection).not.toBeNull();
    expect(within(resultSection as HTMLElement).queryByRole("list")).not.toBeInTheDocument();
  });

  it("空白 Tag 列可展開並依 API 順序顯示兩個控制項", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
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
              titles: ["委託單位名稱"],
            },
          ],
          issues: [
            {
              kind: "blank_tag",
              tag: null,
              detail: { count: "2" },
              controls: [
                { nearby_text: "備註-", title: "空白標題" },
                { nearby_text: "其他-", title: "其他標題" },
              ],
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    const blankRow = await screen.findByRole("row", { name: /（空白）/ });
    expect(within(blankRow).getByText("錯誤：空白 Tag，控制項 2 個")).toBeInTheDocument();
    const expandButton = within(blankRow).getByRole("button");
    await user.click(expandButton);

    const detailsList = await screen.findByRole("list", { name: "個別控制項" });
    const items = within(detailsList).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("標題：空白標題");
    expect(items[0]).toHaveTextContent("附近文字：備註-");
    expect(items[1]).toHaveTextContent("標題：其他標題");
    expect(items[1]).toHaveTextContent("附近文字：其他-");
    const order = detailsList.textContent ?? "";
    expect(order.indexOf("空白標題")).toBeLessThan(order.indexOf("其他標題"));
  });

  it("空白 Tag 缺值時省略欄位且不顯示替代文字", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [],
          issues: [
            {
              kind: "blank_tag",
              tag: null,
              detail: { count: "2" },
              controls: [
                { nearby_text: "備註-", title: null },
                { nearby_text: null, title: "其他標題" },
              ],
            },
          ],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    const blankRow = await screen.findByRole("row", { name: /（空白）/ });
    await user.click(within(blankRow).getByRole("button"));

    const detailsList = await screen.findByRole("list", { name: "個別控制項" });
    const items = within(detailsList).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("附近文字：備註-");
    expect(items[0]).not.toHaveTextContent("標題：");
    expect(items[1]).toHaveTextContent("標題：其他標題");
    expect(items[1]).not.toHaveTextContent("附近文字：");
    expect(within(detailsList).queryByText("無")).not.toBeInTheDocument();
    expect(within(detailsList).queryByText("找不到")).not.toBeInTheDocument();
    expect(within(detailsList).queryByText("-", { exact: true })).not.toBeInTheDocument();
  });

  it("空白 Tag 收合列保留摘要且正常列無展開", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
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
              titles: ["委託單位名稱"],
            },
          ],
          issues: [
            {
              kind: "blank_tag",
              tag: null,
              detail: { count: "2" },
              controls: [
                { nearby_text: "備註-", title: "空白標題" },
                { nearby_text: "其他-", title: "其他標題" },
              ],
            },
          ],
        },
      ],
    });
    renderTab();

    const blankRow = await screen.findByRole("row", { name: /（空白）/ });
    expect(within(blankRow).getByText("錯誤：空白 Tag，控制項 2 個")).toBeInTheDocument();
    expect(within(blankRow).getByText("空白標題、其他標題")).toBeInTheDocument();
    expect(within(blankRow).getByText("備註-")).toBeInTheDocument();
    expect(within(blankRow).getByRole("button")).toBeInTheDocument();

    const normalRow = await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    expect(within(normalRow).queryByRole("button")).not.toBeInTheDocument();

    expect(await screen.findByText("發現問題 1 項")).toBeInTheDocument();
    expect(await screen.findByText("掃描尚未完全通過，無法確認")).toBeInTheDocument();
    const resultSection = document.querySelector('section[aria-label="掃描結果"]');
    expect(resultSection).not.toBeNull();
    expect(within(resultSection as HTMLElement).queryByRole("list")).not.toBeInTheDocument();
  });

  it("巢狀控制項只在表格上方警示，不產生表格列", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: true,
          rows: [],
          issues: [{ kind: "nested_control", tag: null, detail: {} }],
        },
      ],
    });
    renderTab();

    expect(await screen.findByText("巢狀控制項")).toBeInTheDocument();
    expect(
      await screen.findByText("巢狀控制項無法對應單一 Tag，請先在 Word 解除巢狀後重新掃描。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /巢狀控制項/ })).not.toBeInTheDocument();
  });

  it("狀態欄可依正確與錯誤過濾並可清除", async () => {
    mockFetch({
      "/api/declaration-template/selection": [{ path: "C:/docs/template.docx", exists: true }],
      "/api/declaration-template/approval": [unapproved],
      "/api/declaration-template/scan": [
        {
          path: "C:/docs/template.docx",
          valid: false,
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
              nearby_text: null,
              titles: [],
            },
            {
              field_id: null,
              display_name: null,
              tag: "UNKNOWN-FILTER",
              expected_count: 0,
              actual_count: 1,
              control_type: "plain_text",
              sync_status: "single",
              text_status: "placeholder",
              status: "error",
              nearby_text: null,
              titles: [],
            },
          ],
          issues: [{ kind: "unknown_tag", tag: "UNKNOWN-FILTER", detail: { count: "1" } }],
        },
      ],
    });
    const user = userEvent.setup();
    renderTab();

    await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ });
    expect(screen.getByRole("row", { name: /UNKNOWN-FILTER/ })).toBeInTheDocument();

    const statusHeader = screen.getByRole("columnheader", { name: /^狀態/ });
    await user.click(within(statusHeader).getByRole("button"));
    await user.click(await screen.findByRole("menuitem", { name: /錯誤/ }));
    await user.click(screen.getByRole("button", { name: /確\s*定/ }));

    await waitFor(() => {
      expect(screen.queryByRole("row", { name: /TAG-CLIENT-NAME/ })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("row", { name: /UNKNOWN-FILTER/ })).toBeInTheDocument();

    await user.click(
      within(screen.getByRole("columnheader", { name: /^狀態/ })).getByRole("button"),
    );
    await user.click(await screen.findByRole("button", { name: /重\s*設/ }));
    await user.click(screen.getByRole("button", { name: /確\s*定/ }));

    expect(await screen.findByRole("row", { name: /TAG-CLIENT-NAME/ })).toBeInTheDocument();
  });
});
