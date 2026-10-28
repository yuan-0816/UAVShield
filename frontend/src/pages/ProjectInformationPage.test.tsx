import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ProjectInformationPage } from "./ProjectInformationPage";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/settings/project-information"]}>
        <Routes>
          <Route path="/settings/project-information" element={<ProjectInformationPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案資訊分組與文字欄位", () => {
  it("可新增分組與文字欄位並以整份儲存", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ groups: [] }))
      .mockResolvedValueOnce(
        jsonResponse({
          groups: [
            {
              id: "client",
              display_name: "委託方",
              fields: [
                {
                  id: "client.name",
                  display_name: "委託單位",
                  field_type: "single_line_text",
                },
              ],
            },
          ],
        }),
      );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    const groupIdInputs = await screen.findAllByLabelText("分組 ID");
    await user.type(groupIdInputs[0]!, "client");
    await user.type(screen.getByLabelText("分組顯示名稱"), "委託方");
    await user.click(screen.getByRole("button", { name: "新增文字欄位" }));

    await user.type(screen.getByLabelText("欄位 ID"), "client.name");
    await user.type(screen.getByLabelText("欄位顯示名稱"), "委託單位");
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findByText("已儲存")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/project-information/catalog",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("後端驗證錯誤會顯示並連結到欄位", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ groups: [] }))
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({
          code: "project_information_invalid",
          message_key: "errors.projectInformation.invalid",
          field_path: "groups.0.id",
          params: {},
          issues: [
            {
              field_path: "groups.0.id",
              message_key: "errors.projectInformation.groupIdDuplicate",
              params: {},
            },
          ],
        }),
      } as Response);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "新增分組" }));
    await user.click(screen.getByRole("button", { name: "儲存設定" }));

    expect(await screen.findAllByText("分組 ID 重複")).not.toHaveLength(0);
    expect(screen.getByText("儲存失敗")).toBeInTheDocument();
  });
});
