import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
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

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    const groupIdInputs = await screen.findAllByLabelText("分組 ID");
    await user.type(groupIdInputs[0]!, "client");
    await user.type(screen.getByLabelText("分組顯示名稱"), "委託方");
    await user.click(screen.getByRole("button", { name: "新增欄位" }));

    await user.type(screen.getByLabelText("欄位 ID"), "client.name");
    await user.type(screen.getByLabelText("欄位顯示名稱"), "委託單位");
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/project-information/catalog",
      expect.objectContaining({ method: "PUT" }),
    );
    const lastBody = JSON.parse((fetchMock.mock.lastCall?.[1] as RequestInit)?.body as string) as {
      groups: Array<{ fields: Array<Record<string, unknown>> }>;
    };
    expect(lastBody.groups[0]?.fields[0]?.["requirement"]).toBe("optional");
    expect(lastBody.groups[0]?.fields[0]?.["is_active"]).toBe(true);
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

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findAllByText("分組 ID 重複")).not.toHaveLength(0);
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
  });

  it("輸入分組 ID 與欄位 ID 時焦點不跳走", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ groups: [] }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    await user.type((await screen.findAllByLabelText("分組 ID"))[0]!, "abc");
    expect((await screen.findAllByLabelText("分組 ID"))[0]).toHaveFocus();
    expect(((await screen.findAllByLabelText("分組 ID"))[0] as HTMLInputElement).value).toBe(
      "abc",
    );

    await user.click(screen.getByRole("button", { name: "新增欄位" }));
    await user.type(screen.getByLabelText("欄位 ID"), "abc.def");
    expect(screen.getByLabelText("欄位 ID")).toHaveFocus();
    expect((screen.getByLabelText("欄位 ID") as HTMLInputElement).value).toBe("abc.def");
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

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    const groupIdInputs = await screen.findAllByLabelText("分組 ID");
    await user.type(groupIdInputs[0]!, "general");
    await user.type(screen.getByLabelText("分組顯示名稱"), "一般");
    await user.click(screen.getByRole("button", { name: "新增欄位" }));

    await user.type(screen.getByLabelText("欄位 ID"), "general.date");
    await user.type(screen.getByLabelText("欄位顯示名稱"), "日期");

    const combos = screen.getAllByRole("combobox");
    expect(combos).toHaveLength(5);

    await user.click(combos[0]!);
    await user.click(await screen.findByText("日期"));
    await user.click(combos[1]!);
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

    await screen.findByLabelText("欄位 ID");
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

describe("固定照片組與照片槽位", () => {
  it("缺少固定照片組時顯示尚未分組並可放入既有分組", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ groups: [] }));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    const groupIdInputs = await screen.findAllByLabelText("分組 ID");
    await user.type(groupIdInputs[0]!, "basic");
    await user.type(screen.getByLabelText("分組顯示名稱"), "基本");

    expect(await screen.findByText("尚未分組")).toBeInTheDocument();
    expect(screen.getByText("UAV 照片 (uav.photos)")).toBeInTheDocument();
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
