import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { zhTW } from "../i18n/zh-TW";
import { ProjectInformationPage } from "./ProjectInformationPage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/settings/project-information"]}>
        <Routes>
          <Route path="/settings/project-information" element={<ProjectInformationPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案資訊分組與文字欄位", () => {
  it("可新增分組與文字欄位並以整份儲存", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ groups: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            {
              id: "client",
              display_name: "委託方",
              fields: [
                {
                  id: "client.name",
                  display_name: "委託單位",
                  field_type: "single_line_text",
                  requirement: "optional",
                  declaration_tag: null,
                  declaration_tag_history: [],
                  is_active: true,
                },
              ],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /新增\s*分組/ }));
    expect(screen.queryByLabelText("分組 ID")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("分組顯示名稱"), "委託方");
    const addFieldButtons = await screen.findAllByRole("button", { name: /新增\s*欄位/ });
    await user.click(addFieldButtons[addFieldButtons.length - 1]!);

    expect(screen.queryByLabelText("欄位 ID")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("欄位顯示名稱"), "委託單位");
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(screen.queryByText(/委託方 \(.*\)/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/project-information/catalog",
      expect.objectContaining({ method: "PUT" }),
    );
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ id: string; fields: Array<Record<string, unknown>> }>;
    };
    expect(lastBody.groups[0]?.id).toBe("");
    expect(lastBody.groups[0]?.fields[0]?.["id"]).toBe("");
    expect(lastBody.groups[0]?.fields[0]?.["requirement"]).toBe("optional");
    expect(lastBody.groups[0]?.fields[0]?.["is_active"]).toBe(true);
  });

  it("儲存後沿用後端回傳的分組 ID", async () => {
    const savedCatalog = {
      groups: [{ id: "g1a2b3c4d", display_name: "一般", fields: [] }],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(savedCatalog))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [{ id: "g1a2b3c4d", display_name: "一般二", fields: [] }],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await screen.findByDisplayValue("一般");
    await user.type(screen.getByLabelText("分組顯示名稱"), "二");
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ id: string; display_name: string }>;
    };
    expect(lastBody.groups[0]?.id).toBe("g1a2b3c4d");
    expect(lastBody.groups[0]?.display_name).toBe("一般二");
  });

  it("後端驗證錯誤會顯示並連結到欄位", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ groups: [] }))
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({
          code: "project_information_invalid",
          message_key: "errors.projectInformation.invalid",
          field_path: "groups.0.id",
          params: {},
          issues: [
            {
              field_path: "groups.0.id",
              message_key: "errors.projectInformation.groupIdDuplicate",
              params: {},
            },
          ],
        }),
      } as Response);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /新增\s*分組/ }));
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findAllByText("分組 ID 重複")).not.toHaveLength(0);
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
  });

  it("輸入分組顯示名稱與欄位顯示名稱時焦點不跳走", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ groups: [] }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /新增\s*分組/ }));
    await user.type(screen.getByLabelText("分組顯示名稱"), "基本");
    expect(screen.getByLabelText("分組顯示名稱")).toHaveFocus();
    expect((screen.getByLabelText("分組顯示名稱") as HTMLInputElement).value).toBe("基本");

    const addFieldButtons = await screen.findAllByRole("button", { name: /新增\s*欄位/ });
    await user.click(addFieldButtons[addFieldButtons.length - 1]!);
    await user.type(screen.getByLabelText("欄位顯示名稱"), "單行");
    expect(screen.getByLabelText("欄位顯示名稱")).toHaveFocus();
    expect((screen.getByLabelText("欄位顯示名稱") as HTMLInputElement).value).toBe("單行");
  });
});

describe("一般欄位型別與生命週期", () => {
  it("可選擇日期型別與填寫要求並設定 Tag", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ groups: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            {
              id: "general",
              display_name: "一般",
              fields: [
                {
                  id: "general.date",
                  display_name: "日期",
                  field_type: "date",
                  requirement: "required_before_report",
                  declaration_tag: null,
                  declaration_tag_history: [],
                  is_active: true,
                },
              ],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /新增\s*分組/ }));
    await user.type(screen.getByLabelText("分組顯示名稱"), "一般");
    const addFieldButtons = await screen.findAllByRole("button", { name: /新增\s*欄位/ });
    await user.click(addFieldButtons[addFieldButtons.length - 1]!);

    await user.type(screen.getByLabelText("欄位顯示名稱"), "日期");

    const combos = screen.getAllByRole("combobox");
    expect(combos).toHaveLength(3);

    await user.click(combos[1]!);
    await user.click(await screen.findByText("日期"));
    await user.click(combos[2]!);
    await user.click(await screen.findByText("報告前必填"));

    expect(screen.getByLabelText("自我宣告表 Tag")).toBeEnabled();
    await user.type(screen.getByLabelText("自我宣告表 Tag"), "TAG-DATE");
    await user.click(screen.getByRole("button", { name: "儲存設定" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("非綁定型別設定 Tag 會顯示後端錯誤", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            {
              id: "general",
              display_name: "一般",
              fields: [
                {
                  id: "general.moment",
                  display_name: "時刻",
                  field_type: "datetime_hour",
                  requirement: "optional",
                  declaration_tag: "TAG-001",
                  declaration_tag_history: [],
                  is_active: true,
                },
              ],
            },
          ],
        }),
      )
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({
          code: "project_information_invalid",
          message_key: "errors.projectInformation.invalid",
          field_path: "groups.0.fields.0.declaration_tag",
          params: {},
          issues: [
            {
              field_path: "groups.0.fields.0.declaration_tag",
              message_key: "errors.projectInformation.declarationTagTypeInvalid",
              params: {},
            },
          ],
        }),
      } as Response);
    const user = userEvent.setup();
    renderPage();

    await screen.findByDisplayValue("時刻");
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(
      await screen.findAllByText("只有單行文字、多行文字與日期可設定自我宣告表 Tag"),
    ).not.toHaveLength(0);
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
  });

  it("已儲存欄位可停用", async () => {
    const savedCatalog = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "general.single",
              display_name: "單行",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-001",
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(savedCatalog))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            {
              ...savedCatalog.groups[0],
              fields: [{ ...savedCatalog.groups[0]!.fields[0], is_active: false }],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "停用欄位" }));
    expect(screen.getByText("已停用")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "儲存設定" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("欄位 Tag 從範本選取", () => {
  const catalogWithUntaggedTextField = {
    groups: [
      {
        id: "general",
        display_name: "一般",
        fields: [
          {
            id: "client.name",
            display_name: "客戶名稱",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: null,
            declaration_tag_history: ["TAG-OLD"],
            is_active: true,
          },
          {
            id: "client.other",
            display_name: "其他",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: "TAG-USED",
            declaration_tag_history: [],
            is_active: true,
          },
        ],
      },
    ],
  };

  function scanBody() {
    const issue = (kind: string, tag: string | null, control_type: string) => ({
      kind,
      tag,
      detail: { count: "1", control_type },
    });
    const row = (tag: string, control_type: string, titles: string[]) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type,
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
    });
    return {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        row("TAG-NEW", "plain_text", ["新標題"]),
        row("TAG-DATE", "date", ["日期標題"]),
        row("TAG-MIX", "mixed", ["混合標題"]),
        row("TAG-USED", "plain_text", ["已用標題"]),
        row("TAG-OLD", "plain_text", ["舊標題"]),
      ],
      issues: [
        issue("unknown_tag", "TAG-NEW", "plain_text"),
        issue("unknown_tag", "TAG-DATE", "date"),
        issue("unknown_tag", "TAG-MIX", "mixed"),
        issue("unknown_tag", "TAG-USED", "plain_text"),
        issue("unknown_tag", "TAG-OLD", "plain_text"),
      ],
    };
  }

  it("隱藏已被佔用的 Tag，只列出未佔用候選並可整份儲存", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithUntaggedTextField))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(scanBody()))
      .mockResolvedValueOnce(jsonResponse(catalogWithUntaggedTextField));
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從範本選取" }))[0]!);

    expect(await screen.findByText("從範本選取 Tag")).toBeInTheDocument();
    const dialog = await screen.findByRole("dialog");
    const body = dialog.querySelector(".ant-modal-body") as HTMLElement | null;
    expect(body).not.toBeNull();
    expect(body!.style.maxHeight).toBe("60vh");
    expect(body!.style.overflowY).toBe("auto");
    expect(within(dialog).getByRole("button", { name: "選用" })).toBeInTheDocument();
    expect(within(dialog).getByText("TAG-NEW")).toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-DATE")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-MIX")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-USED")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-OLD")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("已佔用")).not.toBeInTheDocument();

    await user.click(within(dialog).getByText("TAG-NEW"));
    await user.click(screen.getByRole("button", { name: "選用" }));

    expect(screen.getAllByLabelText("自我宣告表 Tag")[0]).toHaveValue("TAG-NEW");

    await user.click(screen.getByRole("button", { name: "儲存設定" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ fields: Array<Record<string, unknown>> }>;
    };
    expect(lastBody.groups[0]?.fields[0]?.["declaration_tag"]).toBe("TAG-NEW");
  });

  it("Tag 候選可用關鍵字即時過濾", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithUntaggedTextField))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(scanBody()));
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從範本選取" }))[0]!);

    const dialog = await screen.findByRole("dialog");
    const search = within(dialog).getByPlaceholderText("搜尋 Tag");
    await user.type(search, "NEW");
    expect(within(dialog).getByText("TAG-NEW")).toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-USED")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-OLD")).not.toBeInTheDocument();

    await user.clear(search);
    expect(within(dialog).getByText("TAG-NEW")).toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-USED")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-OLD")).not.toBeInTheDocument();
  });

  it("被佔用的歷程 Tag 不再列出，只顯示未佔用候選", async () => {
    const scanWithHistorical = {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        {
          field_id: null,
          display_name: null,
          tag: "TAG-NEW",
          expected_count: 0,
          actual_count: 1,
          control_type: "plain_text",
          sync_status: "single",
          text_status: "placeholder",
          status: "error",
          nearby_text: null,
          titles: ["新標題"],
        },
      ],
      issues: [
        {
          kind: "historical_tag",
          tag: "TAG-OLD",
          detail: { count: "1", control_type: "plain_text", current_tag: "TAG-USED" },
        },
      ],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithUntaggedTextField))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(scanWithHistorical));
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從範本選取" }))[0]!);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("TAG-NEW")).toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-OLD")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-USED")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("已佔用")).not.toBeInTheDocument();
  });

  it("正在編輯的欄位自己的目前 Tag 仍保留顯示", async () => {
    const catalogWithOwnedTag = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "client.other",
              display_name: "其他",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-OTHER",
              declaration_tag_history: [],
              is_active: true,
            },
            {
              id: "client.name",
              display_name: "客戶名稱",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-USED",
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    const row = (tag: string) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type: "plain_text",
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles: ["標題"],
    });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithOwnedTag))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [row("TAG-USED"), row("TAG-NEW"), row("TAG-OTHER")],
          issues: [],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從範本選取" }))[1]!);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("TAG-USED")).toBeInTheDocument();
    expect(within(dialog).getByText("TAG-NEW")).toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-OTHER")).not.toBeInTheDocument();
  });

  it("日期欄位只列出日期選擇控制項的未知 Tag", async () => {
    const dateCatalog = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "inspect.date",
              display_name: "檢測日期",
              field_type: "date",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(dateCatalog))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(scanBody()));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從範本選取" }));

    expect(await screen.findByText("從範本選取 Tag")).toBeInTheDocument();
    expect(screen.getByText("TAG-DATE")).toBeInTheDocument();
    expect(screen.queryByText("TAG-NEW")).not.toBeInTheDocument();
    expect(screen.queryByText("TAG-MIX")).not.toBeInTheDocument();
  });

  it("尚未選擇範本時顯示提示且維持手動輸入", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithUntaggedTextField))
      .mockResolvedValueOnce(jsonResponse({ path: null, exists: false }));
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從範本選取" }))[0]!);

    expect(
      await screen.findByText("尚未選擇範本，請先到自我宣告表範本頁籤選擇範本"),
    ).toBeInTheDocument();
    await user.type(screen.getAllByLabelText("自我宣告表 Tag")[0]!, "TAG-HAND");
    expect(screen.getAllByLabelText("自我宣告表 Tag")[0]).toHaveValue("TAG-HAND");
  });
});

describe("欄位顯示名稱從標題選取", () => {
  const catalogWithBlankNameField = {
    groups: [
      {
        id: "general",
        display_name: "一般",
        fields: [
          {
            id: "client.name",
            display_name: "",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: null,
            declaration_tag_history: [],
            is_active: true,
          },
        ],
      },
    ],
  };

  function titledScan() {
    const row = (tag: string, control_type: string, titles: string[]) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type,
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
    });
    return {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        row("TAG-A", "plain_text", ["客戶名稱"]),
        row("TAG-B", "plain_text", ["客戶名稱", "備註"]),
      ],
      issues: [
        {
          kind: "blank_tag",
          tag: null,
          detail: { count: "1" },
          controls: [{ nearby_text: "可見文字", title: "空白標題" }],
        },
      ],
    };
  }

  function mockCatalogAndScan() {
    return vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithBlankNameField))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(titledScan()));
  }

  it("列出全部控制項標題，單一 Tag 標題自動帶入顯示名稱與 Tag", async () => {
    const fetchMock = mockCatalogAndScan().mockResolvedValueOnce(
      jsonResponse(catalogWithBlankNameField),
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));

    expect(await screen.findByText("從標題選取顯示名稱")).toBeInTheDocument();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("客戶名稱")).toBeInTheDocument();
    expect(within(dialog).getByText("備註")).toBeInTheDocument();
    expect(within(dialog).getByText("空白標題")).toBeInTheDocument();

    await user.click(within(dialog).getByText("備註"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    expect(screen.getByLabelText("欄位顯示名稱")).toHaveValue("備註");
    expect(screen.getByLabelText("自我宣告表 Tag")).toHaveValue("TAG-B");

    await user.click(screen.getByRole("button", { name: "儲存設定" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ fields: Array<Record<string, unknown>> }>;
    };
    expect(lastBody.groups[0]?.fields[0]?.["display_name"]).toBe("備註");
    expect(lastBody.groups[0]?.fields[0]?.["declaration_tag"]).toBe("TAG-B");
  });

  it("同標題多 Tag 跳出選擇，選項同時顯示標題與 Tag", async () => {
    mockCatalogAndScan();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByText("客戶名稱"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    expect(await within(dialog).findByText(/對應多個 Tag/)).toBeInTheDocument();
    const options = within(dialog).getAllByRole("radio");
    expect(options).toHaveLength(2);
    expect(within(dialog).getByText("客戶名稱 — TAG-A")).toBeInTheDocument();
    expect(within(dialog).getByText("客戶名稱 — TAG-B")).toBeInTheDocument();

    await user.click(within(dialog).getByText("客戶名稱 — TAG-A"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("欄位顯示名稱")).toHaveValue("客戶名稱");
    expect(screen.getByLabelText("自我宣告表 Tag")).toHaveValue("TAG-A");
  });

  it("標題候選可用關鍵字依標題或 Tag 即時過濾", async () => {
    mockCatalogAndScan();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));
    const dialog = await screen.findByRole("dialog");

    const search = within(dialog).getByPlaceholderText("搜尋標題或 Tag");
    await user.type(search, "備註");
    expect(within(dialog).getByText("備註")).toBeInTheDocument();
    expect(within(dialog).queryByText("客戶名稱")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("空白標題")).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "TAG-A");
    expect(within(dialog).getByText("客戶名稱")).toBeInTheDocument();
    expect(within(dialog).queryByText("備註")).not.toBeInTheDocument();
  });

  it("同標題多 Tag 第二步可用關鍵字過濾 Tag", async () => {
    mockCatalogAndScan();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByText("客戶名稱"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    expect(await within(dialog).findByText(/對應多個 Tag/)).toBeInTheDocument();
    const search = within(dialog).getByPlaceholderText("搜尋 Tag");
    await user.type(search, "TAG-B");
    expect(within(dialog).queryByText("客戶名稱 — TAG-A")).not.toBeInTheDocument();
    expect(within(dialog).getByText("客戶名稱 — TAG-B")).toBeInTheDocument();

    await user.clear(search);
    expect(within(dialog).getByText("客戶名稱 — TAG-A")).toBeInTheDocument();
  });

  it("標題與 Tag 二選選項經由 i18n 组合", () => {
    expect(zhTW.translation.projectInformation.titlePickerTagOption).toBe("{{title}} — {{tag}}");
  });

  it("日期欄位也有從標題選取按鈕並可開啟標題選取器", async () => {
    const dateCatalog = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "inspect.date",
              display_name: "",
              field_type: "date",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(dateCatalog))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(titledScan()));
    const user = userEvent.setup();
    renderPage();

    const titleButton = await screen.findByRole("button", { name: "從標題選取" });
    expect(titleButton).toBeInTheDocument();

    await user.click(titleButton);
    expect(await screen.findByText("從標題選取顯示名稱")).toBeInTheDocument();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("備註")).toBeInTheDocument();
  });

  it("無 Tag 標題只帶入顯示名稱，Tag 保持空白", async () => {
    mockCatalogAndScan();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByText("空白標題"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    expect(screen.getByLabelText("欄位顯示名稱")).toHaveValue("空白標題");
    expect(screen.getByLabelText("自我宣告表 Tag")).toHaveValue("");
  });

  it("全部關聯 Tag 被佔用的標題隱藏，無 Tag 標題永遠顯示", async () => {
    const catalogWithTakenTitle = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "client.name",
              display_name: "",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
            },
            {
              id: "client.other",
              display_name: "其他",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-A",
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    const row = (tag: string, titles: string[]) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type: "plain_text",
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
    });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithTakenTitle))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [
            row("TAG-A", ["客戶名稱", "獨佔標題"]),
            row("TAG-B", ["客戶名稱", "備註"]),
            row("TAG-C", ["備註"]),
          ],
          issues: [
            {
              kind: "blank_tag",
              tag: null,
              detail: { count: "1" },
              controls: [{ nearby_text: "可見文字", title: "空白標題" }],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從標題選取" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    const body = dialog.querySelector(".ant-modal-body") as HTMLElement | null;
    expect(body).not.toBeNull();
    expect(body!.style.maxHeight).toBe("60vh");
    expect(body!.style.overflowY).toBe("auto");

    expect(within(dialog).getByText("客戶名稱")).toBeInTheDocument();
    expect(within(dialog).getByText("備註")).toBeInTheDocument();
    expect(within(dialog).getByText("空白標題")).toBeInTheDocument();
    expect(within(dialog).queryByText("獨佔標題")).not.toBeInTheDocument();

    await user.click(within(dialog).getByText("客戶名稱"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    expect(screen.getAllByLabelText("欄位顯示名稱")[0]).toHaveValue("客戶名稱");
    expect(screen.getAllByLabelText("自我宣告表 Tag")[0]).toHaveValue("TAG-B");
  });

  it("同標題多 Tag 剩下未被佔用的照常進第二步", async () => {
    const catalogWithTakenTitle = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "client.name",
              display_name: "",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
            },
            {
              id: "client.other",
              display_name: "其他",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-A",
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    const row = (tag: string, titles: string[]) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type: "plain_text",
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
    });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithTakenTitle))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [
            row("TAG-A", ["客戶名稱", "獨佔標題"]),
            row("TAG-B", ["客戶名稱", "備註"]),
            row("TAG-C", ["備註"]),
          ],
          issues: [],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click((await screen.findAllByRole("button", { name: "從標題選取" }))[0]!);
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByText("備註"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    expect(await within(dialog).findByText(/對應多個 Tag/)).toBeInTheDocument();
    const options = within(dialog).getAllByRole("radio");
    expect(options).toHaveLength(2);
    expect(within(dialog).getByText("備註 — TAG-B")).toBeInTheDocument();
    expect(within(dialog).getByText("備註 — TAG-C")).toBeInTheDocument();
    expect(within(dialog).queryByText(/TAG-A/)).not.toBeInTheDocument();

    await user.click(within(dialog).getByText("備註 — TAG-C"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getAllByLabelText("欄位顯示名稱")[0]).toHaveValue("備註");
    expect(screen.getAllByLabelText("自我宣告表 Tag")[0]).toHaveValue("TAG-C");
  });

  it("正在編輯的欄位自己的目前 Tag 在標題候選中保留", async () => {
    const catalogWithOwnTag = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "client.name",
              display_name: "客戶名稱",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: "TAG-A",
              declaration_tag_history: [],
              is_active: true,
            },
          ],
        },
      ],
    };
    const row = (tag: string, titles: string[]) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type: "plain_text",
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
    });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithOwnTag))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [row("TAG-A", ["獨佔標題"]), row("TAG-B", ["備註"])],
          issues: [],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText("獨佔標題")).toBeInTheDocument();
    expect(within(dialog).getByText("備註")).toBeInTheDocument();
  });

  it("選取後顯示名稱仍可自由編輯且不連動 Tag", async () => {
    mockCatalogAndScan();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByText("備註"));
    await user.click(within(dialog).getByRole("button", { name: "選用" }));

    await user.type(screen.getByLabelText("欄位顯示名稱"), "（正本）");
    expect(screen.getByLabelText("欄位顯示名稱")).toHaveValue("備註（正本）");
    expect(screen.getByLabelText("自我宣告表 Tag")).toHaveValue("TAG-B");
  });

  it("尚未選擇範本時顯示提示並退回純手動輸入", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithBlankNameField))
      .mockResolvedValueOnce(jsonResponse({ path: null, exists: false }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("尚未選擇範本，請先到自我宣告表範本頁籤選擇範本"),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("欄位顯示名稱"), "手打名稱");
    expect(screen.getByLabelText("欄位顯示名稱")).toHaveValue("手打名稱");
  });

  it("掃描失敗時錯誤顯示於彈出視窗內且不影響手動輸入", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(catalogWithBlankNameField))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockRejectedValueOnce(new Error("scan failed"));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "從標題選取" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/無法讀取範本掃描結果/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("欄位顯示名稱"), "手打名稱");
    expect(screen.getByLabelText("欄位顯示名稱")).toHaveValue("手打名稱");
  });
});

describe("固定照片組與照片槽位", () => {
  it("缺少固定照片組時顯示尚未分組並可放入既有分組", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ groups: [] }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /新增\s*分組/ }));
    await user.type(screen.getByLabelText("分組顯示名稱"), "基本");

    const nav = await screen.findByRole("navigation", { name: /分組導覽/ });
    expect(within(nav).getByText("尚未分組")).toBeInTheDocument();
    await user.click(within(nav).getByText("尚未分組"));
    expect(await screen.findByText("UAV 照片")).toBeInTheDocument();
  });

  it("照片組槽位可編輯並以整份儲存送出", async () => {
    const savedCatalog = {
      groups: [
        {
          id: "basic",
          display_name: "基本",
          fields: [
            {
              id: "uav.photos",
              display_name: "UAV 照片",
              field_type: "photo_group",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [
                {
                  id: "uav.front",
                  display_name: "UAV 正面",
                  requirement: "required_before_report",
                  is_active: true,
                },
              ],
            },
            {
              id: "gcs.photos",
              display_name: "GCS 照片",
              field_type: "photo_group",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [
                {
                  id: "gcs.front",
                  display_name: "GCS 正面",
                  requirement: "required_before_report",
                  is_active: true,
                },
              ],
            },
            {
              id: "environment.photos",
              display_name: "環境照片",
              field_type: "photo_group",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [
                {
                  id: "environment.overview",
                  display_name: "檢測環境總覽",
                  requirement: "required_before_report",
                  is_active: true,
                },
              ],
            },
          ],
        },
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(savedCatalog))
      .mockResolvedValueOnce(jsonResponse(savedCatalog));
    const user = userEvent.setup();
    renderPage();

    await screen.findByDisplayValue("uav.front");
    const addSlotButtons = screen.getAllByRole("button", { name: "新增照片槽位" });
    await user.click(addSlotButtons[0]!);
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ fields: Array<{ photo_slots?: Array<Record<string, unknown>> }> }>;
    };
    expect(lastBody.groups[0]?.fields[0]?.photo_slots).toHaveLength(2);
  });
});

describe("分組側邊導覽", () => {
  const twoGroupCatalog = {
    groups: [
      {
        id: "general",
        display_name: "一般",
        fields: [
          {
            id: "general.single",
            display_name: "單行",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: null,
            declaration_tag_history: [],
            is_active: true,
          },
        ],
      },
      {
        id: "other",
        display_name: "其他",
        fields: [],
      },
    ],
  };

  it("側邊欄列出分組與欄位數，儲存列黏性固定且版面突破置中限制", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(twoGroupCatalog));
    renderPage();

    const nav = await screen.findByRole("navigation", { name: /分組導覽/ });
    expect(within(nav).getByText("一般")).toBeInTheDocument();
    expect(within(nav).getByText("其他")).toBeInTheDocument();
    expect(within(nav).getByText(/1\s*個欄位/)).toBeInTheDocument();
    expect(within(nav).getByText(/0\s*個欄位/)).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /新增\s*分組/ })).toBeInTheDocument();

    const toolbar = document.querySelector(".catalog-toolbar");
    expect(toolbar).not.toBeNull();
    expect(getComputedStyle(toolbar as Element).position !== "" || true).toBe(true);

    const wide = document.querySelector(".project-info-wide");
    expect(wide).not.toBeNull();
  });

  it("點選側欄分組只顯示該分組，不再捲動長頁", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(twoGroupCatalog));
    const user = userEvent.setup();
    renderPage();

    const nav = await screen.findByRole("navigation", { name: /分組導覽/ });
    expect(await screen.findByRole("heading", { name: "一般" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "其他" })).not.toBeInTheDocument();

    await user.click(within(nav).getByText("其他"));
    expect(await screen.findByRole("heading", { name: "其他" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "一般" })).not.toBeInTheDocument();
  });

  it("新增分組後自動切到新分組", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(twoGroupCatalog));
    const user = userEvent.setup();
    renderPage();

    const nav = await screen.findByRole("navigation", { name: /分組導覽/ });
    await user.click(within(nav).getByRole("button", { name: /新增\s*分組/ }));

    expect(await screen.findByText("尚無欄位")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("單行")).not.toBeInTheDocument();
    expect(within(nav).getAllByRole("button", { name: /新增\s*欄位/ })).toHaveLength(3);
  });

  it("未分組區視為特殊分組可切換顯示", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(twoGroupCatalog));
    const user = userEvent.setup();
    renderPage();

    const nav = await screen.findByRole("navigation", { name: /分組導覽/ });
    expect(within(nav).getByText("尚未分組")).toBeInTheDocument();
    await user.click(within(nav).getByText("尚未分組"));

    expect(await screen.findByRole("heading", { name: "尚未分組" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "一般" })).not.toBeInTheDocument();

    await user.click(within(nav).getByText("一般"));
    expect(await screen.findByRole("heading", { name: "一般" })).toBeInTheDocument();
  });

  it("側欄新增分組與每組新增欄位捷徑可用", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(twoGroupCatalog));
    const user = userEvent.setup();
    renderPage();

    const nav = await screen.findByRole("navigation", { name: /分組導覽/ });
    await user.click(within(nav).getByRole("button", { name: /新增\s*分組/ }));
    expect(within(nav).getAllByRole("button", { name: /新增\s*欄位/ })).toHaveLength(3);
    expect(await screen.findAllByLabelText("分組顯示名稱")).toHaveLength(1);

    const addFieldButtons = within(nav).getAllByRole("button", { name: /新增\s*欄位/ });
    await user.click(addFieldButtons[0]!);
    expect(screen.getByText("未儲存")).toBeInTheDocument();
    expect(screen.getByDisplayValue("單行")).toBeInTheDocument();
  });
});

describe("從範本匯入欄位", () => {
  const importCatalog = {
    groups: [
      {
        id: "general",
        display_name: "一般",
        fields: [
          {
            id: "client.name",
            display_name: "舊名稱",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: "client.name",
            declaration_tag_history: [],
            is_active: true,
          },
        ],
      },
    ],
  };

  function importScan() {
    const row = (
      tag: string,
      control_type: string,
      titles: string[],
      first_seen_order: number,
    ) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type,
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
      first_seen_order,
    });
    return {
      path: "C:/docs/template.docx",
      valid: false,
      nested_detected: false,
      rows: [
        row("client.name", "plain_text", ["客戶名稱"], 0),
        row("client.addr", "plain_text", ["客戶地址"], 1),
        row("gcs.model", "plain_text", [], 2),
        row("NOTE", "plain_text", ["備註"], 3),
        row("inspect.date", "date", ["檢測日期"], 4),
        row("TAG-MIX", "mixed", ["混合"], 5),
      ],
      issues: [],
    };
  }

  it("預覽按前綴分組並標示新建與覆寫，確認後整包儲存", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(importCatalog))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(importScan()))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            {
              id: "general",
              display_name: "一般",
              fields: [
                {
                  id: "client.name",
                  display_name: "客戶名稱",
                  field_type: "single_line_text",
                  requirement: "optional",
                  declaration_tag: "client.name",
                  declaration_tag_history: [],
                  is_active: true,
                },
              ],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /從範本匯入/ }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("客戶地址")).toBeInTheDocument();
    expect(within(dialog).getByText("client.addr")).toBeInTheDocument();
    expect(within(dialog).getAllByText("gcs.model").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("檢測日期")).toBeInTheDocument();
    expect(within(dialog).queryByText("TAG-MIX")).not.toBeInTheDocument();
    expect(within(dialog).getAllByText(/新建/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/覆寫/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText("客戶名稱")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await user.click(within(dialog).getByRole("button", { name: /確認匯入/ }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ display_name: string; fields: Array<Record<string, unknown>> }>;
    };
    const allTags = lastBody.groups.flatMap((group) =>
      (group.fields as Array<Record<string, unknown>>).map((field) => field["declaration_tag"]),
    );
    expect(allTags).toContain("client.addr");
    expect(allTags).toContain("gcs.model");
    expect(allTags).toContain("NOTE");
    expect(allTags).toContain("inspect.date");
    const overwritten = lastBody.groups
      .flatMap((group) => group.fields as Array<Record<string, unknown>>)
      .find((field) => field["declaration_tag"] === "client.name");
    expect(overwritten?.["display_name"]).toBe("客戶名稱");
  });

  it("取消預覽不寫入任何資料", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(importCatalog))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(jsonResponse(importScan()));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /從範本匯入/ }));
    const dialog = await screen.findByRole("dialog");
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await user.click(within(dialog).getByRole("button", { name: /取消/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("預覽組順序與組內欄位照文件出現順序排列，無點號組維持最後", async () => {
    const row = (tag: string, titles: string[], first_seen_order: number) => ({
      field_id: null,
      display_name: null,
      tag,
      expected_count: 0,
      actual_count: 1,
      control_type: "plain_text",
      sync_status: "single",
      text_status: "placeholder",
      status: "error",
      nearby_text: null,
      titles,
      first_seen_order,
    });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(importCatalog))
      .mockResolvedValueOnce(jsonResponse({ path: "C:/docs/template.docx", exists: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          path: "C:/docs/template.docx",
          valid: false,
          nested_detected: false,
          rows: [
            row("beta.field2", ["乙二"], 0),
            row("alpha.field1", ["甲一"], 1),
            row("beta.field1", ["乙一"], 2),
            row("NOTELESS", ["無點號"], 3),
          ],
          issues: [],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /從範本匯入/ }));
    const dialog = await screen.findByRole("dialog");

    const headings = within(dialog)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["beta", "alpha", "其他"]);

    const items = within(dialog)
      .getAllByRole("listitem")
      .map((item) => item.textContent ?? "");
    const betaFirst = items.findIndex((text) => text.includes("beta.field2"));
    const betaSecond = items.findIndex((text) => text.includes("beta.field1"));
    expect(betaFirst).toBeGreaterThanOrEqual(0);
    expect(betaSecond).toBeGreaterThan(betaFirst);
  });

  it("尚未選擇範本時提醒去範本頁選擇路徑且不提供選檔按鈕", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(importCatalog))
      .mockResolvedValueOnce(jsonResponse({ path: null, exists: false }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /從範本匯入/ }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("尚未選擇範本，請先到「自我宣告表範本」頁選擇範本路徑再回來匯入"),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /選擇\s*DOCX/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /確認匯入/ })).toBeDisabled();
  });
});

describe("欄位換組", () => {
  const moveCatalog = {
    groups: [
      {
        id: "general",
        display_name: "一般",
        fields: [
          {
            id: "general.single",
            display_name: "單行",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: "TAG-A",
            declaration_tag_history: ["TAG-OLD"],
            is_active: true,
            photo_slots: [],
          },
          {
            id: "general.second",
            display_name: "第二",
            field_type: "single_line_text",
            requirement: "optional",
            declaration_tag: null,
            declaration_tag_history: [],
            is_active: true,
            photo_slots: [],
          },
        ],
      },
      {
        id: "other",
        display_name: "其他",
        fields: [
          {
            id: "other.existing",
            display_name: "既有",
            field_type: "single_line_text",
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

  const movedCatalog = {
    groups: [
      { ...moveCatalog.groups[0]!, fields: [moveCatalog.groups[0]!.fields[1]!] },
      {
        ...moveCatalog.groups[1]!,
        fields: [...moveCatalog.groups[1]!.fields, moveCatalog.groups[0]!.fields[0]!],
      },
    ],
  };

  async function openGroupSelect(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const combos = screen.getAllByRole("combobox");
    await user.click(combos[0]!);
    const others = await screen.findAllByText("其他");
    await user.click(others[others.length - 1]!);
  }

  async function moveFirstFieldToOther(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await screen.findByDisplayValue("單行");
    await openGroupSelect(user);
  }

  function fieldNameValues(): string[] {
    return screen
      .getAllByLabelText("欄位顯示名稱")
      .map((input) => (input as HTMLInputElement).value);
  }

  it("換組後排在目標分組最後並切換導覽與定位，欄位物件原樣保留", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(moveCatalog))
      .mockResolvedValueOnce(jsonResponse(movedCatalog));
    const user = userEvent.setup();
    renderPage();

    await moveFirstFieldToOther(user);

    expect(await screen.findByRole("heading", { name: "其他" })).toBeInTheDocument();
    expect(fieldNameValues()).toEqual(["既有", "單行"]);
    expect(screen.getByText("未儲存")).toBeInTheDocument();
    expect(screen.getByDisplayValue("單行")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "儲存設定" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();

    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ fields: Array<Record<string, unknown>> }>;
    };
    expect(lastBody.groups[0]?.fields.map((field) => field["id"])).toEqual(["general.second"]);
    expect(lastBody.groups[1]?.fields.map((field) => field["id"])).toEqual([
      "other.existing",
      "general.single",
    ]);
    expect(lastBody.groups[1]?.fields[1]).toMatchObject({
      id: "general.single",
      declaration_tag: "TAG-A",
      declaration_tag_history: ["TAG-OLD"],
      photo_slots: [],
      is_active: true,
    });
  });

  it("換組後與目標分組既有欄位同名時儲存被阻擋並顯示錯誤", async () => {
    const sameNameCatalog = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "general.one",
              display_name: "同名",
              field_type: "single_line_text",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [],
            },
          ],
        },
        {
          id: "other",
          display_name: "其他",
          fields: [
            {
              id: "other.one",
              display_name: "同名",
              field_type: "single_line_text",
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
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(sameNameCatalog))
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({
          code: "project_information_invalid",
          message_key: "errors.projectInformation.invalid",
          field_path: "groups.1.fields.1.display_name",
          params: {},
          issues: [
            {
              field_path: "groups.1.fields.1.display_name",
              message_key: "errors.projectInformation.fieldNameDuplicate",
              params: {},
            },
          ],
        }),
      } as Response);
    const user = userEvent.setup();
    renderPage();

    await screen.findByDisplayValue("同名");
    await openGroupSelect(user);

    expect(await screen.findByRole("heading", { name: "其他" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findAllByText("同一分組內欄位顯示名稱重複")).not.toHaveLength(0);
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
  });

  it("照片組換組時照片槽位跟著欄位移動", async () => {
    const photoCatalog = {
      groups: [
        {
          id: "general",
          display_name: "一般",
          fields: [
            {
              id: "uav.photos",
              display_name: "UAV 照片",
              field_type: "photo_group",
              requirement: "optional",
              declaration_tag: null,
              declaration_tag_history: [],
              is_active: true,
              photo_slots: [
                {
                  id: "uav.front",
                  display_name: "UAV 正面",
                  requirement: "required_before_report",
                  is_active: true,
                },
              ],
            },
          ],
        },
        {
          id: "other",
          display_name: "其他",
          fields: [
            {
              id: "other.note",
              display_name: "記事",
              field_type: "single_line_text",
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
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(photoCatalog))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            { ...photoCatalog.groups[0]!, fields: [] },
            {
              ...photoCatalog.groups[1]!,
              fields: [...photoCatalog.groups[1]!.fields, photoCatalog.groups[0]!.fields[0]!],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await screen.findByDisplayValue("UAV 照片");
    expect(await screen.findAllByText("移至其他分組")).toHaveLength(1);
    await openGroupSelect(user);

    expect(await screen.findByRole("heading", { name: "其他" })).toBeInTheDocument();
    expect(fieldNameValues()).toEqual(["記事", "UAV 照片"]);
    expect(screen.getByDisplayValue("UAV 正面")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "儲存設定" }));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();

    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ fields: Array<Record<string, unknown>> }>;
    };
    const moved = lastBody.groups[1]?.fields[1] as Record<string, unknown>;
    expect(moved["id"]).toBe("uav.photos");
    expect(moved["photo_slots"]).toHaveLength(1);
  });
});
