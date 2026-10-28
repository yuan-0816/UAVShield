import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import {
  ProjectWorkspaceDeclaration,
  type DeclarationPending,
} from "./ProjectWorkspaceDeclaration";

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function errorResponse(status: number, body: unknown): Response {
  return { ok: false, status, json: async () => body } as Response;
}

function mockFetch(routes: Record<string, Array<unknown | Response>>) {
  const queues = new Map(Object.entries(routes).map(([url, bodies]) => [url, [...bodies]]));
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const queue = queues.get(url);
    if (queue === undefined || queue.length === 0) {
      throw new Error(`unexpected fetch: ${url}`);
    }
    const next = queue.shift();
    if (typeof next === "object" && next !== null && "ok" in next) {
      return next as Response;
    }
    return jsonResponse(next);
  });
}

function previewBody() {
  return {
    source_path: "C:/docs/customer.docx",
    changes: [
      {
        field_id: "client.name",
        display_name: "委託單位",
        tag: "TAG-CLIENT",
        tag_origin: "current",
        field_type: "single_line_text",
        control_count: 1,
        current_value: "甲公司",
        document_value: "乙公司",
        document_values: ["乙公司"],
        has_conflict: false,
        conflict_values: [],
        is_deactivated: false,
      },
    ],
    issues: [{ kind: "unknown_tag", tag: "UNKNOWN-X", detail: {} }],
  };
}

function conflictBody() {
  return {
    source_path: "C:/docs/customer.docx",
    changes: [
      {
        field_id: "client.name",
        display_name: "委託單位",
        tag: "TAG-CLIENT",
        tag_origin: "current",
        field_type: "single_line_text",
        control_count: 2,
        current_value: null,
        document_value: null,
        document_values: ["甲", "乙"],
        has_conflict: true,
        conflict_values: ["甲", "乙"],
        is_deactivated: false,
      },
    ],
    issues: [],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("專案工作區自我宣告表匯入", () => {
  it("只顯示目前宣告表檔名與確認時間", () => {
    render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={{
          current_path: "documents/declarations/current.docx",
          confirmed_at: "2026-01-01",
        }}
        values={{}}
        onApplyValues={() => undefined}
        pending={null}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );

    expect(screen.getByText("current.docx")).toBeInTheDocument();
    expect(screen.getByText("2026-01-01")).toBeInTheDocument();
  });

  it("預覽逐欄顯示目前值與文件值並可全選全不選", async () => {
    const user = userEvent.setup();
    mockFetch({ "/api/projects/declaration/preview": [previewBody()] });
    render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={null}
        values={{ "client.name": "甲公司" }}
        onApplyValues={() => undefined}
        pending={null}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );

    const input = screen.getByPlaceholderText("請輸入客戶 DOCX 完整路徑");
    await user.clear(input);
    await user.type(input, "C:/docs/customer.docx");
    await user.click(screen.getByRole("button", { name: "預覽匯入" }));

    expect(await screen.findByText("乙公司")).toBeInTheDocument();
    expect(screen.getByText("甲公司")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /全不選/ }));
    const checkbox = screen.getByRole("checkbox", { name: "委託單位" });
    expect(checkbox).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: /全\s*選/ }));
    expect(screen.getByRole("checkbox", { name: "委託單位" })).toBeChecked();
  });

  it("確認匯入只更新未儲存值並暫存原始檔案", async () => {
    const user = userEvent.setup();
    const applied: Record<string, string>[] = [];
    let pending: DeclarationPending | null = null;
    mockFetch({
      "/api/projects/declaration/preview": [previewBody()],
      "/api/projects/declaration/stage": [
        {
          staged_id: "a".repeat(32),
          file_name: "customer.docx",
          size: 10,
          source_path: "C:/docs/customer.docx",
        },
      ],
    });
    const { rerender } = render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={null}
        values={{ "client.name": "甲公司" }}
        onApplyValues={(updates) => applied.push(updates)}
        pending={pending}
        onPendingChange={(next) => {
          pending = next;
        }}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );

    const input = screen.getByPlaceholderText("請輸入客戶 DOCX 完整路徑");
    await user.clear(input);
    await user.type(input, "C:/docs/customer.docx");
    await user.click(screen.getByRole("button", { name: "預覽匯入" }));
    expect(await screen.findByText("乙公司")).toBeInTheDocument();
    const confirmButton = await screen.findByRole("button", { name: "確認匯入" });
    await user.click(confirmButton);

    await waitFor(() => expect(applied).toEqual([{ "client.name": "乙公司" }]));
    await waitFor(() => expect(pending).not.toBeNull());

    rerender(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={null}
        values={{ "client.name": "乙公司" }}
        onApplyValues={() => undefined}
        pending={pending}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );
    expect(await screen.findByText("customer.docx")).toBeInTheDocument();
    expect(screen.getByText("已確認未儲存匯入")).toBeInTheDocument();
  });

  it("重複值衝突只在套用時要求選擇", async () => {
    const user = userEvent.setup();
    const applied: Record<string, string>[] = [];
    let pending: DeclarationPending | null = null;
    mockFetch({
      "/api/projects/declaration/preview": [conflictBody()],
      "/api/projects/declaration/stage": [
        {
          staged_id: "b".repeat(32),
          file_name: "customer.docx",
          size: 10,
          source_path: "C:/docs/customer.docx",
        },
      ],
    });
    const { rerender } = render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={null}
        values={{}}
        onApplyValues={(updates) => applied.push(updates)}
        pending={pending}
        onPendingChange={(next) => {
          pending = next;
        }}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );

    const input = screen.getByPlaceholderText("請輸入客戶 DOCX 完整路徑");
    await user.clear(input);
    await user.type(input, "C:/docs/customer.docx");
    await user.click(screen.getByRole("button", { name: "預覽匯入" }));
    expect(await screen.findByText("需選擇")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "確認匯入" }));
    expect(await screen.findByText("重複值衝突，請先選擇要套用的值")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "乙" }));
    await user.click(screen.getByRole("button", { name: "確認匯入" }));
    await waitFor(() => expect(applied).toEqual([{ "client.name": "乙" }]));
    await waitFor(() => expect(pending).not.toBeNull());
    rerender(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={null}
        values={{}}
        onApplyValues={() => undefined}
        pending={pending}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );
    expect(await screen.findByText("customer.docx")).toBeInTheDocument();
    expect(screen.getByText("已確認未儲存匯入")).toBeInTheDocument();
  });

  it("巢狀錯誤阻擋整份匯入且不產生待提交", async () => {
    const user = userEvent.setup();
    mockFetch({
      "/api/projects/declaration/preview": [
        errorResponse(422, {
          code: "declaration_nested",
          message_key: "errors.declaration.nested",
          field_path: null,
          params: {},
          issues: [],
        }),
      ],
    });
    render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={null}
        values={{}}
        onApplyValues={() => undefined}
        pending={null}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );

    const nestedInput = screen.getByPlaceholderText("請輸入客戶 DOCX 完整路徑");
    await user.clear(nestedInput);
    await user.type(nestedInput, "C:/docs/nested.docx");
    await user.click(screen.getByRole("button", { name: "預覽匯入" }));
    expect(await screen.findByText(/巢狀控制項/)).toBeInTheDocument();
    expect(screen.queryByText(/待提交檔案/)).not.toBeInTheDocument();
  });

  it("取消只清除待提交檔", async () => {
    const user = userEvent.setup();
    mockFetch({
      "/api/projects/declaration/discard": [{ deleted: ["c".repeat(32)] }],
    });
    const pendingValue: DeclarationPending = {
      stagedId: "c".repeat(32),
      fileName: "old.docx",
      sourcePath: "C:/docs/old.docx",
    };
    render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={{ current_path: "documents/declarations/current.docx", confirmed_at: null }}
        values={{ "client.name": "乙公司" }}
        onApplyValues={() => undefined}
        pending={pendingValue}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={() => undefined}
      />,
    );

    expect(screen.getByText("old.docx")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消待提交" }));
    expect(await screen.findByText("選擇客戶 DOCX")).toBeInTheDocument();
  });

  it("移除只解除關聯不清除已匯入值", async () => {
    const user = userEvent.setup();
    const onRemoval = vi.fn();
    render(
      <ProjectWorkspaceDeclaration
        projectPath="C:/proj/demo"
        current={{ current_path: "documents/declarations/current.docx", confirmed_at: null }}
        values={{ "client.name": "乙公司" }}
        onApplyValues={() => undefined}
        pending={null}
        onPendingChange={() => undefined}
        removalPending={false}
        onRemovalChange={onRemoval}
      />,
    );

    await user.click(screen.getByRole("button", { name: /移除目前宣告表/ }));
    expect(onRemoval).toHaveBeenCalledWith(true);
  });
});
