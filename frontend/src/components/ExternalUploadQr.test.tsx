import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ExternalUploadQr, UPLOAD_ADDRESS_STORAGE_KEY } from "./ExternalUploadQr";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const LOOPBACK_URL = "http://127.0.0.1:8001/upload?token=deadbeef";
const LAN_URL = "http://192.168.50.9:8001/upload?token=deadbeef";

const SESSION = {
  project_id: "project-1",
  project_name: "測試專案",
  addresses: [
    { address: "127.0.0.1", url: LOOPBACK_URL, available: true },
    { address: "192.168.50.9", url: LAN_URL, available: true },
    { address: "10.0.0.7", url: null, available: false },
  ],
};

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

function mockSession(body: unknown = SESSION): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/api/projects/upload-session")) {
      expect(url).toContain(encodeURIComponent("C:\\projects\\測試專案"));
      return jsonResponse(body);
    }
    throw new Error(`unexpected ${url}`);
  });
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("外部上傳 QR 區塊", () => {
  it("開啟後預設使用第一個可用位址，QR 與複製按鈕共用同一連結", async () => {
    mockSession();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderQr();
    await user.click(screen.getByRole("button", { name: "外部上傳" }));

    expect(await screen.findByText(LOOPBACK_URL)).toBeInTheDocument();
    expect(screen.getByText(/只在專案本次開啟期間有效/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "複製連結" }));

    expect(writeText).toHaveBeenCalledWith(LOOPBACK_URL);
    expect(await screen.findByRole("button", { name: "已複製連結" })).toBeInTheDocument();
  });

  it("改選網路位址只更換顯示連結，token 不變，並記住選擇", async () => {
    mockSession();
    const user = userEvent.setup();

    renderQr();
    await user.click(screen.getByRole("button", { name: "外部上傳" }));
    await screen.findByText(LOOPBACK_URL);

    await user.click(screen.getByRole("combobox", { name: "上傳位址" }));
    await user.click(await screen.findByTitle("192.168.50.9"));

    expect(await screen.findByText(LAN_URL)).toBeInTheDocument();
    expect(screen.queryByText(LOOPBACK_URL)).not.toBeInTheDocument();
    expect(window.localStorage.getItem(UPLOAD_ADDRESS_STORAGE_KEY)).toBe("192.168.50.9");
  });

  it("記住上次位址並在重新開啟時直接使用", async () => {
    window.localStorage.setItem(UPLOAD_ADDRESS_STORAGE_KEY, "192.168.50.9");
    mockSession();
    const user = userEvent.setup();

    renderQr();
    await user.click(screen.getByRole("button", { name: "外部上傳" }));

    expect(await screen.findByText(LAN_URL)).toBeInTheDocument();
  });

  it("記住的位址消失時要求重新選擇，不顯示看似可用的連結", async () => {
    window.localStorage.setItem(UPLOAD_ADDRESS_STORAGE_KEY, "10.9.9.9");
    mockSession();
    const user = userEvent.setup();

    renderQr();
    await user.click(screen.getByRole("button", { name: "外部上傳" }));

    expect(
      await screen.findByText("先前選擇的上傳位址已無法使用，請重新選擇。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(LOOPBACK_URL)).not.toBeInTheDocument();
    expect(screen.queryByText(LAN_URL)).not.toBeInTheDocument();
  });

  it("列出無法綁定的位址並標示不可用", async () => {
    mockSession();
    const user = userEvent.setup();

    renderQr();
    await user.click(screen.getByRole("button", { name: "外部上傳" }));
    await screen.findByText(LOOPBACK_URL);
    await user.click(screen.getByRole("combobox", { name: "上傳位址" }));

    expect(await screen.findByTitle("10.0.0.7（無法使用）")).toBeInTheDocument();
  });

  it("重新偵測網路後改用新的位址，token 不變", async () => {
    const refreshed = {
      ...SESSION,
      addresses: [
        { address: "127.0.0.1", url: LOOPBACK_URL, available: true },
        {
          address: "192.168.60.20",
          url: "http://192.168.60.20:8001/upload?token=deadbeef",
          available: true,
        },
      ],
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/projects/upload-session/refresh")) {
        expect(init?.method).toBe("POST");
        return jsonResponse(refreshed);
      }
      if (url.startsWith("/api/projects/upload-session")) {
        return jsonResponse(SESSION);
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderQr();
    await user.click(screen.getByRole("button", { name: "外部上傳" }));
    await screen.findByText(LOOPBACK_URL);

    await user.click(screen.getByRole("button", { name: "重新偵測網路" }));
    await user.click(screen.getByRole("combobox", { name: "上傳位址" }));
    await user.click(await screen.findByTitle("192.168.60.20"));

    expect(
      await screen.findByText("http://192.168.60.20:8001/upload?token=deadbeef"),
    ).toBeInTheDocument();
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
