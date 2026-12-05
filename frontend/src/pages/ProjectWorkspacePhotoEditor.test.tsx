import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

vi.setConfig({ testTimeout: 15000 });

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

const projectPath = "C:\\projects\\測試專案";

const baseProject = {
  project_id: "33333333-3333-3333-3333-333333333333",
  name: "測試專案",
  path: projectPath,
  standard_id: "uav-security",
  standard_version: "1.0",
  standard_version_id: "11111111-1111-1111-1111-111111111111",
  chapter_ids: ["6"],
  values: { "client.name": "委託單位" },
  photos: {
    "uav.photos": { "uav.front": "uav.front.png", "uav.side": "uav.side.png" },
  },
  photo_edits: {},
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

function editState(overrides: Record<string, unknown> = {}) {
  return {
    source_width: 800,
    source_height: 600,
    crop: { x: 0, y: 0, width: 800, height: 600 },
    rotation: 0,
    scale: 1,
    translate: { x: 0, y: 0 },
    flip_x: false,
    flip_y: false,
    annotations: [],
    ...overrides,
  };
}

function projectWithEdits(edits: Record<string, Record<string, unknown>>) {
  return { ...baseProject, photo_edits: edits };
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

function mockWorkspace(
  project: unknown,
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response | null>,
) {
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

async function openInfo(): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: "專案資訊" }));
  await screen.findByRole("button", { name: "編輯照片：UAV 正面" });
}

function slotRow(slotId: string): HTMLElement {
  const row = document.querySelector(`div[data-field-path="photos.${slotId}"]`);
  if (!(row instanceof HTMLElement)) {
    throw new Error(`slot ${slotId} not rendered`);
  }
  return row;
}

async function openEditor(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "編輯照片：UAV 正面" }));
  const title = await screen.findByText("圖片編輯：UAV 正面");
  const dialog = title.closest('[role="dialog"]');
  if (!(dialog instanceof HTMLElement)) {
    throw new Error("editor dialog not found");
  }
  return dialog;
}

/** jsdom never loads images, so the source dimensions are provided by hand. */
function loadSourceImage(width = 800, height = 600): void {
  const image = document.querySelector<HTMLImageElement>("img.image-editor__source");
  if (image === null) {
    throw new Error("source image not rendered");
  }
  Object.defineProperty(image, "naturalWidth", { value: width, configurable: true });
  Object.defineProperty(image, "naturalHeight", { value: height, configurable: true });
  fireEvent.load(image);
}

async function rotateRight(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
): Promise<void> {
  await user.click(within(dialog).getByRole("button", { name: "裁切" }));
  const button = await within(dialog).findByRole("button", { name: "右轉 90 度" });
  await user.click(button);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案照片編輯與自動儲存", () => {
  it("點照片預覽開啟編輯器，預覽用縮圖、編輯器用原圖", async () => {
    mockWorkspace(baseProject);
    renderWorkspace();
    await openInfo();

    const preview = screen.getByAltText("照片預覽：UAV 正面") as HTMLImageElement;
    expect(preview.getAttribute("src")).toContain("variant=thumb");

    const dialog = await openEditor(userEvent.setup());
    const source = dialog.querySelector<HTMLImageElement>("img.image-editor__source");
    expect(source?.getAttribute("src")).toContain("variant=original");
    expect(source?.getAttribute("src")).toContain("slot_id=uav.front");
  });

  it("放手後約 600ms 只儲存該槽位的編輯狀態", async () => {
    const editCalls: Array<Record<string, unknown>> = [];
    let fullSaves = 0;
    mockWorkspace(baseProject, async (url, init) => {
      if (url === "/api/projects/photos/edit" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        editCalls.push(body);
        return jsonResponse({ slot_id: body.slot_id, edit: body.edit });
      }
      if (url === "/api/projects/save") fullSaves += 1;
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();
    const dialog = await openEditor(user);
    loadSourceImage();
    await rotateRight(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(editCalls).toHaveLength(0);

    await waitFor(() => expect(editCalls).toHaveLength(1), { timeout: 2000 });
    const body = editCalls[0]!;
    expect(body.slot_id).toBe("uav.front");
    expect((body.edit as { rotation: number }).rotation).toBe(180);
    expect(fullSaves).toBe(0);
  });

  it("照片自動儲存成功後專案與編輯器都顯示已儲存", async () => {
    mockWorkspace(baseProject, async (url, init) => {
      if (url === "/api/projects/photos/edit" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({ slot_id: body.slot_id, edit: body.edit });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();
    const dialog = await openEditor(user);
    loadSourceImage();
    await rotateRight(user, dialog);

    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument(), {
      timeout: 2000,
    });
    // The photo autosave is separate from the project save: a finished photo
    // gesture must not leave the project header marked unsaved.
    const projectState = document.querySelector(".app-header-save");
    expect(projectState?.textContent).toBe("已儲存");
    expect(within(dialog).queryByText("未儲存")).toBeNull();
  });

  it("關閉編輯器後預覽立即套用最新狀態", async () => {
    mockWorkspace(baseProject, async (url, init) => {
      if (url === "/api/projects/photos/edit" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({ slot_id: body.slot_id, edit: body.edit });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();
    const dialog = await openEditor(user);
    loadSourceImage();
    await rotateRight(user, dialog);
    await waitFor(() => expect(within(dialog).getByText("已儲存")).toBeInTheDocument(), {
      timeout: 2000,
    });

    await user.click(within(dialog).getByRole("button", { name: "關閉" }));
    await waitFor(() => expect(screen.queryByText("圖片編輯：UAV 正面")).toBeNull());

    const projected = screen.getByRole("img", { name: "照片預覽：UAV 正面" });
    expect(projected.tagName.toLowerCase()).toBe("svg");
    const image = projected.querySelector("image");
    expect(image?.getAttribute("transform")).toContain("rotate(90");
  });

  it("較舊的自動儲存失敗不會蓋掉或重送較新的編輯", async () => {
    const editCalls: Array<Record<string, unknown>> = [];
    let releaseFirst: (() => void) | null = null;
    mockWorkspace(baseProject, async (url, init) => {
      if (url === "/api/projects/photos/edit" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        editCalls.push(body);
        if (editCalls.length === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          return errorResponse(500, {
            code: "photo_edit_write_failed",
            message_key: "errors.photos.editWriteFailed",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        return jsonResponse({ slot_id: body.slot_id, edit: body.edit });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();
    const dialog = await openEditor(user);
    loadSourceImage();
    await rotateRight(user, dialog);
    await waitFor(() => expect(editCalls).toHaveLength(1), { timeout: 3000 });

    // A newer gesture arrives while the older request is still in flight.
    await user.click(within(dialog).getByRole("button", { name: "右轉 90 度" }));
    await new Promise((resolve) => setTimeout(resolve, 700));
    releaseFirst!();

    await waitFor(() => expect(editCalls).toHaveLength(2), { timeout: 3000 });
    expect((editCalls[1]!.edit as { rotation: number }).rotation).toBe(180);
    await waitFor(() =>
      expect(screen.queryByText("儲存失敗，圖片編輯狀態仍保留在本機")).toBeNull(),
    );
    expect(within(dialog).getByText("已儲存")).toBeInTheDocument();
  });

  it("重新載入專案後以儲存的狀態顯示預覽與編輯器", async () => {
    const project = projectWithEdits({
      "uav.photos": {
        "uav.front": editState({
          crop: { x: 100, y: 0, width: 600, height: 600 },
          rotation: 90,
        }),
      },
    });
    mockWorkspace(project);
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();

    const projected = screen.getByRole("img", { name: "照片預覽：UAV 正面" });
    expect(projected.getAttribute("viewBox")).toBe("100 0 600 600");

    const dialog = await openEditor(user);
    const stage = dialog.querySelector("svg.image-editor-stage");
    expect(stage?.getAttribute("viewBox")).toBe("100 0 600 600");
  });

  it("重設只清除該槽位的編輯狀態", async () => {
    const project = projectWithEdits({
      "uav.photos": {
        "uav.front": editState({ rotation: 90 }),
        "uav.side": editState({ rotation: 45 }),
      },
    });
    const editCalls: Array<Record<string, unknown>> = [];
    let fullSaves = 0;
    mockWorkspace(project, async (url, init) => {
      if (url === "/api/projects/photos/edit" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        editCalls.push(body);
        return jsonResponse({ slot_id: body.slot_id, edit: body.edit });
      }
      if (url === "/api/projects/save") fullSaves += 1;
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();

    await user.click(
      within(slotRow("uav.front")).getByRole("button", { name: "重設照片編輯：UAV 正面" }),
    );
    await waitFor(() => expect(editCalls).toHaveLength(1));
    expect(editCalls[0]).toMatchObject({ slot_id: "uav.front", edit: null });
    expect(fullSaves).toBe(0);

    expect(screen.getByAltText("照片預覽：UAV 正面").tagName.toLowerCase()).toBe("img");
    const side = screen.getByRole("img", { name: "照片預覽：UAV 側面" });
    expect(side.tagName.toLowerCase()).toBe("svg");
  });

  it("自動儲存失敗顯示重試且保留編輯狀態", async () => {
    const editCalls: Array<Record<string, unknown>> = [];
    let attempt = 0;
    mockWorkspace(baseProject, async (url, init) => {
      if (url === "/api/projects/photos/edit" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        editCalls.push(body);
        attempt += 1;
        if (attempt === 1) {
          return errorResponse(500, {
            code: "photo_edit_write_failed",
            message_key: "errors.photos.editWriteFailed",
            field_path: null,
            params: {},
            issues: [],
          });
        }
        return jsonResponse({ slot_id: body.slot_id, edit: body.edit });
      }
      return null;
    });
    const user = userEvent.setup();
    renderWorkspace();
    await openInfo();
    const dialog = await openEditor(user);
    loadSourceImage();
    await rotateRight(user, dialog);

    expect(
      await screen.findByText("儲存失敗，圖片編輯狀態仍保留在本機", undefined, { timeout: 2000 }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "重新儲存" }));

    await waitFor(() =>
      expect(screen.queryByText("儲存失敗，圖片編輯狀態仍保留在本機")).toBeNull(),
    );
    expect(editCalls).toHaveLength(2);
    expect((editCalls[1]!.edit as { rotation: number }).rotation).toBe(90);
  });
});
