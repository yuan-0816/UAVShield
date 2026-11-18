import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ExternalUploadPage } from "./ExternalUploadPage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const DESTINATIONS = {
  destinations: [
    { test_item_id: "6.1.1", name: "機體盤查", targets: ["UAV"] },
    { test_item_id: "6.1.2", name: "地面站盤查", targets: ["UAV", "GCS"] },
  ],
};

const RECORD = {
  material_id: "a".repeat(32),
  serial: 1,
  display_name: "照片_001",
  description: "",
  original_filename: "截圖.png",
  stored_filename: `${"a".repeat(32)}.png`,
  relative_path: `inspection-materials/6.1.1/UAV/photos/${"a".repeat(32)}.png`,
  size_bytes: 4,
  content_type: "image/png",
  kind: "photo",
  presence: "normal",
  used: false,
};

function renderPage(entry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/upload" element={<ExternalUploadPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("外部上傳頁", () => {
  it("缺少憑證時只顯示提示且不發送請求", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    renderPage("/upload");

    expect(
      await screen.findByText("連結缺少上傳憑證，請重新掃描專案中的 QR Code。"),
    ).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("列出可上傳目的地並以同一憑證上傳單一檔案", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") {
        expect((init?.headers as Record<string, string>)["X-Upload-Token"]).toBe("abcd");
        return jsonResponse(DESTINATIONS);
      }
      if (url === "/upload/api/materials" && init?.method === "POST") {
        expect((init?.headers as Record<string, string>)["X-Upload-Token"]).toBe("abcd");
        expect(init.body).toBeInstanceOf(FormData);
        return jsonResponse(RECORD);
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");

    await user.selectOptions(await screen.findByLabelText("測項"), "6.1.1");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "UAV");

    const input = screen.getByLabelText("要上傳的檔案");
    await user.upload(input, new File(["png"], "截圖.png", { type: "image/png" }));
    expect(screen.getAllByRole("button").map((node) => node.textContent)).toContain("上傳");
    await user.click(screen.getByRole("button", { name: "上傳" }));

    expect(await screen.findByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("憑證失效時顯示後端錯誤訊息", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      errorResponse(401, {
        code: "upload_session_invalid",
        message_key: "errors.uploadIngress.invalidSession",
        field_path: null,
        params: {},
        issues: [],
      }),
    );

    renderPage("/upload?token=expired");

    expect(
      await screen.findByText("上傳連結已失效，請重新掃描專案中的 QR Code"),
    ).toBeInTheDocument();
  });
});
