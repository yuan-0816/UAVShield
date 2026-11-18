import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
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

function record(displayName: string, kind: "photo" | "file" = "photo") {
  const id = `id-${displayName}`;
  return {
    material_id: id,
    serial: 1,
    display_name: displayName,
    description: "",
    original_filename: displayName,
    stored_filename: `${id}.bin`,
    relative_path: `inspection-materials/6.1.1/UAV/files/${id}.bin`,
    size_bytes: 4,
    content_type: "application/octet-stream",
    kind,
    presence: "normal",
    used: false,
  };
}

const IMAGE_INVALID_ERROR = {
  code: "material_image_content_invalid",
  message_key: "errors.inspectionWork.imageContentInvalid",
  field_path: "file",
  params: {},
  issues: [],
};

type Listener = (event?: unknown) => void;

type XhrOutcome = { status: number; body: unknown };

/**
 * Minimal XMLHttpRequest stand-in: `handler` answers synchronously when the
 * request is sent, or returns null to leave the transfer in flight so the
 * test can drive progress and completion by hand.
 */
function installXhr(handler: (form: FormData, url: string) => XhrOutcome | null) {
  const instances: FakeXhr[] = [];

  class FakeXhr {
    status = 0;
    response: unknown = null;
    responseType = "";
    url = "";
    headers: Record<string, string> = {};
    form: FormData | null = null;
    private readonly listeners = new Map<string, Listener[]>();
    readonly uploadListeners: Listener[] = [];
    readonly upload = {
      addEventListener: (type: string, callback: Listener) => {
        if (type === "progress") this.uploadListeners.push(callback);
      },
    };

    open(method: string, url: string): void {
      expect(method).toBe("POST");
      this.url = url;
    }

    setRequestHeader(name: string, value: string): void {
      this.headers[name] = value;
    }

    addEventListener(type: string, callback: Listener): void {
      const existing = this.listeners.get(type) ?? [];
      existing.push(callback);
      this.listeners.set(type, existing);
    }

    send(form: FormData): void {
      this.form = form;
      instances.push(this);
      const outcome = handler(form, this.url);
      if (outcome !== null) {
        this.emitProgress(100, 100);
        this.respond(outcome.status, outcome.body);
      }
    }

    abort(): void {
      this.fire("abort");
    }

    emitProgress(loaded: number, total: number): void {
      for (const callback of this.uploadListeners) {
        callback({ lengthComputable: true, loaded, total });
      }
    }

    respond(status: number, body: unknown): void {
      this.status = status;
      this.response = body;
      this.fire("load");
    }

    private fire(type: string): void {
      for (const callback of this.listeners.get(type) ?? []) {
        callback();
      }
    }
  }

  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  return instances;
}

function mockDestinations() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/upload/api/destinations") {
      return jsonResponse(DESTINATIONS);
    }
    throw new Error(`unexpected ${url}`);
  });
}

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

const PNG = new File(["png"], "截圖.png", { type: "image/png" });
const BAD_PNG = new File(["junk"], "壞圖.png", { type: "image/png" });
const RAW = new File(["raw"], "raw.bin", { type: "application/octet-stream" });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
    const fetchSpy = mockDestinations();
    const xhr = installXhr(() => ({ status: 201, body: record("照片_001") }));
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");

    await user.selectOptions(await screen.findByLabelText("測項"), "6.1.1");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "UAV");

    await user.upload(screen.getByLabelText("要上傳的檔案"), PNG);
    await user.click(screen.getByRole("button", { name: "上傳" }));

    expect(await screen.findByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(xhr).toHaveLength(1);
    expect(xhr[0]?.url).toBe("/upload/api/materials");
    expect(xhr[0]?.headers["X-Upload-Token"]).toBe("abcd");
    expect(xhr[0]?.form?.get("test_item_id")).toBe("6.1.1");
    expect(xhr[0]?.form?.get("target")).toBe("UAV");
    expect((xhr[0]?.form?.get("file") as File).name).toBe("截圖.png");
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

  it("批次部分成功：逐檔顯示進度與失敗原因，失敗項目可完整重試", async () => {
    mockDestinations();
    // All transfers stay in flight until the test completes them by hand.
    const xhr = installXhr(() => null);
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("測項"), "6.1.1");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "UAV");
    await user.upload(screen.getByLabelText("要上傳的檔案"), [PNG, BAD_PNG, RAW]);
    await user.click(screen.getByRole("button", { name: "上傳" }));

    // 受控佇列：兩個並行上傳、其餘等待，逐檔顯示進度。
    expect(await screen.findAllByText("上傳中 0%")).toHaveLength(2);
    expect(await screen.findAllByText("等待中")).toHaveLength(1);

    await act(async () => {
      xhr[0]?.respond(201, record("照片_001"));
    });
    expect(await screen.findByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();

    await act(async () => {
      xhr[1]?.respond(422, IMAGE_INVALID_ERROR);
    });
    expect(
      await screen.findByText(
        "檔案內容不是支援的圖片格式（JPEG、PNG、WebP、HEIC、HEIF），未存入照片區",
      ),
    ).toBeInTheDocument();

    // 第三檔在有空位後自動開始。
    expect(await screen.findAllByText("上傳中 0%")).toHaveLength(1);
    await act(async () => {
      xhr[2]?.respond(201, record("檔案_001", "file"));
    });
    expect(await screen.findByText("已上傳 檔案_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(await screen.findByText("成功 2 個、失敗 1 個")).toBeInTheDocument();

    // 失敗項目顯示原因並可完整重試（重新傳送整個檔案）。
    expect(screen.getByRole("button", { name: "重試全部失敗項目" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重試全部失敗項目" }));
    expect(await screen.findAllByText("上傳中 0%")).toHaveLength(1);
    await act(async () => {
      xhr[3]?.respond(201, record("照片_002"));
    });
    expect(await screen.findByText("已上傳 照片_002 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(await screen.findByText("成功 3 個、失敗 0 個")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重試全部失敗項目" })).not.toBeInTheDocument();
  });

  it("切換目的地後以同一工作階段繼續批次上傳", async () => {
    const fetchSpy = mockDestinations();
    const xhr = installXhr((form) => {
      const item = String(form.get("test_item_id"));
      const target = String(form.get("target"));
      if (item === "6.1.1") return { status: 201, body: record("照片_001") };
      expect(target).toBe("GCS");
      return { status: 201, body: record("檔案_001", "file") };
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("測項"), "6.1.1");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "UAV");
    await user.upload(screen.getByLabelText("要上傳的檔案"), PNG);
    await user.click(screen.getByRole("button", { name: "上傳" }));
    expect(await screen.findByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();

    // 同一工作階段切換目的地後繼續上傳，前一批結果仍留在佇列。
    await user.selectOptions(screen.getByLabelText("測項"), "6.1.2");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "GCS");
    await user.upload(screen.getByLabelText("要上傳的檔案"), RAW);
    await user.click(screen.getByRole("button", { name: "上傳" }));

    expect(await screen.findByText("已上傳 檔案_001 至 6.1.2 地面站盤查・GCS")).toBeInTheDocument();
    expect(screen.getByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    // 工作階段沒有重建：目的地清單只讀取一次。
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(xhr).toHaveLength(2);
  });
});
