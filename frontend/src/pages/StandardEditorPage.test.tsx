import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { StandardEditorPage } from "./StandardEditorPage";

const standardVersionId = "00000000-0000-0000-0000-000000000001";

type DraftChapter = {
  chapter_id: string;
  name: string;
  test_items: {
    test_item_id: string;
    name: string;
    targets: ("UAV" | "GCS")[];
    purpose: string;
    method: string;
    criteria: string[];
    criteria_logic: "AND" | "OR";
  }[];
};

const draft = {
  standard_version_id: standardVersionId,
  standard_id: "",
  name: "",
  version: "",
  status: "draft",
  structure_locked: false,
  locked_at: null,
  last_corrected_at: null,
  chapters: [] as DraftChapter[],
};

function chapter(chapterId: string, name: string, testItems: DraftChapter["test_items"] = []) {
  return { chapter_id: chapterId, name, test_items: testItems };
}

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(body: unknown, status = 422): Response {
  return { ok: false, status, json: async () => body } as Response;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/standards/${standardVersionId}`]}>
        <Routes>
          <Route path="/standards/:standardVersionId" element={<StandardEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function updateBody(fetchMock: ReturnType<typeof vi.spyOn>, callIndex: number): unknown {
  const call = fetchMock.mock.calls[callIndex];
  return JSON.parse(String(call?.[1]?.body));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("規範草稿身分編輯", () => {
  it("欄位失去焦點時儲存整份草稿並顯示已儲存狀態", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(draft))
      .mockResolvedValueOnce(jsonResponse({ ...draft, version: "1.0" }));
    const user = userEvent.setup();
    renderPage();

    const versionInput = await screen.findByLabelText("版本");
    await user.type(versionInput, "1.0");
    expect(screen.getByText("未儲存")).toBeInTheDocument();

    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/standards/${standardVersionId}`);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ method: "PUT" }));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "",
      standard_id: "",
      version: "1.0",
      chapters: [],
    });
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("儲存失敗時在對應欄位顯示錯誤並保留輸入內容", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(draft))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_draft_invalid",
          message_key: "errors.standards.versionInvalid",
          field_path: "version",
          params: {},
        }),
      );
    const user = userEvent.setup();
    renderPage();

    const versionInput = await screen.findByLabelText("版本");
    await user.type(versionInput, "1.02");
    await user.tab();

    expect(
      await screen.findByText("版本須為句點分隔的數字，且各段不得有前導零"),
    ).toBeInTheDocument();
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
    expect(versionInput).toHaveValue("1.02");
    expect(versionInput).toHaveAttribute("aria-invalid", "true");
  });

  it("有未儲存變更時，重新載入頁面會先警告", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(draft));
    const user = userEvent.setup();
    renderPage();

    await user.type(await screen.findByLabelText("版本"), "1.0");

    const warning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(warning);

    expect(warning.defaultPrevented).toBe(true);
  });

  it("儲存成功後顯示後端整理過的內容", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(draft))
      .mockResolvedValueOnce(jsonResponse({ ...draft, name: "無人機 資安" }));
    const user = userEvent.setup();
    renderPage();

    const nameInput = await screen.findByLabelText("規範名稱");
    await user.type(nameInput, "  無人機  資安  ");
    expect(nameInput).toHaveValue("  無人機  資安  ");

    await user.tab();

    await waitFor(() => expect(nameInput).toHaveValue("無人機 資安"));
  });

  it("規範資訊面板顯示唯讀的生命週期資訊", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        ...draft,
        status: "active",
        structure_locked: true,
        locked_at: "2026-03-01T00:00:00Z",
        last_corrected_at: "2026-03-04T02:05:00Z",
      }),
    );
    renderPage();

    expect(await screen.findByLabelText("規範名稱")).toBeInTheDocument();
    expect(screen.getByText("啟用")).toBeInTheDocument();
    expect(screen.getByText("已鎖定")).toBeInTheDocument();
    expect(screen.getByText("2026-03-04 10:05")).toBeInTheDocument();
  });
});

describe("規範章節編輯", () => {
  it("開啟時選取規範資訊，點選目錄後只顯示該章節內容", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [
        chapter("6", "無人機系統"),
        chapter("8.1", "地面控制系統", [
          {
            test_item_id: "8.1.1",
            name: "測項",
            targets: ["GCS"],
            purpose: "",
            method: "",
            criteria: [],
            criteria_logic: "AND",
          },
        ]),
      ],
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByLabelText("規範名稱")).toHaveValue("規範");
    expect(screen.getByRole("button", { name: "規範資訊" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.click(screen.getByRole("button", { name: /8\.1.*地面控制系統/ }));

    expect(screen.getByLabelText("章節 ID")).toHaveValue("8.1");
    expect(screen.getByLabelText("章節名稱")).toHaveValue("地面控制系統");
    expect(screen.queryByLabelText("規範名稱")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("章節 ID 與名稱在失去焦點時儲存於整份草稿", async () => {
    const document = { ...draft, name: "規範", chapters: [chapter("6", "無人機系統")] };
    const renamedId = {
      ...document,
      chapters: [chapter("6.1", "無人機系統")],
    };
    const renamed = {
      ...document,
      chapters: [chapter("6.1", "無人機系統檢測")],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(renamedId))
      .mockResolvedValueOnce(jsonResponse(renamed));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));

    const idInput = screen.getByLabelText("章節 ID");
    await user.clear(idInput);
    await user.type(idInput, "6.1");
    expect(screen.getByText("未儲存")).toBeInTheDocument();
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      chapters: [chapter("6.1", "無人機系統")],
    });
    expect(await screen.findByText("已儲存")).toBeInTheDocument();

    const nameInput = screen.getByLabelText("章節名稱");
    await user.clear(nameInput);
    await user.type(nameInput, "無人機系統檢測");
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(updateBody(fetchMock, 2)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      chapters: [chapter("6.1", "無人機系統檢測")],
    });
    await waitFor(() => expect(nameInput).toHaveValue("無人機系統檢測"));
  });

  it("新增章節會附加於目錄末端、立即選取並儲存", async () => {
    const document = { ...draft, name: "規範", chapters: [chapter("6", "無人機系統")] };
    const updated = {
      ...document,
      chapters: [chapter("6", "無人機系統"), chapter("", "")],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "新增章節" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      chapters: [chapter("6", "無人機系統"), chapter("", "")],
    });
    expect(screen.getByLabelText("章節 ID")).toHaveValue("");
    expect(screen.getByRole("button", { name: /未設定章節 ID/ })).toBeInTheDocument();
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("上移與下移按鈕立即送出新的章節順序並跟隨選取", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統"), chapter("8.1", "地面控制系統")],
    };
    const updated = {
      ...document,
      chapters: [chapter("8.1", "地面控制系統"), chapter("6", "無人機系統")],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    expect(screen.getByRole("button", { name: "上移" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "下移" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      chapters: [chapter("8.1", "地面控制系統"), chapter("6", "無人機系統")],
    });
    await waitFor(() => expect(screen.getByLabelText("章節 ID")).toHaveValue("6"));
    expect(screen.getByRole("button", { name: "下移" })).toBeDisabled();
  });

  it("切換選取項目會等待儲存完成才更換內容", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統"), chapter("8.1", "地面控制系統")],
    };
    const updated = {
      ...document,
      chapters: [chapter("6", "無人機系統檢測"), chapter("8.1", "地面控制系統")],
    };
    let resolveSave: (response: Response) => void = () => undefined;
    const pendingSave = new Promise<Response>((resolve) => {
      resolveSave = resolve;
    });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockReturnValueOnce(pendingSave);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    const nameInput = screen.getByLabelText("章節名稱");
    await user.clear(nameInput);
    await user.type(nameInput, "無人機系統檢測");

    await user.click(screen.getByRole("button", { name: /8\.1.*地面控制系統/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("章節 ID")).toHaveValue("6");
    expect(screen.getByText("儲存中")).toBeInTheDocument();

    resolveSave(jsonResponse(updated));

    expect(await screen.findByLabelText("章節 ID")).toHaveValue("8.1");
    expect(screen.getByLabelText("章節名稱")).toHaveValue("地面控制系統");
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("儲存失敗時保留原選取項目與輸入內容", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統"), chapter("8.1", "地面控制系統")],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_draft_invalid",
          message_key: "errors.standards.chapterIdInvalid",
          field_path: "chapters.0.chapter_id",
          params: {},
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    const idInput = screen.getByLabelText("章節 ID");
    await user.clear(idInput);
    await user.type(idInput, "6A");

    await user.click(screen.getByRole("button", { name: /8\.1.*地面控制系統/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(screen.getByLabelText("章節 ID")).toHaveValue("6A");
    expect(
      screen.getByText("章節 ID 只能使用數字與句點，且句點不得連續、開頭或結尾"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("章節名稱")).not.toHaveValue("地面控制系統");
    expect(screen.getByRole("button", { name: /8\.1.*地面控制系統/ })).not.toHaveAttribute(
      "aria-current",
    );

    await user.clear(idInput);
    await user.type(idInput, "6");
    await user.tab();

    await waitFor(() => expect(screen.getByText("已儲存")).toBeInTheDocument());
    expect(
      screen.queryByText("章節 ID 只能使用數字與句點，且句點不得連續、開頭或結尾"),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("欄位驗證失敗時在目錄標示該章節有錯誤", async () => {
    const document = { ...draft, name: "規範", chapters: [chapter("6", "無人機系統")] };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_draft_invalid",
          message_key: "errors.standards.chapterIdInvalid",
          field_path: "chapters.0.chapter_id",
          params: {},
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    const idInput = screen.getByLabelText("章節 ID");
    await user.clear(idInput);
    await user.type(idInput, "6A");
    await user.tab();

    const navItem = await screen.findByRole("button", { name: /6A/ });
    expect(within(navItem).getByText("錯誤")).toBeInTheDocument();
  });

  it("暫時性儲存失敗後切換章節會重試並儲存成功", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統"), chapter("8.1", "地面控制系統")],
    };
    const updated = {
      ...document,
      chapters: [chapter("6", "無人機系統檢測"), chapter("8.1", "地面控制系統")],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse(
          {
            code: "standard_write_failed",
            message_key: "errors.standards.writeFailed",
            field_path: null,
            params: {},
          },
          500,
        ),
      )
      .mockResolvedValueOnce(
        errorResponse(
          {
            code: "standard_write_failed",
            message_key: "errors.standards.writeFailed",
            field_path: null,
            params: {},
          },
          500,
        ),
      )
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    const nameInput = screen.getByLabelText("章節名稱");
    await user.clear(nameInput);
    await user.type(nameInput, "無人機系統檢測");

    await user.click(screen.getByRole("button", { name: /8\.1.*地面控制系統/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(screen.getByLabelText("章節 ID")).toHaveValue("6");

    await user.click(screen.getByRole("button", { name: /8\.1.*地面控制系統/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(updateBody(fetchMock, 3)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      chapters: [chapter("6", "無人機系統檢測"), chapter("8.1", "地面控制系統")],
    });
    await waitFor(() => expect(screen.getByLabelText("章節 ID")).toHaveValue("8.1"));
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("刪除章節前列出內容並要求確認，取消時不變更", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [
        chapter("6", "無人機系統", [
          {
            test_item_id: "6.1.1",
            name: "檢查項目",
            targets: ["UAV"],
            purpose: "",
            method: "",
            criteria: [],
            criteria_logic: "AND",
          },
        ]),
      ],
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    await user.click(screen.getByRole("button", { name: "刪除章節" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("6")).toBeInTheDocument();
    expect(within(dialog).getByText("無人機系統")).toBeInTheDocument();
    expect(within(dialog).getByText("1 個測項")).toBeInTheDocument();
    expect(within(dialog).getByText("6.1.1 檢查項目")).toBeInTheDocument();
    expect(within(dialog).getByText("此章節的測項將一併刪除，且無法復原。")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "取消" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /6.*無人機系統/ })).toBeInTheDocument();
    expect(screen.getByLabelText("章節 ID")).toHaveValue("6");
  });

  it("確認刪除後送出不含該章節的草稿", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統"), chapter("8.1", "地面控制系統")],
    };
    const updated = { ...document, chapters: [chapter("8.1", "地面控制系統")] };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    await user.click(screen.getByRole("button", { name: "刪除章節" }));
    await user.click(await screen.findByRole("button", { name: "確認刪除" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      chapters: [chapter("8.1", "地面控制系統")],
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /6.*無人機系統/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("章節 ID")).toHaveValue("8.1");
  });

  it("刪除寫入失敗時不呈現已刪除的假象", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統"), chapter("8.1", "地面控制系統")],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse(
          {
            code: "standard_write_failed",
            message_key: "errors.standards.writeFailed",
            field_path: null,
            params: {},
          },
          500,
        ),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    await user.click(screen.getByRole("button", { name: "刪除章節" }));
    await user.click(await screen.findByRole("button", { name: "確認刪除" }));

    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(await screen.findByText("檢測規範儲存失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /6.*無人機系統/ })).toBeInTheDocument();
    expect(screen.getByLabelText("章節 ID")).toHaveValue("6");
  });
});
