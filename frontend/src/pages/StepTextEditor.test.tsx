import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../i18n";
import { FIELD_TOKEN_END, FIELD_TOKEN_START, type FieldValueScope } from "./inspectionFieldTokens";
import type { FigureContext } from "./inspectionFigureNumbers";
import { StepTextEditor, type StepTextFieldContext } from "./StepTextEditor";

vi.setConfig({ testTimeout: 20000 });

const field = (id: string) => `${FIELD_TOKEN_START}f:${id}${FIELD_TOKEN_END}`;
const figure = (id: string) => `${FIELD_TOKEN_START}g:${id}${FIELD_TOKEN_END}`;

const definitions = {
  "field-1": "受測設備型號",
  "field-2": "序號",
};

function fieldContext(
  values: Record<string, string>,
  allowCreateScenario = false,
): StepTextFieldContext {
  const scopes: Record<string, FieldValueScope> = {
    "field-1": { kind: "common" },
    "field-2": { kind: "common" },
  };
  return {
    definitions,
    values,
    scopes,
    options: Object.entries(definitions).map(([field_id, name]) => ({ field_id, name })),
    allowCreateScenario,
    scenarioId: allowCreateScenario ? "scenario-1" : null,
  };
}

function figureContext(numbers: Record<string, string> = {}): FigureContext {
  return {
    numbers,
    options: Object.entries(numbers).map(([group_id, number]) => ({
      group_id,
      node_id: "node-1",
      label: `如圖${number}`,
    })),
    unresolved: new Set<string>(),
  } as unknown as FigureContext;
}

const defaultFigureNumbers = {
  "group-1": "6.2.1-1",
  "group-2": "6.2.1-2",
  "group-3": "6.2.1-3",
};

function Harness({
  initialText,
  initialValues = {},
  onSave = () => undefined,
  label = "操作內容",
  figures = defaultFigureNumbers,
  allowCreateScenario = false,
}: {
  initialText: string;
  initialValues?: Record<string, string>;
  onSave?: (text: string) => void;
  label?: string;
  figures?: Record<string, string>;
  allowCreateScenario?: boolean;
}) {
  const [text, setText] = useState(initialText);
  const textRef = useRef(text);
  const [values, setValues] = useState<Record<string, string>>(initialValues);
  const [commits, setCommits] = useState(0);
  return (
    <div>
      <StepTextEditor
        text={text}
        label={label}
        placeholder="尚未填寫操作內容"
        blocked={false}
        textBlocked={false}
        fieldContext={fieldContext(values, allowCreateScenario)}
        figureContext={figureContext(figures)}
        onEdit={(next) => {
          textRef.current = next;
          setText(next);
        }}
        onCommit={() => {
          setCommits((count) => count + 1);
          onSave(textRef.current);
        }}
        onFieldValueInput={(_scope, fieldId, value) =>
          setValues((current) => ({ ...current, [fieldId]: value }))
        }
        onFieldValueCommit={() => setCommits((count) => count + 1)}
        onCreateField={async () => "field-new"}
      />
      <output data-testid="stored">{text}</output>
      <output data-testid="commits">{String(commits)}</output>
      <output data-testid="values">{JSON.stringify(values)}</output>
    </div>
  );
}

async function editorOf(label = "操作內容"): Promise<HTMLElement> {
  return screen.findByRole("textbox", { name: label });
}

function paste(element: HTMLElement, data: { plain?: string; html?: string }): void {
  fireEvent.paste(element, {
    clipboardData: {
      getData: (type: string) => {
        if (type === "text/plain") {
          return data.plain ?? "";
        }
        if (type === "text/html") {
          return data.html ?? "";
        }
        return "";
      },
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("單一富文字步驟編輯器", () => {
  it("欄位引用在句中直接顯示目前的值", async () => {
    render(
      <Harness
        initialText={`查驗 ${field("field-1")} 後記錄`}
        initialValues={{ "field-1": "DJI Matrice 300" }}
      />,
    );
    const editor = await editorOf();
    await waitFor(() => expect(editor).toHaveTextContent("查驗 DJI Matrice 300 後記錄"));
  });

  it("尚未填值的欄位顯示欄位名稱並加上底色與虛線標示", async () => {
    render(
      <Harness initialText={`查驗 ${field("field-2")} 後記錄`} initialValues={{ "field-2": "" }} />,
    );
    const atom = await screen.findByRole("button", { name: /欄位引用：序號/ });
    expect(atom).toHaveTextContent("序號");
    expect(atom.className).toContain("inspection-step-text__field--empty");
  });

  it("點擊欄位開啟只有一個輸入框的 popover，修改後同一欄位的多處引用一起更新", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initialText={`${field("field-1")} 與 ${field("field-1")}`}
        initialValues={{ "field-1": "舊值" }}
      />,
    );
    const atoms = await screen.findAllByRole("button", { name: /欄位引用：受測設備型號/ });
    expect(atoms).toHaveLength(2);

    await user.click(atoms[0] as HTMLElement);
    const popover = await screen.findByText("受測設備型號", {
      selector: ".inspection-step-text__popover-name",
    });
    expect(popover).toBeInTheDocument();
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    const input = screen.getByLabelText("欄位值：受測設備型號");
    await user.clear(input);
    await user.type(input, "新值");

    expect(screen.getByTestId("values")).toHaveTextContent('"field-1":"新值"');
    const updated = await screen.findAllByRole("button", { name: /欄位引用：受測設備型號/ });
    for (const atom of updated) {
      expect(atom).toHaveTextContent("新值");
    }
    expect(screen.getByTestId("stored")).toHaveTextContent(
      `${field("field-1")} 與 ${field("field-1")}`,
    );
  });

  it("修改欄位值後失焦才保存，句子先立即更新", async () => {
    const user = userEvent.setup();
    render(
      <Harness initialText={`查驗 ${field("field-1")}`} initialValues={{ "field-1": "舊值" }} />,
    );
    await user.click(
      (await screen.findAllByRole("button", { name: /欄位引用：受測設備型號/ }))[0] as HTMLElement,
    );
    const input = screen.getByLabelText("欄位值：受測設備型號");
    await user.clear(input);
    await user.type(input, "新值");
    expect(screen.getByTestId("commits")).toHaveTextContent("0");
    await user.tab();
    await waitFor(() => expect(screen.getByTestId("commits")).not.toHaveTextContent("0"));
  });

  it("可在 popover 移除欄位引用，原子整塊消失", async () => {
    const user = userEvent.setup();
    render(<Harness initialText={`查驗 ${field("field-2")} 後`} />);
    await user.click(await screen.findByRole("button", { name: /欄位引用：序號/ }));
    await user.click(screen.getByRole("button", { name: "移除引用：序號" }));
    await waitFor(() =>
      expect(screen.getByTestId("stored").textContent?.replace(/\s+/g, " ")).toBe("查驗 後"),
    );
    expect(screen.queryByRole("button", { name: /欄位引用：序號/ })).toBeNull();
  });

  it("既有圖號引用顯示如圖加上目前圖號", async () => {
    render(<Harness initialText={`外觀 ${figure("group-1")}`} />);
    const editor = await editorOf();
    await waitFor(() => expect(editor).toHaveTextContent("外觀 如圖6.2.1-1"));
  });

  it("緊鄰的兩個圖號合併成一組，如圖只出現一次、由系統補上、", async () => {
    render(<Harness initialText={`外觀 ${figure("group-1")}${figure("group-2")}`} />);
    const editor = await editorOf();
    await waitFor(() => expect(editor).toHaveTextContent("外觀 如圖6.2.1-1、6.2.1-2"));
    expect(screen.getAllByText("如圖")).toHaveLength(1);
    expect(screen.getAllByText("、")).toHaveLength(1);
    // The prefix and the trailing separator live in the same nowrap unit, so a
    // line can never end with a bare "如圖" or start with "、".
    const firstAtom = screen.getAllByRole("button", { name: /圖號引用/ })[0] as HTMLElement;
    const host = firstAtom.closest(".inspection-step-text__figure-atom");
    expect(host).not.toBeNull();
    expect(host?.textContent).toBe("如圖6.2.1-1、");
  });

  it("三個以上緊鄰的圖號仍合併成一組", async () => {
    render(
      <Harness initialText={`${figure("group-1")}${figure("group-2")}${figure("group-3")}`} />,
    );
    const editor = await editorOf();
    await waitFor(() => expect(editor).toHaveTextContent("如圖6.2.1-1、6.2.1-2、6.2.1-3"));
    expect(screen.getAllByText("如圖")).toHaveLength(1);
    expect(screen.getAllByText("、")).toHaveLength(2);
  });

  it("圖號之間有文字或空白時分成不同組，各自帶如圖", async () => {
    render(<Harness initialText={`${figure("group-1")} 與 ${figure("group-2")}`} />);
    const editor = await editorOf();
    await waitFor(() => expect(editor).toHaveTextContent("如圖6.2.1-1 與 如圖6.2.1-2"));
    expect(screen.getAllByText("如圖")).toHaveLength(2);
    expect(screen.queryByText("、")).toBeNull();
  });

  it("換行也會切開圖號組", async () => {
    render(<Harness initialText={`${figure("group-1")}\n${figure("group-2")}`} />);
    const editor = await editorOf();
    await waitFor(() => expect(screen.getAllByText("如圖")).toHaveLength(2));
    expect(editor.textContent?.replace(/\s+/g, "")).toBe("如圖6.2.1-1如圖6.2.1-2");
  });

  it("刪除同組第一個圖號後，下一個自動成為開頭並顯示如圖", async () => {
    const user = userEvent.setup();
    render(<Harness initialText={`${figure("group-1")}${figure("group-2")}`} />);
    await waitFor(() => expect(screen.getAllByText("如圖")).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: /圖號引用：如圖6\.2\.1-1/ }));
    await user.click(screen.getByRole("button", { name: "移除圖號引用" }));
    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(figure("group-2")));
    expect(screen.getAllByText("如圖")).toHaveLength(1);
    expect(
      await screen.findByRole("button", { name: /圖號引用：如圖6\.2\.1-2/ }),
    ).toHaveTextContent("6.2.1-2");
    expect(screen.queryByText("、")).toBeNull();
  });

  it("點擊圖號可換成同一作業的其他圖組", async () => {
    const user = userEvent.setup();
    render(<Harness initialText={`${figure("group-1")} 與 ${figure("group-2")}`} />);
    await user.click(await screen.findByRole("button", { name: /圖號引用：如圖6\.2\.1-1/ }));
    await user.click(await screen.findByRole("button", { name: "如圖6.2.1-2" }));
    await waitFor(() =>
      expect(screen.getByTestId("stored").textContent).toBe(
        `${figure("group-2")} 與 ${figure("group-2")}`,
      ),
    );
    expect(screen.getAllByRole("button", { name: /圖號引用：如圖6\.2\.1-2/ })).toHaveLength(2);
  });

  it("未編號的圖組顯示紅色提示，句子其餘內容不變", async () => {
    render(<Harness initialText={`查驗 ${figure("group-9")} 後記錄`} figures={{}} />);
    const label = await screen.findByText("尚未編號");
    expect(label.closest(".inspection-figure-token")).toHaveClass(
      "inspection-figure-token--unresolved",
    );
    expect(await editorOf()).toHaveTextContent("查驗 尚未編號 後記錄");
  });

  it("如圖與、只出現在畫面，存回字串仍只有圖號引用", async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    const text = `${figure("group-1")}${figure("group-2")}`;
    render(<Harness initialText={text} onSave={onSave} />);
    const editor = await editorOf();
    editor.focus();
    await user.tab();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls.at(-1)?.[0]).toBe(text);
  });

  it("載入既有步驟文字後，未修改就失焦存回相同字串", async () => {
    const onSave = vi.fn();
    const text = `第一行 ${field("field-1")}\n${figure("group-1")} 第二行`;
    const user = userEvent.setup();
    render(<Harness initialText={text} initialValues={{ "field-1": "值" }} onSave={onSave} />);
    const editor = await editorOf();
    editor.focus();
    await user.tab();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls.at(-1)?.[0]).toBe(text);
  });

  it("在編輯器內輸入文字後，失焦保存", async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(<Harness initialText="" onSave={onSave} />);
    const editor = await editorOf();
    editor.focus();
    await user.type(editor, "查驗步驟");
    await user.tab();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls.at(-1)?.[0]).toBe("查驗步驟");
  });

  it("貼上的多行純文字以換行分隔保存", async () => {
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    paste(editor, { plain: "第一行\n第二行" });
    await waitFor(() => expect(screen.getByTestId("stored")).toHaveTextContent("第一行"));
    expect(screen.getByTestId("stored").textContent).toBe("第一行\n第二行");
  });

  it("貼上的外部 HTML 降為純文字", async () => {
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    paste(editor, { plain: "粗體文字", html: "<p><strong>粗體文字</strong></p>" });
    await waitFor(() => expect(screen.getByTestId("stored")).toHaveTextContent("粗體文字"));
    expect(editor.querySelector("strong")).toBeNull();
    expect(editor.innerHTML).not.toContain("strong");
  });

  it("貼上只有 HTML 而沒有純文字時仍降為純文字並解析既有 token", async () => {
    render(<Harness initialText="" initialValues={{ "field-1": "值" }} />);
    const editor = await editorOf();
    editor.focus();
    const pasted = field("field-1");
    paste(editor, { html: `<p data-pm-slice="1 1 []">${pasted}</p>` });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /欄位引用：受測設備型號/ })).toBeInTheDocument(),
    );
    expect(screen.getByTestId("stored").textContent).toBe(pasted);
  });

  it("貼上的純文字若含既有 token 仍解析為欄位與圖號引用", async () => {
    render(<Harness initialText="" initialValues={{ "field-1": "值" }} />);
    const editor = await editorOf();
    editor.focus();
    const pasted = `${field("field-1")}${figure("group-1")}`;
    paste(editor, { plain: pasted });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /欄位引用：受測設備型號/ })).toBeInTheDocument(),
    );
    expect(screen.getByText("6.2.1-1")).toBeInTheDocument();
    expect(screen.getByTestId("stored").textContent).toBe(pasted);
  });

  it("編輯器內的復原與重做只作用於句子內容", async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(<Harness initialText="" onSave={onSave} />);
    const editor = await editorOf();
    editor.focus();
    await user.type(editor, "查驗步驟");
    expect(editor).toHaveTextContent("查驗步驟");
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(editor).not.toHaveTextContent("查驗步驟"));
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    await waitFor(() => expect(editor).toHaveTextContent("查驗步驟"));
  });

  it("外部文字變更時載入新內容", async () => {
    const user = userEvent.setup();
    function External() {
      const [text, setText] = useState("");
      return (
        <>
          <button type="button" onClick={() => setText(`外部 ${field("field-1")}`)}>
            還原
          </button>
          <StepTextEditor
            text={text}
            label="操作內容"
            placeholder="尚未填寫操作內容"
            blocked={false}
            textBlocked={false}
            fieldContext={fieldContext({ "field-1": "值" })}
            figureContext={figureContext()}
            onEdit={setText}
            onCommit={() => undefined}
            onFieldValueInput={() => undefined}
            onFieldValueCommit={() => undefined}
            onCreateField={async () => "field-new"}
          />
        </>
      );
    }
    render(<External />);
    const editor = await editorOf();
    await user.click(screen.getByRole("button", { name: "還原" }));
    await waitFor(() => expect(editor).toHaveTextContent("外部 值"));
  });
});

describe("插入入口與 / 選單", () => {
  it("編輯框下方有插入欄位與插入圖號兩個入口", async () => {
    render(<Harness initialText="查驗 " />);
    await editorOf();
    expect(screen.getByRole("button", { name: "插入欄位" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "插入圖號" })).toBeInTheDocument();
  });

  it("插入欄位按鈕在目前游標位置插入引用", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.type(editor, "查驗 ");

    await user.click(screen.getByRole("button", { name: "插入欄位" }));
    await user.click(await screen.findByRole("menuitem", { name: "序號" }));

    await waitFor(() =>
      expect(screen.getByTestId("stored").textContent).toBe(`查驗 ${field("field-2")}`),
    );
  });

  it("插入圖號按鈕會移除游標前手動輸入的如圖，不產生重複前綴", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.type(editor, "如圖");

    await user.click(screen.getByRole("button", { name: "插入圖號" }));
    await user.click(await screen.findByRole("menuitem", { name: "如圖6.2.1-1" }));

    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(figure("group-1")));
    await waitFor(() => expect(editor).toHaveTextContent("如圖6.2.1-1"));
    expect(editor.textContent).not.toContain("如圖如圖");
  });

  it("在行首輸入 / 開啟有無障礙名稱的選單，內容與按鈕列一致", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");

    const menu = await screen.findByRole("menu", { name: "插入欄位或圖號" });
    expect(within(menu).getByRole("menuitem", { name: "受測設備型號" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "序號" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "如圖6.2.1-1" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "新增測項共用欄位" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "新增情境專用欄位" })).toBeNull();
  });

  it("在空白後輸入 / 也會開啟選單", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.type(editor, "查驗 /");

    expect(await screen.findByRole("menu", { name: "插入欄位或圖號" })).toBeInTheDocument();
  });

  it("一般文字 1/2 與 http:// 不會開啟選單", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.type(editor, "1/2");
    expect(screen.queryByRole("menu", { name: "插入欄位或圖號" })).toBeNull();

    await user.clear(editor);
    await user.type(editor, "http://");
    expect(screen.queryByRole("menu", { name: "插入欄位或圖號" })).toBeNull();
    expect(editor).toHaveTextContent("http://");
  });

  it("選取選單項目後 / 被移除，並在該位置插入欄位引用", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");

    await user.click(
      within(await screen.findByRole("menu", { name: "插入欄位或圖號" })).getByRole("menuitem", {
        name: "序號",
      }),
    );

    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(field("field-2")));
    expect(editor.textContent).not.toContain("/");
  });

  it("從 / 選單插入圖號時同樣移除手動輸入的如圖", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("如圖 /");

    await user.click(
      within(await screen.findByRole("menu", { name: "插入欄位或圖號" })).getByRole("menuitem", {
        name: "如圖6.2.1-1",
      }),
    );

    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(figure("group-1")));
    await waitFor(() => expect(editor).toHaveTextContent("如圖6.2.1-1"));
    expect(editor.textContent).not.toContain("如圖如圖");
  });

  it("選單支援上下鍵移動與 Enter 選取", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");
    await screen.findByRole("menu", { name: "插入欄位或圖號" });

    await user.keyboard("{ArrowDown}{ArrowUp}{Enter}");

    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(field("field-1")));
    expect(screen.queryByRole("menu", { name: "插入欄位或圖號" })).toBeNull();
  });

  it("Esc 關閉選單且不改動句子", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");
    await screen.findByRole("menu", { name: "插入欄位或圖號" });

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: "插入欄位或圖號" })).toBeNull();
    expect(editor).toHaveTextContent("/");

    await user.tab();
    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe("/"));
  });

  it("選單開啟後移動游標再按 Enter，仍移除原本的 /", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");
    await screen.findByRole("menu", { name: "插入欄位或圖號" });

    await user.keyboard("{ArrowLeft}{Enter}");

    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(field("field-1")));
    expect(editor.textContent).not.toContain("/");
  });

  it("情境節點的選單才列出新增情境專用欄位", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" allowCreateScenario />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");

    expect(
      within(await screen.findByRole("menu", { name: "插入欄位或圖號" })).getByRole("menuitem", {
        name: "新增情境專用欄位",
      }),
    ).toBeInTheDocument();
  });

  it("從 / 選單新增欄位後立即在游標位置插入引用", async () => {
    const user = userEvent.setup();
    render(<Harness initialText="" />);
    const editor = await editorOf();
    editor.focus();
    await user.keyboard("/");

    await user.click(
      within(await screen.findByRole("menu", { name: "插入欄位或圖號" })).getByRole("menuitem", {
        name: "新增測項共用欄位",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("欄位名稱"), "測試環境");
    await user.click(within(dialog).getByRole("button", { name: "建立" }));

    await waitFor(() => expect(screen.getByTestId("stored").textContent).toBe(field("field-new")));
    expect(screen.queryByRole("menu", { name: "插入欄位或圖號" })).toBeNull();
  });
});
