import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { ApiRequestError } from "../api/client";
import { UnsavedChangesProvider } from "../unsavedChanges";
import { useUnsavedChanges } from "../useUnsavedChanges";
import { NavigationGuard } from "./NavigationGuard";

function EditPage({
  initialDirty = false,
  discard,
}: {
  initialDirty?: boolean;
  discard?: () => Promise<void>;
}) {
  const [dirty, setDirty] = useState(initialDirty);
  useUnsavedChanges(dirty, discard);
  const [tab, setTab] = useState<"a" | "b">("a");
  return (
    <div>
      <h1>編輯頁</h1>
      <button type="button" onClick={() => setDirty(true)}>
        改為已編輯
      </button>
      <button type="button" onClick={() => setTab("b")}>
        切換頁籤
      </button>
      <p>{tab === "a" ? "頁籤甲" : "頁籤乙"}</p>
      <Link to="/home">回首頁</Link>
    </div>
  );
}

function renderGuard(initialDirty = false, discard?: () => Promise<void>) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <UnsavedChangesProvider>
            <NavigationGuard />
            <Outlet />
          </UnsavedChangesProvider>
        ),
        children: [
          { path: "edit", element: <EditPage initialDirty={initialDirty} discard={discard} /> },
          { path: "home", element: <h1>首頁</h1> },
        ],
      },
    ],
    { initialEntries: ["/edit"] },
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("未儲存離開提醒", () => {
  it("乾淨狀態不阻擋頁內導覽", async () => {
    const user = userEvent.setup();
    renderGuard(false);

    await user.click(screen.getByRole("link", { name: "回首頁" }));

    expect(await screen.findByRole("heading", { name: "首頁" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("dirty 狀態阻擋頁內導覽並顯示同一個提醒", async () => {
    const user = userEvent.setup();
    renderGuard(true);

    await user.click(screen.getByRole("link", { name: "回首頁" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("尚有未儲存的變更")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "編輯頁" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "首頁" })).not.toBeInTheDocument();
  });

  it("改為已編輯後才阻擋導覽", async () => {
    const user = userEvent.setup();
    renderGuard(false);

    await user.click(screen.getByRole("button", { name: "改為已編輯" }));
    await user.click(screen.getByRole("link", { name: "回首頁" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "首頁" })).not.toBeInTheDocument();
  });

  it("繼續編輯取消導覽並留在原頁", async () => {
    const user = userEvent.setup();
    renderGuard(true);

    await user.click(screen.getByRole("link", { name: "回首頁" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "繼續編輯" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "編輯頁" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "首頁" })).not.toBeInTheDocument();
  });

  it("放棄變更後執行 discard 並放行導覽", async () => {
    const user = userEvent.setup();
    const discard = vi.fn(async () => undefined);
    renderGuard(true, discard);

    await user.click(screen.getByRole("link", { name: "回首頁" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "放棄變更並離開" }));

    expect(await screen.findByRole("heading", { name: "首頁" })).toBeInTheDocument();
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it("discard 失敗時留在原頁且錯誤顯示在同一個 Modal 內", async () => {
    const user = userEvent.setup();
    const discard = vi.fn(async () => {
      throw new ApiRequestError({
        code: "photos_write_failed",
        message_key: "errors.photos.writeFailed",
        field_path: null,
        params: {},
      });
    });
    renderGuard(true, discard);

    await user.click(screen.getByRole("link", { name: "回首頁" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "放棄變更並離開" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("照片暫存失敗，請確認磁碟狀態後重試");
    expect(screen.getByRole("heading", { name: "編輯頁" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "首頁" })).not.toBeInTheDocument();
  });

  it("同一頁面內切換頁籤不觸發提醒", async () => {
    const user = userEvent.setup();
    renderGuard(true);

    await user.click(screen.getByRole("button", { name: "改為已編輯" }));
    await user.click(screen.getByRole("button", { name: "切換頁籤" }));

    expect(await screen.findByText("頁籤乙")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("dirty 時重新載入仍觸發 beforeunload", async () => {
    const user = userEvent.setup();
    renderGuard(false);

    const cleanWarning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanWarning);
    expect(cleanWarning.defaultPrevented).toBe(false);

    await user.click(screen.getByRole("button", { name: "改為已編輯" }));

    const warning = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(warning);
    expect(warning.defaultPrevented).toBe(true);
  });
});
