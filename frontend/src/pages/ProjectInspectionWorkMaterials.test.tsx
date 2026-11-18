import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInspectionWorkMaterials } from "./ProjectInspectionWorkMaterials";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

type RecordOverrides = Record<string, unknown>;

function photoRecord(overrides: RecordOverrides = {}): Record<string, unknown> {
  return {
    material_id: "a".repeat(32),
    kind: "photo",
    serial: 1,
    display_name: "照片_001",
    description: "",
    original_filename: "截圖.png",
    size_bytes: 500,
    content_type: "image/png",
    presence: "normal",
    used: false,
    ...overrides,
  };
}

function fileRecord(overrides: RecordOverrides = {}): Record<string, unknown> {
  return {
    material_id: "b".repeat(32),
    kind: "file",
    serial: 1,
    display_name: "檔案_001",
    description: "",
    original_filename: "封包.pcap",
    size_bytes: 2048,
    content_type: "application/octet-stream",
    presence: "normal",
    used: false,
    ...overrides,
  };
}

function listBody(photos: Record<string, unknown>[], files: Record<string, unknown>[]) {
  return {
    project_id: "project-1",
    test_item_id: "6.1.1",
    target: "UAV",
    photos,
    files,
  };
}

function renderMaterials() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkMaterials
        projectPath="C:\projects\測試專案"
        testItemId="6.1.1"
        target="UAV"
      />
    </QueryClientProvider>,
  );
}

type ProgressEventLike = {
  lengthComputable: boolean;
  loaded: number;
  total: number;
};

class FakeUploadRequest {
  static latest: FakeUploadRequest | null = null;

  status = 0;
  response: unknown = null;
  responseType = "";
  method = "";
  url = "";
  body: unknown = null;
  upload = {
    listeners: [] as Array<(event: ProgressEventLike) => void>,
    addEventListener: (type: string, listener: (event: ProgressEventLike) => void) => {
      if (type === "progress") this.upload.listeners.push(listener);
    },
  };
  listeners = {} as Record<string, Array<() => void>>;

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  send(body: unknown): void {
    this.body = body;
    FakeUploadRequest.latest = this;
  }

  addEventListener(type: string, listener: () => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  progress(loaded: number, total: number): void {
    for (const listener of this.upload.listeners) {
      listener({ lengthComputable: true, loaded, total });
    }
  }

  respond(status: number, response: unknown): void {
    this.status = status;
    this.response = response;
    for (const listener of this.listeners["load"] ?? []) {
      listener();
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeUploadRequest.latest = null;
});

describe("檢測對象素材區", () => {
  it("照片區與檔案室分開顯示且只有照片標示使用狀態", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], [fileRecord()]));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    expect(await within(section).findByRole("heading", { name: "照片區" })).toBeInTheDocument();
    expect(await within(section).findByRole("heading", { name: "檔案室" })).toBeInTheDocument();

    const photoItem = (await screen.findByText("照片_001")).closest("li");
    expect(photoItem).not.toBeNull();
    expect(within(photoItem as HTMLElement).getByText("未使用")).toBeInTheDocument();
    expect(within(photoItem as HTMLElement).getByText("原始檔名 截圖.png")).toBeInTheDocument();
    expect(within(photoItem as HTMLElement).getByText("500 位元組")).toBeInTheDocument();

    const fileItem = (await screen.findByText("檔案_001")).closest("li");
    expect(fileItem).not.toBeNull();
    expect(within(fileItem as HTMLElement).queryByText("未使用")).toBeNull();
    expect(within(fileItem as HTMLElement).queryByText("已使用")).toBeNull();
    expect(within(fileItem as HTMLElement).getByText("2.0 KB")).toBeInTheDocument();

    const view = within(photoItem as HTMLElement).getByRole("link", { name: "檢視" });
    expect(view.getAttribute("href")).toContain(`material_id=${"a".repeat(32)}`);
    const download = within(fileItem as HTMLElement).getByRole("link", { name: "下載" });
    expect(download.getAttribute("href")).toContain(`material_id=${"b".repeat(32)}`);
    expect(download.getAttribute("download")).toBe("封包.pcap");
  });

  it("上傳素材顯示進度並在完成後重新查詢清單", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const uploaded = photoRecord({ material_id: "c".repeat(32), display_name: "照片_002" });
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return listCalls === 1
          ? jsonResponse(listBody([], []))
          : jsonResponse(listBody([uploaded], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    const { container } = renderMaterials();

    expect(await screen.findByText("尚無照片")).toBeInTheDocument();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["png"], "新照片.png", { type: "image/png" })] },
    });

    const request = FakeUploadRequest.latest;
    expect(request).not.toBeNull();
    expect(request?.method).toBe("POST");
    expect(request?.url).toContain("/api/inspection-work/materials/upload?");
    expect(request?.url).toContain("test_item_id=6.1.1");
    expect(request?.url).toContain("target=UAV");
    expect((request?.body as FormData).get("file")).toBeInstanceOf(File);

    request?.progress(50, 100);
    expect(await screen.findByText("上傳中 50%")).toBeInTheDocument();

    request?.respond(201, uploaded);

    expect(await screen.findByText("照片_002")).toBeInTheDocument();
    expect(screen.queryByText("上傳中 50%")).not.toBeInTheDocument();
    expect(listCalls).toBeGreaterThanOrEqual(2);
  });

  it("看似圖片但內容驗證失敗時在素材區顯示錯誤", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    const { container } = renderMaterials();
    await screen.findByText("尚無照片");

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["broken"], "壞掉.jpg", { type: "image/jpeg" })] },
    });
    FakeUploadRequest.latest?.respond(422, {
      code: "material_image_content_invalid",
      message_key: "errors.inspectionWork.imageContentInvalid",
      field_path: "file",
      params: {},
      issues: [],
    });

    expect(
      await screen.findByText(
        "檔案內容不是支援的圖片格式（JPEG、PNG、WebP、HEIC、HEIF），未存入照片區",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("素材上傳失敗")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    expect(listCalls).toBe(1);
  });

  it("編輯素材描述送出後只更新顯示名稱", async () => {
    const patched = photoRecord({
      description: "異常畫面",
      display_name: "照片_001_異常畫面",
    });
    const patchBodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/description")) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        patchBodies.push(body);
        return jsonResponse(patched);
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: "編輯描述" }));
    const input = await screen.findByRole("textbox", { name: "素材描述" });
    await user.type(input, "異常畫面");
    await user.click(screen.getByRole("button", { name: "儲存描述" }));

    expect(await screen.findByText("照片_001_異常畫面")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "素材描述" })).toBeNull();
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.1",
      target: "UAV",
      material_id: "a".repeat(32),
      description: "異常畫面",
    });
    expect(screen.getByText("原始檔名 截圖.png")).toBeInTheDocument();
  });

  it("清單載入失敗時在素材區顯示可理解原因", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials?")) {
        return errorResponse(500, {
          code: "material_write_failed",
          message_key: "errors.inspectionWork.materialWriteFailed",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    expect(await screen.findByText("無法載入素材清單")).toBeInTheDocument();
    expect(screen.getByText("素材寫入失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
  });
});
