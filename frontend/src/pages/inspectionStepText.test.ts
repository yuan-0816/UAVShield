import { describe, expect, it } from "vitest";

import { FIELD_TOKEN_END, FIELD_TOKEN_START } from "./inspectionFieldTokens";
import { docToStepText, stepTextToDoc } from "./inspectionStepText";

const field = (id: string) => `${FIELD_TOKEN_START}f:${id}${FIELD_TOKEN_END}`;
const figure = (id: string) => `${FIELD_TOKEN_START}g:${id}${FIELD_TOKEN_END}`;

describe("步驟文字與編輯器文件互轉", () => {
  it("純文字依換行切成段落並能原樣往返", () => {
    expect(stepTextToDoc("查驗步驟")).toEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "查驗步驟" }] }],
    });
    expect(docToStepText(stepTextToDoc("查驗\n第二行\n\n第四行"))).toBe("查驗\n第二行\n\n第四行");
    expect(stepTextToDoc("")).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
    expect(docToStepText(stepTextToDoc(""))).toBe("");
    expect(docToStepText(stepTextToDoc("\n"))).toBe("\n");
  });

  it("欄位引用轉為行內原子並原樣存回 token", () => {
    const text = `查驗 ${field("field-1")} 後記錄`;
    expect(stepTextToDoc(text)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "查驗 " },
            { type: "fieldRef", attrs: { fieldId: "field-1" } },
            { type: "text", text: " 後記錄" },
          ],
        },
      ],
    });
    expect(docToStepText(stepTextToDoc(text))).toBe(text);
  });

  it("圖號引用轉為行內原子並原樣存回 token", () => {
    const text = `如 ${figure("group-1")}`;
    expect(stepTextToDoc(text)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "如 " },
            { type: "figureRef", attrs: { groupId: "group-1" } },
          ],
        },
      ],
    });
    expect(docToStepText(stepTextToDoc(text))).toBe(text);
  });

  it("未知或已失效的 ID 仍保留在存回的字串中", () => {
    const text = `${field("deleted-field")}${figure("deleted-group")}`;
    expect(docToStepText(stepTextToDoc(text))).toBe(text);
  });

  it("相鄰原子與多段落可無損往返", () => {
    const text = `${field("a")}${field("a")}\n${figure("g1")}文字${figure("g2")}\n`;
    expect(docToStepText(stepTextToDoc(text))).toBe(text);
  });

  it("多段落中的欄位與圖號仍各自保留", () => {
    const text = `第一行 ${field("f1")}\n第二行 ${figure("g1")}\n第三行`;
    const doc = stepTextToDoc(text);
    expect(doc.content).toHaveLength(3);
    expect(docToStepText(doc)).toBe(text);
  });
});
