import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ExternalUploadQr } from "./ExternalUploadQr";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const URL_UNDER_TEST = "http://192.168.50.9:8001/upload?token=deadbeef";

/** 對話框是受控的：由頁首開關，測試用這個包裝層提供狀態。 */
function QrHarness() {
  const [open, setOpen] = useState(false);
  return <ExternalUploadQr projectPath="C:\projects\測試專案" open={open} onOpenChange={setOpen} />;
}

function renderQr() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <QrHarness />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("外部上傳 QR 區塊", () => {
  it("開啟後顯示 QR 與同一連結，複製按鈕複製相同網址", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/projects/upload-session")) {
        expect(url).toContain(encodeURIComponent("C:\\projects\\測試專案"));
        return jsonResponse({ url: URL_UNDER_TEST });
      }
      throw new Error(`unexpected ${url}`);
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderQr();

    await user.click(screen.getByRole("button", { name: "外部上傳" }));

    expect(await screen.findByText(URL_UNDER_TEST)).toBeInTheDocument();
    expect(screen.getByText(/只在專案本次開啟期間有效/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "複製連結" }));

    expect(writeText).toHaveBeenCalledWith(URL_UNDER_TEST);
    expect(await screen.findByRole("button", { name: "已複製連結" })).toBeInTheDocument();
  });

  it("工作階段不存在時顯示後端錯誤訊息", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      errorResponse(404, {
        code: "upload_session_not_found",
        message_key: "errors.projects.uploadSessionNotFound",
        field_path: null,
        params: {},
        issues: [],
      }),
    );
    const user = userEvent.setup();

    renderQr();

    await user.click(screen.getByRole("button", { name: "外部上傳" }));

    expect(await screen.findByText("目前沒有有效的外部上傳工作階段")).toBeInTheDocument();
  });
});
