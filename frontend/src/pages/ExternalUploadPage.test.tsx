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

function job(overrides: Record<string, unknown> = {}) {
  return {
    upload_id: "upload-1",
    test_item_id: "6.1.1",
    target: "UAV",
    original_filename: "截圖.png",
    size_bytes: 3,
    chunk_size: 1024 * 1024,
    confirmed_offset: 0,
    status: "pending",
    expires_at: "2026-12-10T00:00:00",
    ...overrides,
  };
}

const IMAGE_INVALID_ERROR = {
  code: "material_image_content_invalid",
  message_key: "errors.inspectionWork.imageContentInvalid",
  field_path: "file",
  params: {},
  issues: [],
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

const PNG = new File(["png"], "截圖.png", { type: "image/png" });
const RAW = new File(["raw!"], "raw.bin", { type: "application/octet-stream" });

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

  it("建立可恢復工作、傳送區塊並完成單一檔案", async () => {
    const createBodies: FormData[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        createBodies.push(init.body as FormData);
        return jsonResponse(job());
      }
      if (url.startsWith("/upload/api/uploads/upload-1/chunks")) {
        return jsonResponse(job({ confirmed_offset: 3, status: "ready" }));
      }
      if (url === "/upload/api/uploads/upload-1/complete") {
        return jsonResponse(record("照片_001"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("測項"), "6.1.1");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "UAV");
    await user.upload(screen.getByLabelText("要上傳的檔案"), PNG);
    await user.click(screen.getByRole("button", { name: "上傳" }));

    expect(await screen.findByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]?.get("test_item_id")).toBe("6.1.1");
    expect(createBodies[0]?.get("target")).toBe("UAV");
    expect(createBodies[0]?.get("size_bytes")).toBe("3");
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

  it("批次中單檔失敗不阻止其他檔案完成", async () => {
    let created = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        created += 1;
        return jsonResponse(job({ upload_id: `upload-${created}` }));
      }
      if (url.includes("/chunks")) {
        const uploadId = url.split("/")[4];
        return jsonResponse(
          job({ upload_id: uploadId, size_bytes: 3, confirmed_offset: 3, status: "ready" }),
        );
      }
      if (url.endsWith("/complete")) {
        if (url.includes("upload-2")) {
          return errorResponse(422, IMAGE_INVALID_ERROR);
        }
        return jsonResponse(record("照片_001"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("測項"), "6.1.1");
    await user.selectOptions(screen.getByLabelText("檢測對象"), "UAV");
    await user.upload(screen.getByLabelText("要上傳的檔案"), [PNG, RAW]);
    await user.click(screen.getByRole("button", { name: "上傳" }));

    expect(await screen.findByText("已上傳 照片_001 至 6.1.1 機體盤查・UAV")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "檔案內容不是支援的圖片格式（JPEG、PNG、WebP、HEIC、HEIF），未存入照片區",
      ),
    ).toBeInTheDocument();
  });

  it("重新整理後看見未完成工作，重新選取原檔後從伺服器進度續傳", async () => {
    const chunkOffsets: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({
          jobs: [
            job({
              upload_id: "upload-9",
              original_filename: "raw.bin",
              size_bytes: 4,
              confirmed_offset: 2,
              status: "uploading",
            }),
          ],
        });
      }
      if (url === "/upload/api/uploads/upload-9/reselect") {
        return jsonResponse(
          job({
            upload_id: "upload-9",
            original_filename: "raw.bin",
            size_bytes: 4,
            confirmed_offset: 2,
            status: "uploading",
          }),
        );
      }
      if (url.startsWith("/upload/api/uploads/upload-9/chunks")) {
        chunkOffsets.push(new URL(url, "http://localhost").searchParams.get("offset") ?? "");
        return jsonResponse(
          job({
            upload_id: "upload-9",
            original_filename: "raw.bin",
            size_bytes: 4,
            confirmed_offset: 4,
            status: "ready",
          }),
        );
      }
      if (url === "/upload/api/uploads/upload-9/complete") {
        return jsonResponse(record("檔案_001", "file"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");

    expect(await screen.findByText("待重新選取原檔")).toBeInTheDocument();
    await user.upload(screen.getByLabelText("重新選取 raw.bin 的原檔"), RAW);

    expect(await screen.findByText("已上傳 檔案_001 至 6.1.1・UAV")).toBeInTheDocument();
    expect(chunkOffsets).toEqual(["2"]);
  });
});
