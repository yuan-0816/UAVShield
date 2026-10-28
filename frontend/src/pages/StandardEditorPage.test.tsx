import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { StandardEditorPage } from "./StandardEditorPage";

const standardVersionId = "00000000-0000-0000-0000-000000000001";

const draft = {
  standard_version_id: standardVersionId,
  standard_id: "",
  name: "",
  version: "",
  status: "draft",
  structure_locked: false,
  locked_at: null,
  last_corrected_at: null,
  chapters: [],
};

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(body: unknown): Response {
  return { ok: false, status: 422, json: async () => body } as Response;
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("規範草稿身分編輯", () => {
  it("欄位失去焦點時儲存並顯示已儲存狀態", async () => {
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
    const updateCall = fetchMock.mock.calls[1];
    expect(updateCall?.[0]).toBe(`/api/standards/${standardVersionId}`);
    expect(updateCall?.[1]).toEqual(
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ name: "", standard_id: "", version: "1.0" }),
      }),
    );
    expect(await screen.findByText("已儲存")).toBeInTheDocument();
  });

  it("儲存失敗時在對應欄位顯示錯誤並保留輸入內容", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(draft))
      .mockResolvedValueOnce(
        errorResponse({
          code: "standard_identity_invalid",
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
});
