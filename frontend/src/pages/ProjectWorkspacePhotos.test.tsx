import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const projectPath = "C:\\projects\\測試專案";

const project = {
  project_id: "33333333-3333-3333-3333-333333333333",
  name: "測試專案",
  path: projectPath,
  standard_id: "uav-security",
  standard_version: "1.0",
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  chapter_ids: ["6"],
  values: { "client.name": "委託單位" },
  photos: { "uav.photos": { "uav.front": "uav.front.png" } },
  photo_versions: { "uav.photos": { "uav.front": "version-1" } },
};

const catalog = {
  groups: [
    {
      id: "general",
      display_name: "一般",
      fields: [
        {
          id: "client.name",
          display_name: "委託單位",
          field_type: "single_line_text",
          requirement: "optional",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [],
        },
        {
          id: "uav.photos",
          display_name: "UAV 照片",
          field_type: "photo_group",
          requirement: "optional",
          declaration_tag: null,
          declaration_tag_history: [],
          is_active: true,
          photo_slots: [
            {
              id: "uav.front",
              display_name: "UAV 正面",
              requirement: "required_before_report",
              is_active: true,
            },
            {
              id: "uav.side",
              display_name: "UAV 側面",
              requirement: "optional",
              is_active: true,
            },
          ],
        },
      ],
    },
  ],
};

const standard = {
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  standard_id: "uav-security",
  name: "無人機資安規範",
  version: "1.0",
  status: "active",
  structure_locked: true,
  locked_at: "2026-10-28T00:00:00+08:00",
  last_corrected_at: null,
  chapters: [{ chapter_id: "6", name: "無人機系統", test_items: [] }],
};

const tinyPngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function pngFile(name: string): File {
  return new File([Uint8Array.from(atob(tinyPngBase64), (c) => c.charCodeAt(0))], name, {
    type: "image/png",
  });
}

function selectFile(label: string, file: File): void {
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
}

function renderWorkspace() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter
        initialEntries={[`/projects/workspace?path=${encodeURIComponent(projectPath)}`]}
      >
        <Routes>
          <Route path="/projects/workspace" element={<ProjectWorkspacePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockWorkspace(fetchImpl?: (url: string, init?: RequestInit) => Promise<Response | null>) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (fetchImpl) {
      const handled = await fetchImpl(url, init as RequestInit | undefined).catch(() => null);
      if (handled) return handled;
    }
    if (url === "/api/projects/open") return jsonResponse(project);
    if (url === "/api/project-information/catalog") return jsonResponse(catalog);
    if (url === "/api/standards/11111111-1111-1111-1111-111111111111")
      return jsonResponse(standard);
    throw new Error(`unexpected fetch ${url}`);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案基本照片管理", () => {
  it("顯示照片需求、縮圖、檔名及必填狀態", async () => {
    mockWorkspace();
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));

    expect(await screen.findByText("UAV 正面")).toBeInTheDocument();
    expect(screen.getByText("報告前必填")).toBeInTheDocument();
    expect(screen.getByText("uav.front.png")).toBeInTheDocument();
    const slotBox =
      screen.getByText("uav.front.png").closest("div[data-field-path]") ?? document.body;
    expect(within(slotBox as HTMLElement).getByText("已儲存")).toBeInTheDocument();
    const thumbnail = screen.getByAltText("照片預覽：UAV 正面");
    expect(thumbnail.getAttribute("src")).toContain("/api/projects/photos/content");
    expect(thumbnail.getAttribute("src")).toContain("slot_id=uav.front");
    expect(thumbnail.getAttribute("src")).toContain("v=version-1");
    expect(screen.getByText("UAV 側面")).toBeInTheDocument();
  });

  it("儲存無關欄位後，照片預覽網址與版本維持不變", async () => {
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/save" && init?.method === "PUT") {
        return jsonResponse(project);
      }
      return null;
    });
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    const thumbnail = await screen.findByAltText("照片預覽：UAV 正面");
    const before = thumbnail.getAttribute("src");

    await userEvent.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("專案已儲存")).toBeInTheDocument();

    expect(screen.getByAltText("照片預覽：UAV 正面").getAttribute("src")).toBe(before);
    expect(before).toContain("v=version-1");
  });

  it("儲存回傳新版本後，照片預覽改用新版本網址", async () => {
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/save" && init?.method === "PUT") {
        return jsonResponse({
          ...project,
          photos: { "uav.photos": { "uav.front": "uav.front-v2.png" } },
          photo_versions: { "uav.photos": { "uav.front": "version-2" } },
        });
      }
      return null;
    });
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByAltText("照片預覽：UAV 正面");

    await userEvent.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("專案已儲存")).toBeInTheDocument();

    const thumbnail = screen.getByAltText("照片預覽：UAV 正面");
    expect(thumbnail.getAttribute("src")).toContain("v=version-2");
    expect(thumbnail.getAttribute("src")).not.toContain("version-1");
  });

  it("選擇新照片後暫存並以未儲存預覽呈現", async () => {
    let stagedBody: unknown = null;
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/photos/stage" && init?.method === "POST") {
        stagedBody = JSON.parse(String(init.body));
        return jsonResponse({
          staged_id: "a".repeat(32),
          slot_id: "uav.side",
          group_id: "uav.photos",
          file_name: "side.png",
          content_type: "image/png",
          size: 70,
        });
      }
      return null;
    });
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("UAV 側面");

    selectFile("選擇照片：UAV 側面", pngFile("side.png"));

    expect(await screen.findByText("未儲存・新照片")).toBeInTheDocument();
    expect(screen.getByText("side.png")).toBeInTheDocument();
    expect(screen.getByText("未儲存")).toBeInTheDocument();
    expect(stagedBody).toMatchObject({ slot_id: "uav.side", file_name: "side.png" });
  });

  it("拒收非 JPEG 或 PNG 並保留原照片", async () => {
    mockWorkspace();
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("UAV 正面");

    selectFile(
      "替換照片：UAV 正面",
      new File(["not an image"], "note.txt", { type: "text/plain" }),
    );

    expect((await screen.findAllByText("只接受 JPEG 或 PNG 檔案")).length).toBeGreaterThan(0);
    expect(screen.getByText("uav.front.png")).toBeInTheDocument();
    expect(screen.getByText("已儲存")).toBeInTheDocument();
  });

  it("移除標記為待移除，放棄變更後恢復原照片", async () => {
    let discardCalls = 0;
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/photos/discard" && init?.method === "POST") {
        discardCalls += 1;
        return jsonResponse({ deleted: [] });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("UAV 正面");

    await user.click(screen.getByRole("button", { name: "移除照片：UAV 正面" }));
    expect(await screen.findByText("未儲存・將移除")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "放棄變更" }));
    expect((await screen.findAllByText("已儲存")).length).toEqual(2);
    expect(screen.getByText("uav.front.png")).toBeInTheDocument();
    expect(discardCalls).toEqual(0);
  });

  it("儲存時送出照片異動，成功後更新為已儲存", async () => {
    let savedBody: unknown = null;
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/photos/stage" && init?.method === "POST") {
        return jsonResponse({
          staged_id: "b".repeat(32),
          slot_id: "uav.side",
          group_id: "uav.photos",
          file_name: "side.png",
          content_type: "image/png",
          size: 70,
        });
      }
      if (url === "/api/projects/photos/discard" && init?.method === "POST") {
        return jsonResponse({ deleted: [] });
      }
      if (url === "/api/projects/save" && init?.method === "PUT") {
        savedBody = JSON.parse(String(init.body));
        return jsonResponse({
          ...project,
          photos: {
            "uav.photos": { "uav.front": "uav.front.png", "uav.side": "uav.side.png" },
          },
        });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("UAV 側面");

    selectFile("選擇照片：UAV 側面", pngFile("side.png"));
    expect(await screen.findByText("未儲存・新照片")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("uav.side.png")).toBeInTheDocument();
    expect(savedBody).toMatchObject({
      photo_changes: { "uav.side": { action: "replace", staged_id: "b".repeat(32) } },
    });
  });

  it("放棄已暫存的新照片會刪除本次暫存檔", async () => {
    let discardedBody: unknown = null;
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/photos/stage" && init?.method === "POST") {
        return jsonResponse({
          staged_id: "d".repeat(32),
          slot_id: "uav.side",
          group_id: "uav.photos",
          file_name: "side.png",
          content_type: "image/png",
          size: 70,
        });
      }
      if (url === "/api/projects/photos/discard" && init?.method === "POST") {
        discardedBody = JSON.parse(String(init.body));
        return jsonResponse({ deleted: ["d".repeat(32)] });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("UAV 側面");

    selectFile("選擇照片：UAV 側面", pngFile("side.png"));
    expect(await screen.findByText("未儲存・新照片")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "放棄變更" }));
    expect(discardedBody).toMatchObject({ staged_ids: ["d".repeat(32)] });
    expect(screen.queryByText("未儲存・新照片")).not.toBeInTheDocument();
  });

  it("儲存失敗保留未儲存選擇供重試", async () => {
    mockWorkspace(async (url, init) => {
      if (url === "/api/projects/photos/stage" && init?.method === "POST") {
        return jsonResponse({
          staged_id: "c".repeat(32),
          slot_id: "uav.side",
          group_id: "uav.photos",
          file_name: "side.png",
          content_type: "image/png",
          size: 70,
        });
      }
      if (url === "/api/projects/save") {
        return errorResponse(500, {
          code: "project_write_failed",
          message_key: "errors.projects.saveFailed",
          field_path: null,
          params: {},
          issues: [],
        });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
    await screen.findByText("UAV 側面");

    selectFile("選擇照片：UAV 側面", pngFile("side.png"));
    expect(await screen.findByText("未儲存・新照片")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "儲存專案" }));
    expect(await screen.findByText("儲存失敗")).toBeInTheDocument();
    expect(screen.getByText("未儲存・新照片")).toBeInTheDocument();
    expect(screen.getByText("side.png")).toBeInTheDocument();
    within(screen.getByText("side.png").closest("div") ?? document.body);
  });
});
