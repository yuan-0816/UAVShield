import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import type { InspectionWorkTarget } from "../api/inspectionWork";
import { FIGURE_MATERIAL_MIME } from "./inspectionFigureNumbers";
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

function trashItem(overrides: RecordOverrides = {}): Record<string, unknown> {
  return {
    material_id: "a".repeat(32),
    kind: "photo",
    serial: 1,
    description: "",
    display_name: "照片_001",
    original_filename: "截圖.png",
    stored_filename: "截圖.png",
    relative_path: "inspection-materials/6.1.1/UAV/trash/2026-11-18/photos/截圖.png",
    original_relative_path: "inspection-materials/6.1.1/UAV/photos/a.png",
    size_bytes: 500,
    content_type: "image/png",
    presence: "normal",
    deleted_date: "2026-11-18",
    deleted_at: "2026-11-18T10:00:00",
    ...overrides,
  };
}

function trashBody(items: Record<string, unknown>[]) {
  return {
    project_id: "project-1",
    test_item_id: "6.1.1",
    target: "UAV",
    items,
  };
}

function renderMaterials(copyTargets: InspectionWorkTarget[] = [], locked = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectInspectionWorkMaterials
        projectPath="C:\projects\測試專案"
        testItemId="6.1.1"
        target="UAV"
        copyTargets={copyTargets}
        locked={locked}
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
  static all: FakeUploadRequest[] = [];

  status = 0;
  response: unknown = null;
  responseType = "";
  method = "";
  url = "";
  body: unknown = null;
  aborted = false;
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
    FakeUploadRequest.all.push(this);
  }

  abort(): void {
    this.aborted = true;
    for (const listener of this.listeners["abort"] ?? []) {
      listener();
    }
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
  FakeUploadRequest.all = [];
});

function uploadRequestAt(index: number): FakeUploadRequest {
  const request = FakeUploadRequest.all[index];
  if (request === undefined) {
    throw new Error(`missing upload request at index ${index}`);
  }
  return request;
}

type ScanCall = { body: string };

function mockMaterialsFetch(options: {
  list: () => Response;
  trash?: () => Response;
  scan?: () => Response;
  confirm?: () => Response;
  onScan?: (call: ScanCall) => void;
  onConfirm?: (call: ScanCall) => void;
}) {
  const state = { list: 0, scan: 0, confirm: 0 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/api/inspection-work/materials/trash")) {
      return options.trash?.() ?? jsonResponse(trashBody([]));
    }
    if (url.includes("/api/inspection-work/materials/confirm-missing")) {
      state.confirm += 1;
      options.onConfirm?.({ body: String(init?.body ?? "") });
      return options.confirm?.() ?? options.list();
    }
    if (url.includes("/api/inspection-work/materials/scan")) {
      state.scan += 1;
      options.onScan?.({ body: String(init?.body ?? "") });
      return options.scan?.() ?? options.list();
    }
    if (url.includes("/api/inspection-work/materials?")) {
      state.list += 1;
      return options.list();
    }
    throw new Error(`unexpected ${url}`);
  });
  return state;
}

describe("檢測對象素材區", () => {
  it("照片與檔案以分類切換，照片列只有縮圖按鈕並由右鍵選單檢視或下載", async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    mockMaterialsFetch({
      list: () => jsonResponse(listBody([photoRecord({ used: true })], [fileRecord()])),
    });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    const photoItem = (await within(section).findByText("照片_001")).closest("li");
    expect(photoItem).not.toBeNull();
    const photoRow = photoItem as HTMLElement;
    expect(within(photoRow).getByText("已使用")).toBeInTheDocument();
    // 照片列不顯示原始檔名，開啟檢視器才看得到。
    expect(within(photoRow).queryByText(/原始檔名/)).toBeNull();
    expect(within(photoRow).getByText("500 位元組")).toBeInTheDocument();
    expect(screen.queryByText("檔案_001")).toBeNull();
    // 照片列唯一的按鈕是可存取的縮圖檢視目標。
    expect(within(photoRow).getAllByRole("button")).toHaveLength(1);
    expect(
      within(photoRow).getByRole("button", { name: "檢視照片 照片_001" }),
    ).toBeInTheDocument();
    expect(within(photoRow).queryByRole("link")).toBeNull();

    fireEvent.contextMenu(photoRow);
    const photoMenu = await screen.findByRole("menu");
    expect(
      within(photoMenu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["檢視", "編輯描述", "複製到其他檢測對象作業", "移入回收區"]);
    await user.click(within(photoMenu).getByRole("menuitem", { name: "檢視" }));
    const viewer = await screen.findByRole("dialog", { name: "照片_001" });
    expect(within(viewer).getByText("原始檔名 截圖.png")).toBeInTheDocument();
    expect(openSpy).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(within(section).getByRole("button", { name: /^檔案室/ }));
    const fileItem = (await within(section).findByText("檔案_001")).closest("li");
    expect(fileItem).not.toBeNull();
    const fileRow = fileItem as HTMLElement;
    expect(within(fileRow).queryByText("未使用")).toBeNull();
    expect(within(fileRow).queryByText("已使用")).toBeNull();
    expect(within(fileRow).getByText("2.0 KB")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    expect(within(fileRow).queryByRole("button")).toBeNull();
    expect(within(fileRow).queryByRole("link")).toBeNull();

    fireEvent.contextMenu(fileRow);
    const fileMenu = await screen.findByRole("menu");
    expect(
      within(fileMenu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["下載", "編輯描述", "複製到其他檢測對象作業", "移入回收區"]);
  });

  it("缺檔照片的右鍵選單多出確認遺失", async () => {
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody([photoRecord({ display_name: "照片_002", presence: "missing" })], []),
        ),
    });
    renderMaterials();

    const row = (await screen.findByText("照片_002")).closest("li") as HTMLElement;
    fireEvent.contextMenu(row);
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["檢視", "編輯描述", "複製到其他檢測對象作業", "確認遺失", "移入回收區"]);
  });

  it("素材列可用鍵盤聚焦並以 Shift+F10 開啟右鍵選單，焦點進入選單且 Enter 執行", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({ list: () => jsonResponse(listBody([photoRecord()], [])) });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    expect(row).toHaveAttribute("tabindex", "0");
    row.focus();
    expect(row).toHaveFocus();

    await user.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await screen.findByRole("menu");
    const viewItem = within(menu).getByRole("menuitem", { name: "檢視" });
    await waitFor(() => expect(viewItem).toHaveFocus());

    // Arrow keys move between the same items the mouse menu offers.
    await user.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("menuitem", { name: "編輯描述" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(viewItem).toHaveFocus();

    // Enter runs the focused item.
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "照片_001" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Closing the menu without choosing returns focus to the row.
    row.focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    const reopened = await screen.findByRole("menu");
    await waitFor(() => expect(reopened.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("素材列以選單鍵開啟同一份右鍵選單", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({ list: () => jsonResponse(listBody([photoRecord()], [])) });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    row.focus();
    await user.keyboard("{ContextMenu}");
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "檢視" })).toBeInTheDocument();
  });

  it("已鎖定作業只能瀏覽素材，所有寫入操作都不作用", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord({ used: true }),
              photoRecord({
                material_id: "c".repeat(32),
                serial: 2,
                display_name: "照片_002",
                presence: "missing",
              }),
            ],
            [fileRecord()],
          ),
        ),
      trash: () => jsonResponse(trashBody([trashItem()])),
    });
    renderMaterials([], true);

    const section = await screen.findByRole("region", { name: "素材區" });
    expect(
      await within(section).findByText("已完成作業的素材已鎖定，請先重新開啟作業後再修改素材。"),
    ).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "上傳素材" })).toBeDisabled();

    // Read-only browsing still works: filters, the viewer and categories.
    const usedRadio = within(section).getByRole("radio", { name: /^已\s*使用$/ });
    await user.click(usedRadio.closest("label") ?? usedRadio);
    expect(within(section).queryByText("照片_002")).toBeNull();
    expect(within(section).getByText("照片_001")).toBeInTheDocument();
    const allRadio = within(section).getByRole("radio", { name: /^全\s*部$/ });
    await user.click(allRadio.closest("label") ?? allRadio);
    expect(within(section).getByText("照片_002")).toBeInTheDocument();

    const row = within(section).getByText("照片_001").closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "檢視照片 照片_001" }));
    const viewer = await screen.findByRole("dialog", { name: "照片_001" });
    expect(within(viewer).getByText("已使用")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // The context menu keeps only the read-only item.
    fireEvent.contextMenu(row);
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["檢視"]);
    await user.keyboard("{Escape}");

    // Dropping files never enqueues an upload.
    fireEvent.dragEnter(section, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText("放開即可上傳檔案到素材區")).toBeNull();
    fireEvent.drop(section, {
      dataTransfer: {
        types: ["Files"],
        files: [new File(["png"], "鎖定拖入.png", { type: "image/png" })],
      },
    });
    expect(screen.queryByLabelText("上傳佇列")).toBeNull();

    // Trash rows keep restore and purge disabled.
    await user.click(within(section).getByRole("button", { name: /^回收區/ }));
    const trashRow = (await within(section).findByText("照片_001")).closest("li") as HTMLElement;
    expect(within(trashRow).getByRole("button", { name: /還\s*原/ })).toBeDisabled();
    expect(within(trashRow).getByRole("button", { name: "永久刪除" })).toBeDisabled();
  });

  it("左側分類欄顯示照片、檔案室與回收區數量並切換右側內容", async () => {
    const user = userEvent.setup();
    const body = listBody(
      [
        photoRecord(),
        photoRecord({ material_id: "c".repeat(32), serial: 2, display_name: "照片_002" }),
      ],
      [fileRecord()],
    );
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(
          trashBody([trashItem({ display_name: "回收照片_009", original_filename: "回收.png" })]),
        );
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(body);
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(body);
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const photosButton = await screen.findByRole("button", { name: /^照片/ });
    const filesButton = screen.getByRole("button", { name: /^檔案室/ });
    const trashButton = screen.getByRole("button", { name: /^回收區/ });
    await waitFor(() => expect(within(photosButton).getByText("2")).toBeInTheDocument());
    expect(within(filesButton).getByText("1")).toBeInTheDocument();
    await waitFor(() => expect(within(trashButton).getByText("1")).toBeInTheDocument());

    expect(photosButton).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("照片_001")).toBeInTheDocument();
    expect(screen.queryByText("檔案_001")).toBeNull();

    await user.click(filesButton);
    expect(await screen.findByText("檔案_001")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    expect(filesButton).toHaveAttribute("aria-pressed", "true");

    await user.click(trashButton);
    expect(await screen.findByText("回收照片_009")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    expect(screen.queryByText("檔案_001")).toBeNull();
    expect(trashButton).toHaveAttribute("aria-pressed", "true");
  });

  it("點照片列開啟應用內檢視器並顯示狀態、原始檔名、大小與描述", async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, "open");
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord({ used: true, description: "異常畫面" }),
              photoRecord({ material_id: "c".repeat(32), serial: 2, display_name: "照片_002" }),
            ],
            [],
          ),
        ),
    });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "檢視照片 照片_001" }));

    const dialog = await screen.findByRole("dialog", { name: "照片_001" });
    expect(openSpy).not.toHaveBeenCalled();
    expect(within(dialog).getByText("已使用")).toBeInTheDocument();
    expect(within(dialog).getByText("原始檔名 截圖.png")).toBeInTheDocument();
    expect(within(dialog).getByText("500 位元組")).toBeInTheDocument();
    expect(within(dialog).getByText("異常畫面")).toBeInTheDocument();
    expect(within(dialog).getByText("第 1 張，共 2 張")).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /裁切/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /標註/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /旋轉/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /匯出/ })).toBeNull();

    // 上下張按鈕就在畫面上，不必記鍵盤。
    const next = within(dialog).getByRole("button", { name: "下一張" });
    expect(within(dialog).getByRole("button", { name: "上一張" })).toBeInTheDocument();

    // 滾輪以游標為中心縮放。
    const stage = dialog.querySelector(".inspection-material-viewer__stage-wrap") as HTMLElement;
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.wheel(stage, { deltaY: -240, clientX: 400, clientY: 300 });
    const image = stage.querySelector("img") as HTMLImageElement;
    await waitFor(() => expect(image.style.transform).toMatch(/scale\((?!1\))/));

    await user.click(next);
    const second = await screen.findByRole("dialog", { name: "照片_002" });
    expect(within(second).getByText("第 2 張，共 2 張")).toBeInTheDocument();
    await user.click(within(second).getByRole("button", { name: "上一張" }));
    expect(await screen.findByRole("dialog", { name: "照片_001" })).toBeInTheDocument();
  });

  it("檢視器以左右方向鍵在目前篩選後的照片清單換張，Esc 關閉", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord({
                used: true,
                display_name: "照片_已用一",
                original_filename: "一.png",
              }),
              photoRecord({
                material_id: "c".repeat(32),
                serial: 2,
                display_name: "照片_未用",
                original_filename: "未.png",
              }),
              photoRecord({
                material_id: "d".repeat(32),
                serial: 3,
                used: true,
                display_name: "照片_已用二",
                original_filename: "二.png",
              }),
            ],
            [],
          ),
        ),
    });
    renderMaterials();

    const usedRadio = await screen.findByRole("radio", { name: /^已\s*使用$/ });
    await user.click(usedRadio.closest("label") ?? usedRadio);
    const firstRow = (await screen.findByText("照片_已用一")).closest("li") as HTMLElement;
    await user.click(within(firstRow).getByRole("button", { name: "檢視照片 照片_已用一" }));

    let dialog = await screen.findByRole("dialog", { name: "照片_已用一" });
    expect(within(dialog).getByText("第 1 張，共 2 張")).toBeInTheDocument();
    expect(within(dialog).getByText("原始檔名 一.png")).toBeInTheDocument();

    await user.keyboard("{ArrowRight}");
    dialog = await screen.findByRole("dialog", { name: "照片_已用二" });
    expect(within(dialog).getByText("第 2 張，共 2 張")).toBeInTheDocument();
    expect(within(dialog).getByText("原始檔名 二.png")).toBeInTheDocument();
    expect(screen.queryByText("照片_未用")).toBeNull();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("dialog", { name: "照片_已用二" })).toBeInTheDocument();
    expect(within(dialog).getByText("第 2 張，共 2 張")).toBeInTheDocument();

    await user.keyboard("{ArrowLeft}");
    dialog = await screen.findByRole("dialog", { name: "照片_已用一" });
    expect(within(dialog).getByText("第 1 張，共 2 張")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("dialog", { name: "照片_已用一" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("照片_已用一")).toBeInTheDocument();
  });

  it("只有照片縮圖開啟檢視器，名稱、狀態、描述與列內空白都不開啟", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(listBody([photoRecord({ used: true, description: "異常畫面" })], [])),
    });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;

    await user.click(within(row).getByText("照片_001"));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(within(row).getByText("已使用"));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(within(row).getByText("異常畫面"));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(row);
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(within(row).getByRole("button", { name: "檢視照片 照片_001" }));
    const viewer = await screen.findByRole("dialog", { name: "照片_001" });
    const image = viewer.querySelector("img") as HTMLImageElement;
    // 顯示副本是預設變體（不帶 variant 參數），檢視器不得使用縮圖。
    expect(image.getAttribute("src")).toContain(`material_id=${"a".repeat(32)}`);
    expect(image.getAttribute("src")).not.toContain("variant=thumb");
  });

  it("缺檔照片沒有縮圖按鈕，右鍵與鍵盤選單仍可檢視", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord(),
              photoRecord({
                material_id: "c".repeat(32),
                serial: 2,
                display_name: "照片_002",
                presence: "missing",
              }),
            ],
            [],
          ),
        ),
    });
    renderMaterials();

    const normalRow = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    expect(
      within(normalRow).getByRole("button", { name: "檢視照片 照片_001" }),
    ).toBeInTheDocument();

    const missingRow = (await screen.findByText("照片_002")).closest("li") as HTMLElement;
    expect(missingRow.querySelector("img")).toBeNull();
    expect(within(missingRow).queryByRole("button")).toBeNull();

    fireEvent.contextMenu(missingRow);
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "檢視" }));
    const viewer = await screen.findByRole("dialog", { name: "照片_002" });
    expect(within(viewer).getByText("素材檔案遺失，無法預覽")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 缺檔照片列仍可聚焦，Shift+F10 選單的檢視仍可執行。
    missingRow.focus();
    expect(missingRow).toHaveFocus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await screen.findByRole("menu");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "照片_002" })).toBeInTheDocument();
  });

  it("整列可拖曳並保留素材身分，縮圖停用原生圖片拖曳", async () => {
    mockMaterialsFetch({ list: () => jsonResponse(listBody([photoRecord()], [])) });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    expect(row).toHaveAttribute("tabindex", "0");
    expect(row).toHaveAttribute("draggable", "true");

    const thumb = within(row).getByRole("button", { name: "檢視照片 照片_001" });
    expect(thumb).toHaveAttribute("draggable", "false");
    const image = row.querySelector("img") as HTMLImageElement;
    expect(image).not.toBeNull();
    expect(image).toHaveAttribute("draggable", "false");
    expect(image.getAttribute("src")).toContain("variant=thumb");

    // 從列內非縮圖位置開始拖曳：事件冒泡到素材列，傳遞既有素材身分。
    const dataTransfer = { types: [FIGURE_MATERIAL_MIME], setData: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(within(row).getByText("照片_001"), { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith(FIGURE_MATERIAL_MIME, "a".repeat(32));
    expect(dataTransfer.effectAllowed).toBe("copy");
  });

  it("檢視未使用且沒有描述的照片顯示未使用與空白提示", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({ list: () => jsonResponse(listBody([photoRecord()], [])) });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "檢視照片 照片_001" }));

    const dialog = await screen.findByRole("dialog", { name: "照片_001" });
    expect(within(dialog).getByText("未使用")).toBeInTheDocument();
    expect(within(dialog).getByText("尚未填寫描述")).toBeInTheDocument();
  });

  it("檢視器開啟時，文字輸入聚焦不會被左右鍵換張", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord(),
              photoRecord({ material_id: "c".repeat(32), serial: 2, display_name: "照片_002" }),
            ],
            [],
          ),
        ),
    });
    renderMaterials();

    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "檢視照片 照片_001" }));
    const dialog = await screen.findByRole("dialog", { name: "照片_001" });

    const input = document.createElement("input");
    document.body.append(input);
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => input,
    });
    try {
      fireEvent.keyDown(document, { key: "ArrowRight" });
      expect(screen.getByRole("dialog", { name: "照片_001" })).toBeInTheDocument();
      expect(within(dialog).getByText("第 1 張，共 2 張")).toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(document, "activeElement");
      input.remove();
    }
  });

  it("照片列顯示縮圖、顯示名稱、大小與描述空白提示，不顯示原始檔名", async () => {
    const body = listBody(
      [
        photoRecord(),
        photoRecord({
          material_id: "c".repeat(32),
          serial: 2,
          display_name: "照片_002",
          description: "異常畫面",
        }),
      ],
      [],
    );
    mockMaterialsFetch({ list: () => jsonResponse(body) });
    renderMaterials();

    const emptyRow = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    expect(emptyRow).not.toBeNull();
    const thumbnail = emptyRow.querySelector("img");
    expect(thumbnail?.getAttribute("src")).toContain("variant=thumb");
    expect(thumbnail?.getAttribute("src")).toContain(`material_id=${"a".repeat(32)}`);
    expect(within(emptyRow).queryByText(/原始檔名/)).toBeNull();
    expect(within(emptyRow).getByText("500 位元組")).toBeInTheDocument();
    expect(within(emptyRow).getByText("尚未填寫描述")).toBeInTheDocument();

    const describedRow = (await screen.findByText("照片_002")).closest("li") as HTMLElement;
    expect(within(describedRow).getByText("異常畫面")).toBeInTheDocument();
    expect(within(describedRow).queryByText("尚未填寫描述")).toBeNull();
  });

  it("已使用照片有徽章，缺檔素材有對應狀態標籤", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord({ used: true }),
              photoRecord({
                material_id: "c".repeat(32),
                serial: 2,
                display_name: "照片_002",
                presence: "missing",
              }),
            ],
            [
              fileRecord({ presence: "missing" }),
              fileRecord({
                material_id: "d".repeat(32),
                serial: 2,
                display_name: "檔案_002",
                presence: "missing_confirmed",
              }),
            ],
          ),
        ),
    });
    renderMaterials();

    const usedRow = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    expect(within(usedRow).getByText("已使用")).toBeInTheDocument();
    const missingPhotoRow = (await screen.findByText("照片_002")).closest("li") as HTMLElement;
    expect(within(missingPhotoRow).getByText("檔案遺失")).toBeInTheDocument();
    expect(within(missingPhotoRow).queryByText("已使用")).toBeNull();

    await user.click(await screen.findByRole("button", { name: /^檔案室/ }));
    const missingFileRow = (await screen.findByText("檔案_001")).closest("li") as HTMLElement;
    expect(within(missingFileRow).getByText("檔案遺失")).toBeInTheDocument();
    const confirmedRow = (await screen.findByText("檔案_002")).closest("li") as HTMLElement;
    expect(within(confirmedRow).getByText("已確認遺失")).toBeInTheDocument();
  });

  it("照片清單以全部、已使用、未使用與缺檔四段篩選", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [
              photoRecord({ used: true, display_name: "照片_已使用" }),
              photoRecord({
                material_id: "c".repeat(32),
                serial: 2,
                display_name: "照片_未使用",
              }),
              photoRecord({
                material_id: "d".repeat(32),
                serial: 3,
                display_name: "照片_遺失",
                presence: "missing",
              }),
              photoRecord({
                material_id: "e".repeat(32),
                serial: 4,
                display_name: "照片_已確認",
                presence: "missing_confirmed",
              }),
            ],
            [],
          ),
        ),
    });
    renderMaterials();

    const clickRadio = async (name: RegExp): Promise<void> => {
      const radio = screen.getByRole("radio", { name });
      await user.click(radio.closest("label") ?? radio);
    };

    const all = await screen.findByRole("radio", { name: /^全\s*部$/ });
    expect(all).toBeChecked();
    expect(screen.queryByText("一般清單")).toBeNull();

    expect(await screen.findByText("照片_已使用")).toBeInTheDocument();
    expect(screen.getByText("照片_未使用")).toBeInTheDocument();
    expect(screen.getByText("照片_遺失")).toBeInTheDocument();
    expect(screen.getByText("照片_已確認")).toBeInTheDocument();

    await clickRadio(/^已\s*使用$/);
    expect(screen.getByText("照片_已使用")).toBeInTheDocument();
    expect(screen.queryByText("照片_未使用")).toBeNull();
    expect(screen.queryByText("照片_遺失")).toBeNull();
    expect(screen.queryByText("照片_已確認")).toBeNull();

    await clickRadio(/^未\s*使用$/);
    expect(screen.queryByText("照片_已使用")).toBeNull();
    const unusedRow = screen.getByText("照片_未使用").closest("li") as HTMLElement;
    expect(within(unusedRow).queryByText("已使用")).toBeNull();
    expect(screen.getByText("照片_遺失")).toBeInTheDocument();
    expect(screen.getByText("照片_已確認")).toBeInTheDocument();

    await clickRadio(/^缺\s*檔$/);
    expect(screen.queryByText("照片_已使用")).toBeNull();
    expect(screen.queryByText("照片_未使用")).toBeNull();
    const missingRow = screen.getByText("照片_遺失").closest("li") as HTMLElement;
    expect(within(missingRow).getByText("檔案遺失")).toBeInTheDocument();
    const confirmedRow = screen.getByText("照片_已確認").closest("li") as HTMLElement;
    expect(within(confirmedRow).getByText("已確認遺失")).toBeInTheDocument();

    await clickRadio(/^全\s*部$/);
    expect(screen.getByText("照片_已使用")).toBeInTheDocument();
    expect(screen.getByText("照片_未使用")).toBeInTheDocument();
  });

  it("篩選沒有結果時顯示篩選空狀態而非沒有照片", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () => jsonResponse(listBody([photoRecord({ display_name: "照片_未使用" })], [])),
    });
    renderMaterials();

    expect(await screen.findByText("照片_未使用")).toBeInTheDocument();
    const usedRadio = screen.getByRole("radio", { name: /^已\s*使用$/ });
    await user.click(usedRadio.closest("label") ?? usedRadio);

    expect(screen.getByText("沒有符合篩選條件的照片")).toBeInTheDocument();
    expect(screen.queryByText("尚無照片")).toBeNull();
    expect(screen.queryByText("照片_未使用")).toBeNull();
  });

  it("檔案室不套用照片篩選，缺檔檔案以列上標籤分辨", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(
          listBody(
            [],
            [
              fileRecord({ presence: "missing" }),
              fileRecord({
                material_id: "d".repeat(32),
                serial: 2,
                display_name: "檔案_002",
                presence: "missing_confirmed",
              }),
            ],
          ),
        ),
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^檔案室/ }));
    expect(await screen.findByText("檔案_001")).toBeInTheDocument();
    expect(screen.getByText("檔案_002")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "照片篩選" })).toBeNull();
    expect(screen.queryByText("一般清單")).toBeNull();

    const missingFileRow = screen.getByText("檔案_001").closest("li") as HTMLElement;
    expect(within(missingFileRow).getByText("檔案遺失")).toBeInTheDocument();
    const confirmedRow = screen.getByText("檔案_002").closest("li") as HTMLElement;
    expect(within(confirmedRow).getByText("已確認遺失")).toBeInTheDocument();
  });

  it("檔案列顯示檔型圖示、顯示名稱、原始檔名、大小與狀態", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({
      list: () =>
        jsonResponse(listBody([], [fileRecord({ presence: "missing", size_bytes: 2048 })])),
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^檔案室/ }));
    const fileRow = (await screen.findByText("檔案_001")).closest("li") as HTMLElement;
    expect(fileRow.querySelector(".anticon-file-text")).not.toBeNull();
    expect(within(fileRow).getByText("原始檔名 封包.pcap")).toBeInTheDocument();
    expect(within(fileRow).getByText("2.0 KB")).toBeInTheDocument();
    expect(within(fileRow).getByText("檔案遺失")).toBeInTheDocument();
  });

  it("上傳素材顯示進度並在完成後重新查詢清單", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const uploaded = photoRecord({ material_id: "c".repeat(32), display_name: "照片_002" });
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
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
    expect(request?.url).toBe("/api/inspection-work/materials/upload");
    const form = request?.body as FormData;
    expect(form.get("path")).toBe("C:\\projects\\測試專案");
    expect(form.get("test_item_id")).toBe("6.1.1");
    expect(form.get("target")).toBe("UAV");
    expect(form.get("file")).toBeInstanceOf(File);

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
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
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
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderMaterials();

    const photoRow = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    fireEvent.contextMenu(photoRow);
    await user.click(await screen.findByRole("menuitem", { name: "編輯描述" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByRole("textbox", { name: "素材描述" });
    await user.type(input, "異常畫面");
    await user.click(within(dialog).getByRole("button", { name: "儲存描述" }));

    expect(await screen.findByText("照片_001_異常畫面")).toBeInTheDocument();
    expect(screen.getByText("異常畫面")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "素材描述" })).toBeNull();
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({
      path: "C:\\projects\\測試專案",
      test_item_id: "6.1.1",
      target: "UAV",
      material_id: "a".repeat(32),
      description: "異常畫面",
    });
  });

  it("取消編輯描述不會送出變更且列上描述不變", async () => {
    const user = userEvent.setup();
    const descriptionBodies: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/description")) {
        descriptionBodies.push(String(init?.body ?? ""));
        return jsonResponse(photoRecord({ description: "不該被儲存" }));
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const photoRow = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    fireEvent.contextMenu(photoRow);
    await user.click(await screen.findByRole("menuitem", { name: "編輯描述" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "素材描述" }), "不該被儲存");
    await user.click(within(dialog).getByRole("button", { name: "取消" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(descriptionBodies).toHaveLength(0);
    expect(screen.getByText("尚未填寫描述")).toBeInTheDocument();
    expect(screen.queryByText("不該被儲存")).toBeNull();
  });

  it("清單載入失敗時在素材區顯示可理解原因", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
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

  it("大量選取交由受控佇列逐檔上傳並可個別重試", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    mockMaterialsFetch({ list: () => jsonResponse(listBody([], [])) });
    const user = userEvent.setup();
    const { container } = renderMaterials();
    await screen.findByText("尚無照片");

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(["1"], "照片一.png", { type: "image/png" }),
          new File(["2"], "照片二.png", { type: "image/png" }),
          new File(["3"], "照片三.png", { type: "image/png" }),
          new File(["4"], "照片四.png", { type: "image/png" }),
        ],
      },
    });

    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(2));
    await waitFor(() => expect(screen.getAllByText("上傳中 0%")).toHaveLength(2));
    expect(screen.getAllByText("等待中")).toHaveLength(2);
    expect(FakeUploadRequest.all).toHaveLength(2);

    uploadRequestAt(0).progress(50, 100);
    expect(await screen.findByText("上傳中 50%")).toBeInTheDocument();

    uploadRequestAt(0).respond(201, photoRecord({ material_id: "d".repeat(32) }));
    await waitFor(() => expect(screen.queryByText("照片一.png")).toBeNull());
    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(3));

    uploadRequestAt(1).respond(422, {
      code: "material_image_content_invalid",
      message_key: "errors.inspectionWork.imageContentInvalid",
      field_path: "file",
      params: {},
      issues: [],
    });
    expect(await screen.findByText("照片二.png")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "檔案內容不是支援的圖片格式（JPEG、PNG、WebP、HEIC、HEIF），未存入照片區",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(4));
    // 成功的項目已經離開佇列，只剩失敗的那一筆。
    expect(screen.getAllByRole("listitem")).not.toHaveLength(0);
    expect(screen.queryByText("照片一.png")).toBeNull();

    uploadRequestAt(2).respond(201, photoRecord({ material_id: "f".repeat(32), serial: 2 }));
    uploadRequestAt(3).respond(201, photoRecord({ material_id: "g".repeat(32), serial: 3 }));
    await waitFor(() => expect(screen.queryByText("照片三.png")).toBeNull());
    expect(screen.queryByText("照片四.png")).toBeNull();

    await user.click(screen.getByRole("button", { name: "重新上傳" }));
    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(5));
    const retried = uploadRequestAt(4);
    expect((retried.body as FormData).get("file")).toBeInstanceOf(File);

    retried.respond(201, photoRecord({ material_id: "e".repeat(32), serial: 4 }));
    await waitFor(() => expect(screen.queryByLabelText("上傳佇列")).toBeNull());
  });

  it("開啟素材區自動掃描一次並可手動重新整理", async () => {
    const user = userEvent.setup();
    const scans: string[] = [];
    const state = mockMaterialsFetch({
      list: () => jsonResponse(listBody([], [fileRecord()])),
      onScan: (call) => scans.push(call.body),
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^檔案室/ }));
    expect(await screen.findByText("檔案_001")).toBeInTheDocument();
    await waitFor(() => expect(scans).toHaveLength(1));
    expect(scans[0]).toContain("6.1.1");
    expect(scans[0]).toContain("UAV");
    expect(scans[0]).toContain("測試專案");
    expect(state.list).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole("button", { name: "重新整理" }));
    await waitFor(() => expect(scans).toHaveLength(2));
  });

  it("重新整理重新掃描並以掃描結果更新照片與檔案清單", async () => {
    const user = userEvent.setup();
    let scanCalls = 0;
    const initial = listBody([photoRecord()], [fileRecord()]);
    const rescanned = listBody(
      [
        photoRecord(),
        photoRecord({ material_id: "c".repeat(32), serial: 2, display_name: "照片_002" }),
      ],
      [
        fileRecord(),
        fileRecord({ material_id: "d".repeat(32), serial: 2, display_name: "檔案_002" }),
      ],
    );
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([trashItem({ display_name: "回收照片_009" })]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        scanCalls += 1;
        return jsonResponse(scanCalls === 1 ? initial : rescanned);
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(initial);
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    expect(await screen.findByText("照片_001")).toBeInTheDocument();
    expect(screen.queryByText("照片_002")).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新整理" }));
    expect(await screen.findByText("照片_002")).toBeInTheDocument();
    expect(scanCalls).toBe(2);

    await user.click(screen.getByRole("button", { name: /^檔案室/ }));
    expect(await screen.findByText("檔案_002")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /重新整理/ }));
    await waitFor(() => expect(scanCalls).toBe(3));

    await user.click(screen.getByRole("button", { name: /^回收區/ }));
    expect(await screen.findByText("回收照片_009")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /重新整理/ })).toBeNull();
  });

  it("掃描失敗時在素材區顯示錯誤且保留已載入清單", async () => {
    const user = userEvent.setup();
    let scanCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        scanCalls += 1;
        return scanCalls === 1
          ? jsonResponse(listBody([photoRecord()], []))
          : errorResponse(500, {
              code: "material_write_failed",
              message_key: "errors.inspectionWork.materialWriteFailed",
              field_path: null,
              params: {},
              issues: [],
            });
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    expect(await within(section).findByText("照片_001")).toBeInTheDocument();

    await user.click(within(section).getByRole("button", { name: "重新整理" }));

    expect(await within(section).findByText("重新掃描素材失敗")).toBeInTheDocument();
    expect(within(section).getByText("素材寫入失敗，請確認磁碟狀態後重試")).toBeInTheDocument();
    expect(scanCalls).toBe(2);
    expect(within(section).getByText("照片_001")).toBeInTheDocument();
    expect(within(section).queryByText("尚無照片")).toBeNull();
  });

  it("缺檔檔案確認遺失後留在清單並改顯示已確認遺失", async () => {
    const user = userEvent.setup();
    const normal = photoRecord();
    const missing = fileRecord({
      material_id: "c".repeat(32),
      display_name: "檔案_002",
      presence: "missing",
    });
    const confirmBodies: string[] = [];
    const state = mockMaterialsFetch({
      list: () => jsonResponse(listBody([normal], [missing])),
      confirm: () => jsonResponse({ ...missing, presence: "missing_confirmed" }),
      onConfirm: (call) => confirmBodies.push(call.body),
    });
    renderMaterials();

    expect(await screen.findByText("照片_001")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^檔案室/ }));
    expect(await screen.findByText("檔案_002")).toBeInTheDocument();
    expect(screen.getByText("檔案遺失")).toBeInTheDocument();

    const missingRow = screen.getByText("檔案_002").closest("li") as HTMLElement;
    fireEvent.contextMenu(missingRow);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "確認遺失" })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "確認遺失" }));
    await waitFor(() => expect(state.confirm).toBe(1));
    expect(confirmBodies[0]).toContain("c".repeat(32));
    expect(confirmBodies[0]).toContain("6.1.1");

    expect(await screen.findByText("檔案_002")).toBeInTheDocument();
    const confirmedMissingItem = screen.getByText("檔案_002").closest("li") as HTMLElement;
    expect(within(confirmedMissingItem).getByText("已確認遺失")).toBeInTheDocument();
    expect(within(confirmedMissingItem).queryByText("檔案遺失")).toBeNull();
  });

  it("離開素材區時中斷傳輸中的上傳", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    mockMaterialsFetch({ list: () => jsonResponse(listBody([], [])) });
    const { container, unmount } = renderMaterials();
    await screen.findByText("尚無照片");

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "進行中.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(1));

    unmount();

    expect(uploadRequestAt(0).aborted).toBe(true);
  });

  it("被引用照片無法移入回收區並列出全部引用位置", async () => {
    const user = userEvent.setup();
    const deleteBodies: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/delete")) {
        deleteBodies.push(String(init?.body ?? ""));
        return errorResponse(409, {
          code: "material_in_use",
          message_key: "errors.inspectionWork.materialInUse",
          field_path: "material_id",
          params: { usages: "圖組一, 圖組二" },
          issues: [
            {
              field_path: "material_id",
              message_key: "errors.inspectionWork.materialInUseLocation",
              params: { location: "圖組一" },
            },
            {
              field_path: "material_id",
              message_key: "errors.inspectionWork.materialInUseLocation",
              params: { location: "圖組二" },
            },
          ],
        });
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const photoItem = (await screen.findByText("照片_001")).closest("li");
    expect(photoItem).not.toBeNull();
    fireEvent.contextMenu(photoItem as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "移入回收區" }));

    expect(
      await screen.findByText("此素材仍被引用，無法移入回收區；仍使用此素材的位置如下"),
    ).toBeInTheDocument();
    expect(screen.getByText("引用位置：圖組一")).toBeInTheDocument();
    expect(screen.getByText("引用位置：圖組二")).toBeInTheDocument();
    expect(screen.getByText("照片_001")).toBeInTheDocument();
    expect(deleteBodies).toHaveLength(1);
    expect(deleteBodies[0]).toContain("a".repeat(32));
    expect(deleteBodies[0]).toContain("6.1.1");
  });

  it("未被引用素材移入回收區後從清單消失", async () => {
    const user = userEvent.setup();
    const trashed = {
      material_id: "a".repeat(32),
      kind: "photo",
      serial: 1,
      description: "",
      display_name: "照片_001",
      original_filename: "截圖.png",
      stored_filename: "截圖.png",
      relative_path: "inspection-materials/6.1.1/UAV/trash/2026-11-18/photos/截圖.png",
      original_relative_path: "inspection-materials/6.1.1/UAV/photos/a.png",
      size_bytes: 500,
      content_type: "image/png",
      presence: "normal",
      deleted_date: "2026-11-18",
      deleted_at: "2026-11-18T10:00:00",
    };
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/delete")) {
        expect(String(init?.body ?? "")).toContain("a".repeat(32));
        return jsonResponse(trashed);
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return listCalls <= 1
          ? jsonResponse(listBody([photoRecord()], []))
          : jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const photoItem = (await screen.findByText("照片_001")).closest("li");
    fireEvent.contextMenu(photoItem as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "移入回收區" }));

    expect(await screen.findByText("尚無照片")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    expect(listCalls).toBeGreaterThanOrEqual(2);
  });

  it("回收區依刪除日期分組，最新日期在前，照片與檔案共用同一份清單", async () => {
    const user = userEvent.setup();
    const trashCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        trashCalls.push(url);
        return jsonResponse(
          trashBody([
            trashItem(),
            trashItem({
              material_id: "b".repeat(32),
              kind: "file",
              serial: 2,
              display_name: "檔案_002",
              original_filename: "封包.pcap",
              stored_filename: "封包.pcap",
              relative_path: "inspection-materials/6.1.1/UAV/trash/2026-11-18/files/封包.pcap",
              content_type: "application/octet-stream",
              size_bytes: 2048,
              deleted_at: "2026-11-18T11:30:00",
            }),
            trashItem({
              material_id: "c".repeat(32),
              serial: 3,
              display_name: "照片_003",
              original_filename: "全景.jpg",
              stored_filename: "全景.jpg",
              relative_path: "inspection-materials/6.1.1/UAV/trash/2026-11-17/photos/全景.jpg",
              content_type: "image/jpeg",
              deleted_date: "2026-11-17",
              deleted_at: "2026-11-17T09:00:00",
            }),
          ]),
        );
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^回收區/ }));

    expect(await screen.findByText("原始檔名 截圖.png")).toBeInTheDocument();
    expect(trashCalls[0]).toContain("test_item_id=6.1.1");
    expect(trashCalls[0]).toContain("target=UAV");

    const newest = screen.getByRole("heading", { name: "2026-11-18" });
    const older = screen.getByRole("heading", { name: "2026-11-17" });
    expect(newest.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const newestList = screen.getByRole("list", { name: "2026-11-18 刪除的素材" });
    expect(within(newestList).getAllByRole("listitem")).toHaveLength(2);
    expect(within(newestList).getByText("照片_001")).toBeInTheDocument();
    expect(within(newestList).getByText("原始檔名 截圖.png")).toBeInTheDocument();
    expect(within(newestList).getByText("500 位元組")).toBeInTheDocument();
    expect(within(newestList).getByText("檔案_002")).toBeInTheDocument();
    expect(within(newestList).getByText("原始檔名 封包.pcap")).toBeInTheDocument();
    expect(within(newestList).getByText("2.0 KB")).toBeInTheDocument();
    expect(within(newestList).getByText("刪除於 2026-11-18T11:30:00")).toBeInTheDocument();

    const olderList = screen.getByRole("list", { name: "2026-11-17 刪除的素材" });
    expect(within(olderList).getByText("照片_003")).toBeInTheDocument();
    expect(within(olderList).getByText("刪除於 2026-11-17T09:00:00")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "照片" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "檔案" })).toBeNull();
    expect(screen.queryByText("照片區")).toBeNull();
  });

  it("回收區沒有搜尋框，列上以可見按鈕還原與永久刪除且不開右鍵選單", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([trashItem()]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^回收區/ }));

    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    const item = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    expect(within(item).getByRole("button", { name: /還\s*原/ })).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: "永久刪除" })).toBeInTheDocument();

    fireEvent.contextMenu(item);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "還原" })).toBeNull();
  });

  it("還原後素材回到照片區並更新照片與回收區數量", async () => {
    const user = userEvent.setup();
    const restoreBodies: string[] = [];
    let trashCalls = 0;
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/restore")) {
        restoreBodies.push(String(init?.body ?? ""));
        return jsonResponse(photoRecord());
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        trashCalls += 1;
        return trashCalls <= 1
          ? jsonResponse(trashBody([trashItem()]))
          : jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return jsonResponse(listCalls <= 1 ? listBody([], []) : listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const photosButton = await screen.findByRole("button", { name: /^照片/ });
    const trashButton = screen.getByRole("button", { name: /^回收區/ });
    await user.click(trashButton);
    await waitFor(() => expect(within(trashButton).getByText("1")).toBeInTheDocument());

    const item = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    await user.click(within(item).getByRole("button", { name: /還\s*原/ }));

    await waitFor(() => expect(restoreBodies).toHaveLength(1));
    expect(restoreBodies[0]).toContain("a".repeat(32));
    expect(restoreBodies[0]).toContain("6.1.1");
    expect(restoreBodies[0]).toContain("UAV");
    expect(await screen.findByText("回收區目前沒有素材")).toBeInTheDocument();
    await waitFor(() => expect(within(trashButton).getByText("0")).toBeInTheDocument());
    await waitFor(() => expect(within(photosButton).getByText("1")).toBeInTheDocument());

    await user.click(photosButton);
    expect(await screen.findByText("照片_001")).toBeInTheDocument();
  });

  it("還原回收素材送出還原命令並從回收區移除", async () => {
    const user = userEvent.setup();
    const restoreBodies: string[] = [];
    let trashCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/restore")) {
        restoreBodies.push(String(init?.body ?? ""));
        return jsonResponse(photoRecord());
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        trashCalls += 1;
        return trashCalls <= 1
          ? jsonResponse(trashBody([trashItem()]))
          : jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^回收區/ }));
    const item = (await screen.findByText("照片_001")).closest("li");
    expect(item).not.toBeNull();
    await user.click(within(item as HTMLElement).getByRole("button", { name: /還\s*原/ }));

    expect(await screen.findByText("回收區目前沒有素材")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    await waitFor(() => expect(restoreBodies).toHaveLength(1));
    expect(restoreBodies[0]).toContain("a".repeat(32));
    expect(restoreBodies[0]).toContain("6.1.1");
    expect(restoreBodies[0]).toContain("UAV");
    expect(trashCalls).toBeGreaterThanOrEqual(2);
  });

  it("永久刪除須再次確認且失敗原因顯示在確認對話框內", async () => {
    const user = userEvent.setup();
    const purgeBodies: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/purge")) {
        purgeBodies.push(String(init?.body ?? ""));
        return errorResponse(500, {
          code: "material_write_failed",
          message_key: "errors.inspectionWork.materialWriteFailed",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([trashItem()]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    await user.click(await screen.findByRole("button", { name: /^回收區/ }));
    const item = (await screen.findByText("照片_001")).closest("li");
    await user.click(within(item as HTMLElement).getByRole("button", { name: "永久刪除" }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("永久刪除後無法還原，確定要刪除「照片_001」？"),
    ).toBeInTheDocument();
    expect(purgeBodies).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "永久刪除" }));

    await waitFor(() => expect(purgeBodies).toHaveLength(1));
    expect(purgeBodies[0]).toContain("a".repeat(32));
    expect(purgeBodies[0]).toContain('"confirm":true');
    expect(
      await within(dialog).findByText("素材寫入失敗，請確認磁碟狀態後重試"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("照片_001")).toBeInTheDocument();
  });

  it("永久刪除取消時保留素材，確認後移除並更新回收區數量", async () => {
    const user = userEvent.setup();
    const purgeBodies: string[] = [];
    let trashCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/purge")) {
        purgeBodies.push(String(init?.body ?? ""));
        return jsonResponse(trashItem());
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        trashCalls += 1;
        return trashCalls <= 1
          ? jsonResponse(trashBody([trashItem()]))
          : jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const trashButton = await screen.findByRole("button", { name: /^回收區/ });
    await user.click(trashButton);
    await waitFor(() => expect(within(trashButton).getByText("1")).toBeInTheDocument());
    const item = (await screen.findByText("照片_001")).closest("li") as HTMLElement;

    await user.click(within(item).getByRole("button", { name: "永久刪除" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(purgeBodies).toHaveLength(0);
    expect(screen.getByText("照片_001")).toBeInTheDocument();
    expect(within(trashButton).getByText("1")).toBeInTheDocument();

    await user.click(within(item).getByRole("button", { name: "永久刪除" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "永久刪除" }));

    await waitFor(() => expect(purgeBodies).toHaveLength(1));
    expect(purgeBodies[0]).toContain("a".repeat(32));
    expect(await screen.findByText("回收區目前沒有素材")).toBeInTheDocument();
    expect(screen.queryByText("照片_001")).toBeNull();
    await waitFor(() => expect(within(trashButton).getByText("0")).toBeInTheDocument());
  });

  it("跨檢測對象複製送出明確複製命令並建立目標素材", async () => {
    const user = userEvent.setup();
    const copyBodies: string[] = [];
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/copy")) {
        copyBodies.push(String(init?.body ?? ""));
        return jsonResponse(photoRecord({ material_id: "e".repeat(32) }));
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return listCalls <= 1
          ? jsonResponse(listBody([photoRecord()], []))
          : jsonResponse(
              listBody(
                [
                  photoRecord(),
                  photoRecord({ material_id: "e".repeat(32), display_name: "照片_002" }),
                ],
                [],
              ),
            );
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials(["GCS", "UAV_GCS"]);

    const photoItem = (await screen.findByText("照片_001")).closest("li");
    fireEvent.contextMenu(photoItem as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "複製到其他檢測對象作業" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/系統會在目標檢測對象建立獨立複本/)).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "GCS" })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "UAV＋GCS" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("radio", { name: "UAV＋GCS" }));
    await user.click(within(dialog).getByRole("button", { name: "建立複本" }));

    await waitFor(() => expect(copyBodies).toHaveLength(1));
    expect(copyBodies[0]).toContain('"source_target":"UAV"');
    expect(copyBodies[0]).toContain('"destination_target":"UAV_GCS"');
    expect(copyBodies[0]).toContain(`"material_id":"${"a".repeat(32)}"`);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("照片_002")).toBeInTheDocument();
  });

  it("複製失敗時在對話框內顯示原因且可取消離開", async () => {
    const user = userEvent.setup();
    let copyCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/copy")) {
        copyCalls += 1;
        return errorResponse(422, {
          code: "material_copy_same_target",
          message_key: "errors.inspectionWork.materialCopySameTarget",
          field_path: "destination_target",
          params: {},
          issues: [],
        });
      }
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        return jsonResponse(listBody([photoRecord()], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials(["GCS"]);

    const photoItem = (await screen.findByText("照片_001")).closest("li");
    fireEvent.contextMenu(photoItem as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "複製到其他檢測對象作業" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "建立複本" }));

    expect(
      await within(dialog).findByText("來源與目標檢測對象相同，請選擇其他檢測對象"),
    ).toBeInTheDocument();
    expect(copyCalls).toBe(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("檔案拖到素材區上方時顯示放置提示，離開後提示消失", async () => {
    mockMaterialsFetch({ list: () => jsonResponse(listBody([], [])) });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    expect(screen.queryByText("放開即可上傳檔案到素材區")).toBeNull();

    fireEvent.dragEnter(section, { dataTransfer: { types: ["Files"] } });
    expect(await screen.findByText("放開即可上傳檔案到素材區")).toBeInTheDocument();
    expect(screen.getByText("系統會依檔案內容自動分辨照片或檔案")).toBeInTheDocument();

    fireEvent.dragLeave(section, { dataTransfer: { types: ["Files"] } });
    await waitFor(() => expect(screen.queryByText("放開即可上傳檔案到素材區")).toBeNull());
  });

  it("放開拖入的檔案後排入上傳佇列並顯示進度", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const uploaded = photoRecord({ material_id: "c".repeat(32), display_name: "照片_002" });
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return listCalls === 1
          ? jsonResponse(listBody([], []))
          : jsonResponse(listBody([uploaded], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    await screen.findByText("尚無照片");
    fireEvent.dragEnter(section, { dataTransfer: { types: ["Files"] } });
    fireEvent.drop(section, {
      dataTransfer: {
        types: ["Files"],
        files: [new File(["png"], "拖入照片.png", { type: "image/png" })],
      },
    });

    await waitFor(() => expect(screen.queryByText("放開即可上傳檔案到素材區")).toBeNull());
    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(1));
    const request = uploadRequestAt(0);
    expect(request.url).toBe("/api/inspection-work/materials/upload");
    expect((request.body as FormData).get("file")).toBeInstanceOf(File);
    expect(screen.getByText("拖入照片.png")).toBeInTheDocument();

    request.progress(40, 100);
    expect(await screen.findByText("上傳中 40%")).toBeInTheDocument();

    request.respond(201, uploaded);
    expect(await screen.findByText("照片_002")).toBeInTheDocument();
    expect(screen.queryByText("上傳中 40%")).toBeNull();
  });

  it("拖曳既有照片到圖組時不顯示放置提示也不上傳", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    mockMaterialsFetch({ list: () => jsonResponse(listBody([photoRecord()], [])) });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    const row = (await screen.findByText("照片_001")).closest("li") as HTMLElement;
    // 整列都可拖曳，不再有獨立的拖曳把手。
    expect(row).toHaveAttribute("draggable", "true");
    expect(within(row).queryByLabelText("拖曳加入圖組")).toBeNull();
    const dataTransfer = {
      types: [FIGURE_MATERIAL_MIME],
      setData: vi.fn(),
      effectAllowed: "",
    };
    fireEvent.dragStart(row, { dataTransfer });

    fireEvent.dragEnter(section, { dataTransfer });
    fireEvent.dragOver(section, { dataTransfer });
    expect(screen.queryByText("放開即可上傳檔案到素材區")).toBeNull();

    fireEvent.drop(section, { dataTransfer: { ...dataTransfer, files: [] } });
    expect(screen.queryByText("放開即可上傳檔案到素材區")).toBeNull();
    expect(screen.queryByLabelText("上傳佇列")).toBeNull();
    expect(FakeUploadRequest.all).toHaveLength(0);
    expect(dataTransfer.setData).toHaveBeenCalledWith(FIGURE_MATERIAL_MIME, "a".repeat(32));
  });

  it("上傳按鈕仍可開啟檔案選擇", async () => {
    const user = userEvent.setup();
    mockMaterialsFetch({ list: () => jsonResponse(listBody([], [])) });
    const { container } = renderMaterials();
    await screen.findByText("尚無照片");

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, "click").mockImplementation(() => {});
    await user.click(screen.getByRole("button", { name: "上傳素材" }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it("拖入的檔案上傳失敗時顯示原因且可重試成功", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const user = userEvent.setup();
    const uploaded = photoRecord({ material_id: "c".repeat(32), display_name: "照片_拖入" });
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return listCalls === 1
          ? jsonResponse(listBody([], []))
          : jsonResponse(listBody([uploaded], []));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    await screen.findByText("尚無照片");
    fireEvent.drop(section, {
      dataTransfer: {
        types: ["Files"],
        files: [new File(["broken"], "拖入破圖.jpg", { type: "image/jpeg" })],
      },
    });

    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(1));
    uploadRequestAt(0).respond(422, {
      code: "material_image_content_invalid",
      message_key: "errors.inspectionWork.imageContentInvalid",
      field_path: "file",
      params: {},
      issues: [],
    });

    expect(await screen.findByText("拖入破圖.jpg")).toBeInTheDocument();
    expect(
      screen.getByText("檔案內容不是支援的圖片格式（JPEG、PNG、WebP、HEIC、HEIF），未存入照片區"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重新上傳" }));
    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(2));
    expect((uploadRequestAt(1).body as FormData).get("file")).toBeInstanceOf(File);

    uploadRequestAt(1).respond(201, uploaded);
    await waitFor(() => expect(screen.queryByLabelText("上傳佇列")).toBeNull());
    expect(await screen.findByText("照片_拖入")).toBeInTheDocument();
  });

  it("上傳失敗的項目可以關掉，不必留在畫面上", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const user = userEvent.setup();
    mockMaterialsFetch({ list: () => jsonResponse(listBody([], [])) });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    fireEvent.drop(section, {
      dataTransfer: {
        types: ["Files"],
        files: [new File(["broken"], "壞檔.jpg", { type: "image/jpeg" })],
      },
    });

    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(1));
    uploadRequestAt(0).respond(500, {
      code: "inspection_work_write_failed",
      message_key: "errors.unexpected",
      field_path: null,
      params: {},
      issues: [],
    });

    const queue = await screen.findByLabelText("上傳佇列");
    expect(within(queue).getByText("壞檔.jpg")).toBeInTheDocument();
    await user.click(within(queue).getByRole("button", { name: "關閉上傳項目" }));
    await waitFor(() => expect(screen.queryByLabelText("上傳佇列")).toBeNull());
  });

  it("拖入完成後照片進入照片區，其他檔案進入檔案室", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const user = userEvent.setup();
    const droppedPhoto = photoRecord({ material_id: "c".repeat(32), display_name: "拖入照片" });
    const droppedFile = fileRecord({
      material_id: "d".repeat(32),
      display_name: "拖入檔案",
    });
    let listCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/inspection-work/materials/trash")) {
        return jsonResponse(trashBody([]));
      }
      if (url.includes("/api/inspection-work/materials/scan")) {
        return jsonResponse(listBody([], []));
      }
      if (url.includes("/api/inspection-work/materials?")) {
        listCalls += 1;
        return listCalls === 1
          ? jsonResponse(listBody([], []))
          : jsonResponse(listBody([droppedPhoto], [droppedFile]));
      }
      throw new Error(`unexpected ${url}`);
    });
    renderMaterials();

    const section = await screen.findByRole("region", { name: "素材區" });
    await screen.findByText("尚無照片");
    fireEvent.drop(section, {
      dataTransfer: {
        types: ["Files"],
        files: [
          new File(["png"], "拖入照片.png", { type: "image/png" }),
          new File(["pcap"], "拖入檔案.pcap", { type: "application/octet-stream" }),
        ],
      },
    });

    await waitFor(() => expect(FakeUploadRequest.all).toHaveLength(2));
    uploadRequestAt(0).respond(201, droppedPhoto);
    uploadRequestAt(1).respond(201, droppedFile);
    await waitFor(() => expect(screen.queryByLabelText("上傳佇列")).toBeNull());

    expect(await screen.findByText("拖入照片")).toBeInTheDocument();
    expect(screen.queryByText("拖入檔案")).toBeNull();

    await user.click(screen.getByRole("button", { name: /^檔案室/ }));
    expect(await screen.findByText("拖入檔案")).toBeInTheDocument();
    expect(screen.queryByText("拖入照片")).toBeNull();
  });
});
