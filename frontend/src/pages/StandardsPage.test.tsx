import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { StandardsPage } from "./StandardsPage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/standards"]}>
        <Routes>
          <Route path="/standards" element={<StandardsPage />} />
          <Route path="/standards/:standardVersionId" element={<p>規範編輯器</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const draftSummary = {
  standard_version_id: "00000000-0000-0000-0000-000000000001",
  name: "無人機資安",
  version: "1.10",
  release_date: "2026-01-15",
  doc_moda_no: "數位韌性字第1155000517號",
  doc_motc_no: "交航字第11500099111號",
  status: "draft",
  structure_locked: false,
  locked_at: null,
  last_corrected_at: null,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("檢測規範清單", () => {
  it("依規範分組並以文字顯示狀態、結構鎖定及最近勘誤時間", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        groups: [
          {
            standard_id: "uav-security",
            versions: [
              {
                ...draftSummary,
                last_corrected_at: "2026-10-28T14:05:00+08:00",
              },
              {
                ...draftSummary,
                standard_version_id: "00000000-0000-0000-0000-000000000002",
                name: "無人機資安",
                version: "1.2",
                status: "active",
                structure_locked: true,
              },
            ],
          },
          {
            standard_id: "",
            versions: [
              {
                ...draftSummary,
                standard_version_id: "00000000-0000-0000-0000-000000000003",
                name: "",
                version: "",
              },
            ],
          },
        ],
      }),
    );
    renderPage();

    expect(await screen.findByRole("heading", { name: "無人機資安" })).toBeInTheDocument();
    expect(screen.getByText("1.10")).toBeInTheDocument();
    expect(screen.getByText("2026-10-28 14:05")).toBeInTheDocument();
    expect(screen.getAllByText("草稿")).toHaveLength(2);
    expect(screen.getByText("啟用")).toBeInTheDocument();
    expect(screen.getByText("已鎖定")).toBeInTheDocument();
    expect(screen.getAllByText("未鎖定")).toHaveLength(2);
    expect(screen.getAllByText("無")).toHaveLength(2);
    expect(screen.getByText("未設定規範識別碼")).toBeInTheDocument();
    expect(screen.getAllByText("未命名規範")).toHaveLength(2);
    expect(screen.getByText("未設定")).toBeInTheDocument();
  });

  it("建立空白草稿後直接開啟該規範", async () => {
    const created = {
      standard_version_id: "00000000-0000-0000-0000-000000000099",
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
      chapters: [],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ groups: [] }))
      .mockResolvedValueOnce(jsonResponse(created));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "建立空白草稿" }));

    expect(await screen.findByText("規範編輯器")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/standards",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("清單載入失敗時顯示可翻譯的錯誤", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({
        code: "standard_corrupt",
        message_key: "errors.standards.corrupt",
        field_path: null,
        params: {},
      }),
    } as Response);
    renderPage();

    expect(await screen.findByText("無法載入檢測規範清單")).toBeInTheDocument();
    expect(screen.getByText("檢測規範檔案損壞，無法讀取")).toBeInTheDocument();
  });
});
