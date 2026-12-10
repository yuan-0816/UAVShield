import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Modal } from "antd";
import { act, render, screen, within } from "@testing-library/react";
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
  project_name: "飛控系統資安驗證 A-17",
  destinations: [
    { test_item_id: "6.1.1", name: "機體盤查", targets: ["UAV"] },
    { test_item_id: "6.1.2", name: "地面站盤查", targets: ["UAV", "GCS"] },
    { test_item_id: "8.1.1", name: "通行防護", targets: ["GCS"] },
  ],
};

const JOINT_DESTINATIONS = {
  project_name: "飛控系統資安驗證 A-17",
  destinations: [{ test_item_id: "6.1.3", name: "聯合盤查", targets: ["UAV_GCS"] }],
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
    cancel_reason: null,
    ...overrides,
  };
}

const TRANSIENT_ERROR = {
  code: "upload_failed",
  message_key: "errors.unexpected",
  field_path: null,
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

const LONG_NAME = "2026-12-09_UAV_飛控系統機身序號與韌體版本確認照片_原始檔_不可壓縮_完整名稱.jpg";
const PNG = new File(["png"], LONG_NAME, { type: "image/png" });
const SHORT_PNG = new File(["png"], "截圖.png", { type: "image/png" });
const RAW = new File(["raw!"], "raw.bin", { type: "application/octet-stream" });

afterEach(() => {
  Modal.destroyAll();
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

  it("顯示專案名稱、單一作業自動採用並以完整名稱顯示長檔名", async () => {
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
    expect(await screen.findByText("飛控系統資安驗證 A-17")).toBeInTheDocument();

    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");

    expect(screen.queryByLabelText("檢測對象作業")).not.toBeInTheDocument();
    expect(screen.getByText("6.1.1 機體盤查 · UAV")).toBeInTheDocument();

    const fileInput = screen.getByLabelText("要上傳的檔案");
    expect(fileInput).toHaveAttribute("multiple");
    expect(fileInput).not.toHaveAttribute("capture");
    expect(fileInput).not.toHaveAttribute("accept");

    await user.upload(fileInput, PNG);

    const name = await screen.findByTitle(LONG_NAME);
    expect(name).toHaveTextContent(LONG_NAME);
    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]?.get("test_item_id")).toBe("6.1.1");
    expect(createBodies[0]?.get("target")).toBe("UAV");
    expect(createBodies[0]?.get("size_bytes")).toBe("3");
  });

  it("切換選擇只影響下一批，既有列保留入列時的目的地", async () => {
    const createBodies: FormData[] = [];
    let created = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        created += 1;
        createBodies.push(init.body as FormData);
        return jsonResponse(job({ upload_id: `upload-${created}` }));
      }
      if (url.includes("/chunks")) {
        const uploadId = url.split("/")[4];
        return jsonResponse(job({ upload_id: uploadId, confirmed_offset: 3, status: "ready" }));
      }
      if (url.endsWith("/complete")) {
        const uploadId = url.split("/")[4];
        return jsonResponse(record(uploadId === "upload-1" ? "照片_001" : "照片_002"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);
    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("檢測項目"), "6.1.2");
    expect(screen.getByRole("button", { name: "加入檔案" })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("檢測對象作業"), "GCS");
    await user.upload(screen.getByLabelText("要上傳的檔案"), new File(["jpeg"], "地面站.jpg"));

    expect(await screen.findByText("已上傳 照片_002")).toBeInTheDocument();
    expect(createBodies).toHaveLength(2);
    expect(createBodies[0]?.get("target")).toBe("UAV");
    expect(createBodies[1]?.get("test_item_id")).toBe("6.1.2");
    expect(createBodies[1]?.get("target")).toBe("GCS");

    const rows = screen
      .getAllByRole("listitem")
      .filter((element) => element.classList.contains("external-upload-task"));
    expect(within(rows[0] as HTMLElement).getByText("6.1.1 機體盤查 · UAV")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("6.1.2 地面站盤查 · GCS")).toBeInTheDocument();
  });

  it("一起檢測時只能採用 UAV＋GCS，不顯示多餘選單", async () => {
    const createBodies: FormData[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(JOINT_DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        createBodies.push(init.body as FormData);
        return jsonResponse(job({ target: "UAV_GCS" }));
      }
      if (url.startsWith("/upload/api/uploads/upload-1/chunks")) {
        return jsonResponse(job({ target: "UAV_GCS", confirmed_offset: 3, status: "ready" }));
      }
      if (url === "/upload/api/uploads/upload-1/complete") {
        return jsonResponse(record("照片_001"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.3");

    expect(screen.queryByLabelText("檢測對象作業")).not.toBeInTheDocument();
    expect(screen.getByText("6.1.3 聯合盤查 · UAV＋GCS")).toBeInTheDocument();

    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);
    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();
    expect(createBodies[0]?.get("target")).toBe("UAV_GCS");
  });

  it("暫停與繼續使用 44px 可存取圖示，並從已確認 offset 續傳", async () => {
    let resolveChunk: (response: Response) => void = () => {};
    const pendingChunk = new Promise<Response>((resolve) => {
      resolveChunk = resolve;
    });
    const chunkOffsets: string[] = [];
    let chunkCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        return jsonResponse(job());
      }
      if (url.startsWith("/upload/api/uploads/upload-1/chunks")) {
        chunkCalls += 1;
        chunkOffsets.push(new URL(url, "http://localhost").searchParams.get("offset") ?? "");
        if (chunkCalls === 1) return pendingChunk;
        return jsonResponse(job({ confirmed_offset: 3, status: "ready" }));
      }
      if (url === "/upload/api/uploads/upload-1/reselect") {
        return jsonResponse(job({ confirmed_offset: 1, status: "uploading" }));
      }
      if (url === "/upload/api/uploads/upload-1/complete") {
        return jsonResponse(record("照片_001"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);

    const pauseButton = await screen.findByRole("button", { name: `暫停 ${SHORT_PNG.name}` });
    expect(pauseButton).toHaveStyle({ width: "44px", height: "44px" });
    expect(screen.getByRole("button", { name: `取消 ${SHORT_PNG.name}` })).toBeInTheDocument();
    await user.click(pauseButton);

    await act(async () => {
      resolveChunk(jsonResponse(job({ confirmed_offset: 1, status: "uploading" })));
      await pendingChunk;
    });

    expect(await screen.findByText("已暫停 33%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: `繼續 ${SHORT_PNG.name}` }));

    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();
    expect(chunkOffsets).toEqual(["0", "1"]);
  });

  it("取消先要求確認，確認後清除未提交內容且不再重試", async () => {
    let resolveChunk: (response: Response) => void = () => {};
    const pendingChunk = new Promise<Response>((resolve) => {
      resolveChunk = resolve;
    });
    let chunkCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        return jsonResponse(job());
      }
      if (url.startsWith("/upload/api/uploads/upload-1/chunks")) {
        chunkCalls += 1;
        return pendingChunk;
      }
      if (url === "/upload/api/uploads/upload-1/cancel") {
        return jsonResponse(job({ status: "cancelled" }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);

    await user.click(await screen.findByRole("button", { name: `取消 ${SHORT_PNG.name}` }));
    expect((await screen.findAllByText("取消這個上傳？")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "確認取消" }));

    expect(await screen.findByText("已取消")).toBeInTheDocument();
    await act(async () => {
      resolveChunk(jsonResponse(job({ confirmed_offset: 1, status: "uploading" })));
      await pendingChunk;
    });
    expect(chunkCalls).toBe(1);
  });

  it("遠端取消回傳原因時顯示明確原因且不自動重試", async () => {
    let chunkCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        return jsonResponse(job());
      }
      if (url.startsWith("/upload/api/uploads/upload-1/chunks")) {
        chunkCalls += 1;
        return errorResponse(409, {
          code: "upload_job_state",
          message_key: "errors.uploadIngress.jobState",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      if (url === "/upload/api/uploads/upload-1") {
        return jsonResponse(job({ status: "cancelled", cancel_reason: "檢測人員已取消此上傳" }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);

    expect(await screen.findByText("已取消：檢測人員已取消此上傳")).toBeInTheDocument();
    expect(chunkCalls).toBe(1);
  });

  it("檢測人員取消的原因顯示為明確文字，且建立工作時帶暫時裝置編號", async () => {
    const createBodies: FormData[] = [];
    let chunkCalls = 0;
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
        chunkCalls += 1;
        return errorResponse(409, {
          code: "upload_job_state",
          message_key: "errors.uploadIngress.jobState",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      if (url === "/upload/api/uploads/upload-1") {
        return jsonResponse(job({ status: "cancelled", cancel_reason: "inspector_cancelled" }));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);

    expect(await screen.findByText("由檢測人員取消")).toBeInTheDocument();
    expect(chunkCalls).toBe(1);
    expect(createBodies).toHaveLength(1);
    expect(String(createBodies[0]?.get("device_id"))).toMatch(/^device-/);
  });

  it("暫時性區塊錯誤自動重試，且單檔失敗不阻止其他檔案", async () => {
    const attempts = new Map<string, number>();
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
        const uploadId = url.split("/")[4] as string;
        const count = (attempts.get(uploadId) ?? 0) + 1;
        attempts.set(uploadId, count);
        if (uploadId === "upload-1" && count <= 2) {
          return errorResponse(500, TRANSIENT_ERROR);
        }
        return jsonResponse(job({ upload_id: uploadId, confirmed_offset: 3, status: "ready" }));
      }
      if (url.endsWith("/complete")) {
        const uploadId = url.split("/")[4];
        return jsonResponse(
          record(
            uploadId === "upload-1" ? "照片_001" : "檔案_001",
            uploadId === "upload-1" ? "photo" : "file",
          ),
        );
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), [SHORT_PNG, RAW]);

    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();
    expect(await screen.findByText("已上傳 檔案_001")).toBeInTheDocument();
    expect(attempts.get("upload-1")).toBe(3);
    expect(attempts.get("upload-2")).toBe(1);
    expect(screen.getByText("成功 2 個、失敗 0 個")).toBeInTheDocument();
  });

  it("暫時性錯誤最多重試五次，失敗檔案不阻止其他檔案完成", async () => {
    const attempts = new Map<string, number>();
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
        const uploadId = url.split("/")[4] as string;
        attempts.set(uploadId, (attempts.get(uploadId) ?? 0) + 1);
        if (uploadId === "upload-1") {
          return errorResponse(500, TRANSIENT_ERROR);
        }
        return jsonResponse(job({ upload_id: uploadId, confirmed_offset: 3, status: "ready" }));
      }
      if (url.endsWith("/complete")) {
        return jsonResponse(record("檔案_001", "file"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), [SHORT_PNG, RAW]);

    expect(await screen.findByText("上傳失敗", {}, { timeout: 10_000 })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /已完成/ }));
    expect(await screen.findByText("已上傳 檔案_001")).toBeInTheDocument();
    expect(attempts.get("upload-1")).toBe(6);
    expect(attempts.get("upload-2")).toBe(1);
    expect(screen.getByText("成功 1 個、失敗 1 個")).toBeInTheDocument();
  }, 20_000);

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
    expect(screen.getByText("重新整理後保留 50%")).toBeInTheDocument();
    await user.upload(screen.getByLabelText("重新選取 raw.bin 的原檔"), RAW);

    expect(await screen.findByText("已上傳 檔案_001")).toBeInTheDocument();
    expect(chunkOffsets).toEqual(["2"]);
  });

  it("模式切換前的工作保留固定目的地並清楚標示已停用", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") {
        return jsonResponse({
          project_name: "飛控系統資安驗證 A-17",
          destinations: [{ test_item_id: "6.1.2", name: "地面站盤查", targets: ["UAV_GCS"] }],
        });
      }
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({
          jobs: [
            job({
              upload_id: "upload-7",
              test_item_id: "6.1.2",
              target: "UAV",
              original_filename: "切換前.bin",
              size_bytes: 10,
              confirmed_offset: 5,
              status: "uploading",
            }),
          ],
        });
      }
      throw new Error(`unexpected ${url}`);
    });

    renderPage("/upload?token=abcd");

    expect(await screen.findByText("待重新選取原檔")).toBeInTheDocument();
    expect(screen.getByLabelText("6.1.2 地面站盤查 · UAV（已停用）")).toBeInTheDocument();
    // The new batch only offers the destination the current mode enables.
    await userEvent.setup().selectOptions(await screen.findByLabelText("檢測項目"), "6.1.2");
    expect(screen.getByText("6.1.2 地面站盤查 · UAV＋GCS")).toBeInTheDocument();
  });

  it("可直接貼上截圖並加入目前批次", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        return jsonResponse(job());
      }
      if (url.includes("/chunks")) {
        return jsonResponse(job({ confirmed_offset: 3, status: "ready" }));
      }
      if (url.endsWith("/complete")) {
        return jsonResponse(record("照片_001"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");

    expect(screen.getByPlaceholderText("長按此處貼上截圖（桌面可按 Ctrl+V）")).toBeInTheDocument();

    const pasted = new File(["png"], "貼上截圖.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { files: [pasted], items: [] },
    });
    await act(async () => {
      document.dispatchEvent(event);
    });

    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();
  });

  it("完成後只出現在已完成頁簽，進行中不再顯示", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/upload/api/destinations") return jsonResponse(DESTINATIONS);
      if (url === "/upload/api/uploads" && init?.method === undefined) {
        return jsonResponse({ jobs: [] });
      }
      if (url === "/upload/api/uploads" && init?.method === "POST") {
        return jsonResponse(job());
      }
      if (url.includes("/chunks")) {
        return jsonResponse(job({ confirmed_offset: 3, status: "ready" }));
      }
      if (url.endsWith("/complete")) {
        return jsonResponse(record("照片_001"));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");
    await user.upload(screen.getByLabelText("要上傳的檔案"), SHORT_PNG);
    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /進行中/ }));
    expect(screen.queryByText("已上傳 照片_001")).toBeNull();
    expect(screen.getByText("這個分類目前沒有檔案")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /已完成/ }));
    expect(await screen.findByText("已上傳 照片_001")).toBeInTheDocument();
  });

  it("目的地更新失敗時保留上次目的地並顯示警告", async () => {
    let calls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/upload/api/destinations") {
        calls += 1;
        if (calls === 1) return jsonResponse(DESTINATIONS);
        return errorResponse(500, {
          code: "unexpected",
          message_key: "errors.unexpected",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      if (url === "/upload/api/uploads") return jsonResponse({ jobs: [] });
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.1");

    expect(
      await screen.findByText(
        "目的地更新失敗，將繼續使用上次資料並自動重試。",
        {},
        { timeout: 6000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("檢測項目")).toBeInTheDocument();
  });

  it("檢測方式變更時提醒並更新下一批目的地", async () => {
    let calls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/upload/api/destinations") {
        calls += 1;
        if (calls === 1) return jsonResponse(DESTINATIONS);
        return jsonResponse({
          project_name: "測試專案",
          destinations: [
            { test_item_id: "6.1.1", name: "機體盤查", targets: ["UAV"] },
            { test_item_id: "6.1.2", name: "地面站盤查", targets: ["UAV_GCS"] },
          ],
        });
      }
      if (url === "/upload/api/uploads") return jsonResponse({ jobs: [] });
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();

    renderPage("/upload?token=abcd");
    await user.selectOptions(await screen.findByLabelText("檢測項目"), "6.1.2");

    expect(
      await screen.findByText(
        "檢測方式已更新，下一批請重新確認目的地；已加入佇列的工作不受影響。",
        {},
        { timeout: 6000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("6.1.2 地面站盤查 · UAV＋GCS")).toBeInTheDocument();
  });
});
