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
  release_date: "",
  doc_moda_no: "",
  doc_motc_no: "",
  status: "draft",
  structure_locked: false,
  locked_at: null,
  last_corrected_at: null,
  chapters: [] as DraftChapter[],
};

function chapter(chapterId: string, name: string, testItems: DraftChapter["test_items"] = []) {
  return { chapter_id: chapterId, name, test_items: testItems };
}

function testItem(
  testItemId: string,
  overrides: Partial<DraftChapter["test_items"][number]> = {},
): DraftChapter["test_items"][number] {
  return {
    test_item_id: testItemId,
    name: "測項",
    targets: ["UAV"],
    purpose: "目的",
    method: "方法",
    criteria: ["條件"],
    criteria_logic: "AND",
    ...overrides,
  };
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
  // Seed the inspection tools catalog so its fetch does not disturb the
  // expected fetch call sequences of these draft-editing tests.
  queryClient.setQueryData(["inspection-tools"], { tools: [] });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/standards/${standardVersionId}`]}>
        <Routes>
          <Route path="/standards" element={<p>規範清單</p>} />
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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

  it("規範資訊三欄位顯示格式提示", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(draft));
    renderPage();

    expect(await screen.findByText("格式 YYYY-MM-DD，例如 2026-01-15")).toBeInTheDocument();
    expect(
      screen.getByText("完整單行文字，例如 數位韌性字第1155000517號"),
    ).toBeInTheDocument();
    expect(screen.getByText("完整單行文字，例如 交航字第11500099111號")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "選擇日期" })).toBeInTheDocument();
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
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

describe("規範測項編輯", () => {
  it("在選定章節新增測項時建議編號、立即儲存並選取", async () => {
    const document = { ...draft, name: "規範", chapters: [chapter("6", "無人機系統")] };
    const created = testItem("6.1", {
      name: "",
      targets: [],
      purpose: "",
      method: "",
      criteria: [],
    });
    const updated = { ...document, chapters: [chapter("6", "無人機系統", [created])] };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6.*無人機系統/ }));
    await user.click(screen.getByRole("button", { name: "新增測項" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      chapters: [chapter("6", "無人機系統", [created])],
    });
    expect(screen.getByLabelText("測項 ID")).toHaveValue("6.1");
    expect(screen.getByRole("button", { name: /6\.1.*未命名測項/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("下一個測項編號依章節內既有最大尾碼遞增，且可人工修改", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("8.1", "地面控制系統", [testItem("8.1.1"), testItem("8.1.2")])],
    };
    const created = testItem("8.1.3", {
      name: "",
      targets: [],
      purpose: "",
      method: "",
      criteria: [],
    });
    const updated = {
      ...document,
      chapters: [chapter("8.1", "地面控制系統", [testItem("8.1.1"), testItem("8.1.2"), created])],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /8\.1.*地面控制系統/ }));
    await user.click(screen.getByRole("button", { name: "新增測項" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("測項 ID")).toHaveValue("8.1.3");

    const idInput = screen.getByLabelText("測項 ID");
    await user.clear(idInput);
    await user.type(idInput, "8.1.10");
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(
      (updateBody(fetchMock, 2) as { chapters: DraftChapter[] }).chapters[0]?.test_items[2]
        ?.test_item_id,
    ).toBe("8.1.10");
  });

  it("測項文字欄位在失去焦點時儲存", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統", [testItem("6.1")])],
    };
    const renamed = {
      ...document,
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.1", {
            name: "檢查項目",
            purpose: "確認目的\n第二行",
            method: "確認方法",
          }),
        ]),
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        jsonResponse({
          ...document,
          chapters: [chapter("6", "無人機系統", [testItem("6.1", { name: "檢查項目" })])],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          ...document,
          chapters: [
            chapter("6", "無人機系統", [
              testItem("6.1", { name: "檢查項目", purpose: "確認目的\n第二行" }),
            ]),
          ],
        }),
      )
      .mockResolvedValueOnce(jsonResponse(renamed));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6\.1.*測項/ }));

    const nameInput = screen.getByLabelText("測項名稱");
    await user.clear(nameInput);
    await user.type(nameInput, "檢查項目");
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(
      (updateBody(fetchMock, 1) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0],
    ).toEqual(testItem("6.1", { name: "檢查項目" }));

    const purposeInput = screen.getByLabelText("檢測目的");
    await user.clear(purposeInput);
    await user.type(purposeInput, "確認目的{enter}第二行");
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(
      (updateBody(fetchMock, 2) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.purpose,
    ).toBe("確認目的\n第二行");

    const methodInput = screen.getByLabelText("檢測方法");
    await user.clear(methodInput);
    await user.type(methodInput, "確認方法");
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(
      (updateBody(fetchMock, 3) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0],
    ).toEqual(renamed.chapters[0]?.test_items[0]);
  });

  it("適用對象與判定邏輯變更後立即儲存", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [
        chapter("6", "無人機系統", [testItem("6.1", { targets: [], criteria_logic: "AND" })]),
      ],
    };
    const withUav = {
      ...document,
      chapters: [chapter("6", "無人機系統", [testItem("6.1", { targets: ["UAV"] })])],
    };
    const withTargets = {
      ...document,
      chapters: [chapter("6", "無人機系統", [testItem("6.1", { targets: ["UAV", "GCS"] })])],
    };
    const withOr = {
      ...withTargets,
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.1", { targets: ["UAV", "GCS"], criteria_logic: "OR" }),
        ]),
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(withUav))
      .mockResolvedValueOnce(jsonResponse(withTargets))
      .mockResolvedValueOnce(jsonResponse(withOr));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6\.1.*測項/ }));

    await user.click(screen.getByRole("checkbox", { name: "UAV" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await user.click(await screen.findByRole("checkbox", { name: "GCS" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(
      (updateBody(fetchMock, 2) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.targets,
    ).toEqual(["UAV", "GCS"]);

    await user.click(screen.getByRole("radio", { name: "OR" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(
      (updateBody(fetchMock, 3) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.criteria_logic,
    ).toBe("OR");
  });

  it("測項上移與下移只在所屬章節內生效", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.1", { name: "甲" }),
          testItem("6.2", { name: "乙" }),
        ]),
        chapter("7", "其他系統", [testItem("7.1", { name: "丙" })]),
      ],
    };
    const reordered = {
      ...document,
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.2", { name: "乙" }),
          testItem("6.1", { name: "甲" }),
        ]),
        chapter("7", "其他系統", [testItem("7.1", { name: "丙" })]),
      ],
    };
    const restored = {
      ...document,
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.1", { name: "甲" }),
          testItem("6.2", { name: "乙" }),
        ]),
        chapter("7", "其他系統", [testItem("7.1", { name: "丙" })]),
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(reordered))
      .mockResolvedValueOnce(jsonResponse(restored));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6\.2.*乙/ }));
    expect(screen.getByRole("button", { name: "測項上移" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "測項下移" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "測項上移" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.2", { name: "乙" }),
          testItem("6.1", { name: "甲" }),
        ]),
        chapter("7", "其他系統", [testItem("7.1", { name: "丙" })]),
      ],
    });
    await waitFor(() => expect(screen.getByLabelText("測項 ID")).toHaveValue("6.2"));
    expect(screen.getByRole("button", { name: "測項上移" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "測項下移" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /6\.2.*乙/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.click(screen.getByRole("button", { name: "測項下移" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(
      (updateBody(fetchMock, 2) as { chapters: DraftChapter[] }).chapters[0]?.test_items,
    ).toEqual([testItem("6.1", { name: "甲" }), testItem("6.2", { name: "乙" })]);
    expect(
      (updateBody(fetchMock, 2) as { chapters: DraftChapter[] }).chapters[1]?.test_items,
    ).toEqual([testItem("7.1", { name: "丙" })]);
    expect(screen.getByRole("button", { name: /6\.2.*乙/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("判定標準可新增、編輯、排序與移除", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統", [testItem("6.1", { criteria: ["條件一", "條件二"] })])],
    };
    const added = {
      ...document,
      chapters: [
        chapter("6", "無人機系統", [testItem("6.1", { criteria: ["條件一", "條件二", ""] })]),
      ],
    };
    const filled = {
      ...document,
      chapters: [
        chapter("6", "無人機系統", [testItem("6.1", { criteria: ["條件一", "條件二", "條件三"] })]),
      ],
    };
    const reordered = {
      ...document,
      chapters: [
        chapter("6", "無人機系統", [testItem("6.1", { criteria: ["條件一", "條件三", "條件二"] })]),
      ],
    };
    const removed = {
      ...document,
      chapters: [chapter("6", "無人機系統", [testItem("6.1", { criteria: ["條件三", "條件二"] })])],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(added))
      .mockResolvedValueOnce(jsonResponse(filled))
      .mockResolvedValueOnce(jsonResponse(reordered))
      .mockResolvedValueOnce(jsonResponse(removed));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6\.1.*測項/ }));
    await user.click(screen.getByRole("button", { name: "新增判定標準" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(
      (updateBody(fetchMock, 1) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.criteria,
    ).toEqual(["條件一", "條件二", ""]);

    const thirdCriterion = await screen.findByLabelText("判定標準 3");
    await user.type(thirdCriterion, "條件三");
    await user.tab();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(
      (updateBody(fetchMock, 2) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.criteria,
    ).toEqual(["條件一", "條件二", "條件三"]);

    await user.click(screen.getByRole("button", { name: "將判定標準 3 上移" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(
      (updateBody(fetchMock, 3) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.criteria,
    ).toEqual(["條件一", "條件三", "條件二"]);

    await user.click(screen.getByRole("button", { name: "移除判定標準 1" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    expect(
      (updateBody(fetchMock, 4) as { chapters: DraftChapter[] }).chapters[0]?.test_items[0]
        ?.criteria,
    ).toEqual(["條件三", "條件二"]);
    expect(screen.queryByLabelText("判定標準 3")).not.toBeInTheDocument();
  });

  it("刪除測項前顯示內容並要求確認，取消時不變更", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [
        chapter("6", "無人機系統", [
          testItem("6.1", {
            name: "檢查項目",
            targets: ["UAV", "GCS"],
            purpose: "確認目的",
            method: "確認方法",
            criteria: ["條件一", "條件二"],
          }),
        ]),
      ],
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6\.1.*檢查項目/ }));
    await user.click(screen.getByRole("button", { name: "刪除測項" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("6.1")).toBeInTheDocument();
    expect(within(dialog).getByText("檢查項目")).toBeInTheDocument();
    expect(within(dialog).getByText("UAV")).toBeInTheDocument();
    expect(within(dialog).getByText("GCS")).toBeInTheDocument();
    expect(within(dialog).getByText("確認目的")).toBeInTheDocument();
    expect(within(dialog).getByText("確認方法")).toBeInTheDocument();
    expect(within(dialog).getByText("條件一")).toBeInTheDocument();
    expect(within(dialog).getByText("條件二")).toBeInTheDocument();
    expect(within(dialog).getByText("此測項的內容將一併移除，且無法復原。")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "取消" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("測項 ID")).toHaveValue("6.1");
    expect(screen.getByRole("button", { name: /6\.1.*檢查項目/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("確認刪除測項後送出不含該測項的草稿並回到章節", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統", [testItem("6.1"), testItem("6.2")])],
    };
    const updated = {
      ...document,
      chapters: [chapter("6", "無人機系統", [testItem("6.2")])],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(updated));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /6\.1.*測項/ }));
    await user.click(screen.getByRole("button", { name: "刪除測項" }));
    await user.click(await screen.findByRole("button", { name: "確認刪除" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(updateBody(fetchMock, 1)).toEqual({
      name: "規範",
      standard_id: "",
      version: "",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      chapters: [chapter("6", "無人機系統", [testItem("6.2")])],
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /6\.1.*測項/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("章節 ID")).toHaveValue("6");
  });

  it("刪除測項寫入失敗時保留測項與選取", async () => {
    const document = {
      ...draft,
      name: "規範",
      chapters: [chapter("6", "無人機系統", [testItem("6.1"), testItem("6.2")])],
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

    await user.click(await screen.findByRole("button", { name: /6\.1.*測項/ }));
    await user.click(screen.getByRole("button", { name: "刪除測項" }));
    await user.click(await screen.findByRole("button", { name: "確認刪除" }));

    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(await screen.findByText("檢測規範儲存失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /6\.1.*測項/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByLabelText("測項 ID")).toHaveValue("6.1");
  });
});

function lockedDocument() {
  return {
    ...draft,
    name: "規範",
    standard_id: "uav-security",
    version: "1.0",
    release_date: "2026-01-15",
    doc_moda_no: "數位韌性字第1155000517號",
    doc_motc_no: "交航字第11500099111號",
    status: "active",
    structure_locked: true,
    locked_at: "2026-03-01T00:00:00Z",
    chapters: [chapter("6", "無人機系統", [testItem("6.1.1")])],
  };
}

describe("規範文字勘誤", () => {
  it("鎖定版本只允許修改文字，確認畫面列出舊值與新值後送出稀疏修補", async () => {
    const document = lockedDocument();
    const corrected = {
      ...document,
      last_corrected_at: "2026-03-05T02:05:00+08:00",
      chapters: [chapter("6", "無人機系統 修正", [testItem("6.1.1", { purpose: "修正後目的" })])],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(corrected));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "文字勘誤" }));

    expect(screen.getByLabelText("規範名稱")).toBeEnabled();
    expect(screen.getByLabelText("規範識別碼")).toBeDisabled();
    expect(screen.getByLabelText("版本")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /6.*無人機系統/ }));
    expect(screen.getByLabelText("章節 ID")).toBeDisabled();
    const chapterName = screen.getByLabelText("章節名稱");
    await user.clear(chapterName);
    await user.type(chapterName, "無人機系統 修正");
    expect(
      within(screen.getByRole("button", { name: /6.*無人機系統 修正/ })).getByText("已修改"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /6\.1\.1.*測項/ }));
    expect(screen.getByLabelText("測項 ID")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "UAV" })).toBeDisabled();
    const purpose = screen.getByLabelText("檢測目的");
    await user.clear(purpose);
    await user.type(purpose, "修正後目的");
    expect(screen.getByRole("button", { name: /6\.1\.1.*測項/ })).toHaveTextContent("已修改");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "儲存勘誤" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("確認勘誤")).toBeInTheDocument();
    expect(within(dialog).getByText("無人機系統")).toBeInTheDocument();
    expect(within(dialog).getByText("無人機系統 修正")).toBeInTheDocument();
    expect(within(dialog).getByText("目的")).toBeInTheDocument();
    expect(within(dialog).getByText("修正後目的")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "儲存勘誤" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/standards/${standardVersionId}/errata`);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ method: "PATCH" }));
    expect(updateBody(fetchMock, 1)).toEqual({
      chapters: [
        {
          chapter_id: "6",
          name: { old: "無人機系統", new: "無人機系統 修正" },
          test_items: [
            {
              test_item_id: "6.1.1",
              purpose: { old: "目的", new: "修正後目的" },
              criteria: [],
            },
          ],
        },
      ],
    });
    expect(await screen.findByRole("button", { name: "文字勘誤" })).toBeInTheDocument();
  });

  it("勘誤文字經整理後為空白時阻擋儲存並標示欄位", async () => {
    const document = lockedDocument();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "文字勘誤" }));
    await user.click(screen.getByRole("button", { name: /6\.1\.1.*測項/ }));
    const purpose = screen.getByLabelText("檢測目的");
    await user.clear(purpose);
    await user.type(purpose, "   ");

    await user.click(screen.getByRole("button", { name: "儲存勘誤" }));

    expect(await screen.findByText("勘誤內容不可空白，請修正標示的欄位")).toBeInTheDocument();
    expect(screen.getByLabelText("檢測目的")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("切換章節與測項不會寫入後端，並保留全部待儲存勘誤", async () => {
    const document = lockedDocument();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "文字勘誤" }));
    await user.click(screen.getByRole("button", { name: /6.*無人機系統/ }));
    const chapterName = screen.getByLabelText("章節名稱");
    await user.clear(chapterName);
    await user.type(chapterName, "新章節名稱");

    await user.click(screen.getByRole("button", { name: /6\.1\.1.*測項/ }));
    const method = screen.getByLabelText("檢測方法");
    await user.clear(method);
    await user.type(method, "新方法");

    await user.click(screen.getByRole("button", { name: "規範資訊" }));
    await user.click(screen.getByRole("button", { name: /6.*新章節名稱/ }));

    expect(screen.getByLabelText("章節名稱")).toHaveValue("新章節名稱");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("確認畫面可返回編輯，且不送出任何勘誤", async () => {
    const document = lockedDocument();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "文字勘誤" }));
    await user.click(screen.getByRole("button", { name: /6\.1\.1.*測項/ }));
    const purpose = screen.getByLabelText("檢測目的");
    await user.clear(purpose);
    await user.type(purpose, "修正後目的");

    await user.click(screen.getByRole("button", { name: "儲存勘誤" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "返回編輯" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("檢測目的")).toHaveValue("修正後目的");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("有未儲存勘誤時取消勘誤需要確認，放棄後回到唯讀", async () => {
    const document = lockedDocument();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "文字勘誤" }));
    await user.click(screen.getByRole("button", { name: /6.*無人機系統/ }));
    const chapterName = screen.getByLabelText("章節名稱");
    await user.clear(chapterName);
    await user.type(chapterName, "未儲存的章節名稱");

    await user.click(screen.getByRole("button", { name: "取消勘誤" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("尚未儲存的勘誤內容將不會保留。")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "返回編輯" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("章節名稱")).toHaveValue("未儲存的章節名稱");

    await user.click(screen.getByRole("button", { name: "取消勘誤" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "放棄勘誤" }),
    );

    expect(await screen.findByRole("button", { name: "文字勘誤" })).toBeInTheDocument();
    expect(screen.queryByText("勘誤模式")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("後端驗證失敗時保留確認畫面與輸入內容", async () => {
    const document = lockedDocument();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_errata_invalid",
          message_key: "errors.standards.errataInvalid",
          field_path: "chapters.0.test_items.0.purpose",
          params: {},
          issues: [
            {
              field_path: "chapters.0.test_items.0.purpose",
              message_key: "errors.standards.errataOutdated",
              params: {},
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "文字勘誤" }));
    await user.click(screen.getByRole("button", { name: /6\.1\.1.*測項/ }));
    const purpose = screen.getByLabelText("檢測目的");
    await user.clear(purpose);
    await user.type(purpose, "修正後目的");

    await user.click(screen.getByRole("button", { name: "儲存勘誤" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "儲存勘誤" }));

    expect(
      await within(dialog).findByText("規範文字已被修改，請重新載入後再勘誤"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "返回編輯" }));

    expect(screen.getByLabelText("檢測目的")).toHaveValue("修正後目的");
    expect(screen.getByLabelText("檢測目的")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByText("規範文字已被修改，請重新載入後再勘誤").length).toBeGreaterThan(0);
  });
});

describe("規範版本生命週期", () => {
  it("啟用前先等待最新草稿儲存完成，成功後切換為唯讀", async () => {
    const document = {
      ...draft,
      name: "",
      standard_id: "uav-security",
      version: "1.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
    };
    const saved = { ...document, name: "規範" };
    const active = { ...saved, status: "active" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(saved))
      .mockResolvedValueOnce(jsonResponse(active));
    const user = userEvent.setup();
    renderPage();

    const nameInput = await screen.findByLabelText("規範名稱");
    await user.type(nameInput, "規範");
    await user.click(screen.getByRole("button", { name: "啟用" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ method: "PUT" }));
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`/api/standards/${standardVersionId}/activate`);
    expect(fetchMock.mock.calls[2]?.[1]).toEqual(expect.objectContaining({ method: "POST" }));
    await waitFor(() => expect(nameInput).toBeDisabled());
    expect(screen.getByRole("button", { name: "退回草稿" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "啟用" })).not.toBeInTheDocument();
  });

  it("啟用驗證失敗時集中顯示所有錯誤並選取第一個錯誤欄位", async () => {
    const document = {
      ...draft,
      standard_id: "uav-security",
      version: "1.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_invalid",
          message_key: "errors.standards.invalidForActivation",
          field_path: "name",
          params: {},
          issues: [
            {
              field_path: "name",
              message_key: "errors.standards.nameRequired",
              params: {},
            },
            {
              field_path: "chapters",
              message_key: "errors.standards.chapterRequired",
              params: {},
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "啟用" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("請填寫規範名稱")).toBeInTheDocument();
    expect(screen.getByText("至少需要一個檢測章節")).toBeInTheDocument();
    expect(screen.getByText("規範尚未完成，請修正以下欄位後再啟用")).toBeInTheDocument();
    expect(screen.getByLabelText("規範名稱")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "規範資訊" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("點選集中錯誤清單可切換到對應章節", async () => {
    const document = {
      ...draft,
      name: "規範",
      standard_id: "uav-security",
      version: "1.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      chapters: [chapter("6", "無人機系統", [testItem("6.1")])],
    };
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_invalid",
          message_key: "errors.standards.invalidForActivation",
          field_path: "chapters.0.name",
          params: {},
          issues: [
            {
              field_path: "chapters.0.name",
              message_key: "errors.standards.chapterNameRequired",
              params: {},
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "啟用" }));
    await user.click(await screen.findByRole("button", { name: "請填寫章節名稱" }));

    expect(screen.getByLabelText("章節名稱")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("章節名稱")).toHaveValue("無人機系統");
  });

  it("已啟用且未鎖定的版本為唯讀，退回草稿後可繼續編輯", async () => {
    const document = {
      ...draft,
      name: "規範",
      standard_id: "uav-security",
      version: "1.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      status: "active",
    };
    const returned = { ...document, status: "draft" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(returned));
    const user = userEvent.setup();
    renderPage();

    const nameInput = await screen.findByLabelText("規範名稱");
    expect(nameInput).toBeDisabled();
    expect(screen.queryByRole("button", { name: "新增章節" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "退回草稿" }));

    await waitFor(() => expect(nameInput).toBeEnabled());
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `/api/standards/${standardVersionId}/return-to-draft`,
    );
    expect(screen.getByRole("button", { name: "新增章節" })).toBeInTheDocument();
  });

  it("已鎖定版本可停用並重新啟用，且不提供刪除", async () => {
    const document = {
      ...draft,
      name: "規範",
      standard_id: "uav-security",
      version: "1.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      status: "active",
      structure_locked: true,
      locked_at: "2026-03-01T00:00:00Z",
    };
    const inactive = { ...document, status: "inactive" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(inactive))
      .mockResolvedValueOnce(jsonResponse(document));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("button", { name: "停用" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "刪除版本" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "停用" }));

    await user.click(await screen.findByRole("button", { name: "重新啟用" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/standards/${standardVersionId}/deactivate`);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`/api/standards/${standardVersionId}/activate`);
    expect(screen.getByRole("button", { name: "停用" })).toBeInTheDocument();
  });

  it("建立新版本時以建議版本開啟複製草稿，且沿用來源規範識別碼", async () => {
    const document = {
      ...draft,
      name: "規範",
      standard_id: "uav-security",
      version: "1.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      chapters: [chapter("6", "無人機系統", [testItem("6.1")])],
    };
    const copied = {
      ...document,
      standard_version_id: "00000000-0000-0000-0000-000000000099",
      version: "2.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
      copied_from_standard_version_id: standardVersionId,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(jsonResponse(copied))
      .mockResolvedValueOnce(jsonResponse(copied));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "建立新版本" }));

    const dialog = await screen.findByRole("dialog");
    const versionInput = within(dialog).getByLabelText("新版本");
    expect(versionInput).toHaveValue("1.1");
    await user.clear(versionInput);
    await user.type(versionInput, "2.0");
    await user.click(within(dialog).getByRole("button", { name: "建立" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/standards/${standardVersionId}/copy`);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ version: "2.0" });
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "/api/standards/00000000-0000-0000-0000-000000000099",
    );
    expect(await screen.findByLabelText("版本")).toHaveValue("2.0");
    expect(screen.getByLabelText("規範識別碼")).toBeDisabled();
  });

  it("刪除版本前顯示識別資訊並在確認後回到規範清單", async () => {
    const document = {
      ...draft,
      name: "待刪除規範",
      standard_id: "uav-security",
      version: "3.0",
      release_date: "",
      doc_moda_no: "",
      doc_motc_no: "",
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce({ ok: true, status: 204 } as Response);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "刪除版本" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("待刪除規範")).toBeInTheDocument();
    expect(within(dialog).getByText("uav-security")).toBeInTheDocument();
    expect(within(dialog).getByText("3.0")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "確認刪除" }));

    expect(await screen.findByText("規範清單")).toBeInTheDocument();
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/standards/${standardVersionId}`);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ method: "DELETE" }));
  });

  it("複製草稿的規範識別碼固定沿用來源", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        ...draft,
        standard_id: "uav-security",
        version: "1.1",
        release_date: "",
        doc_moda_no: "",
        doc_motc_no: "",
        copied_from_standard_version_id: standardVersionId,
      }),
    );
    renderPage();

    expect(await screen.findByLabelText("規範識別碼")).toBeDisabled();
    expect(screen.getByLabelText("版本")).toBeEnabled();
  });
});
