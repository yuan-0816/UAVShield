import { describe, expect, it } from "vitest";

import {
  FIELD_TOKEN_END,
  FIELD_TOKEN_START,
  figureIdsIn,
  fieldIdsIn,
  insertFigureSegment,
  insertFieldSegment,
  parseFieldText,
  removeFieldSegment,
  replaceTextSegment,
  serializeFieldSegments,
  type FieldSegment,
} from "./inspectionFieldTokens";

const token = (id: string) => `${FIELD_TOKEN_START}f:${id}${FIELD_TOKEN_END}`;

describe("欄位引用 token 解析", () => {
  it("純文字維持單一文字區段並可原樣往返", () => {
    expect(parseFieldText("查驗步驟")).toEqual([{ type: "text", value: "查驗步驟" }]);
    expect(parseFieldText("")).toEqual([{ type: "text", value: "" }]);
    expect(serializeFieldSegments(parseFieldText("查驗\n步驟"))).toBe("查驗\n步驟");
  });

  it("結構化 token 解析為不可拆分的欄位區段並可往返", () => {
    const text = `查驗 ${token("abc123")} 型號`;
    expect(parseFieldText(text)).toEqual([
      { type: "text", value: "查驗 " },
      { type: "field", fieldId: "abc123" },
      { type: "text", value: " 型號" },
    ]);
    expect(serializeFieldSegments(parseFieldText(text))).toBe(text);

    const only = parseFieldText(token("abc123"));
    expect(only).toEqual([
      { type: "text", value: "" },
      { type: "field", fieldId: "abc123" },
      { type: "text", value: "" },
    ]);
    expect(serializeFieldSegments(only)).toBe(token("abc123"));
  });

  it("手動輸入的大括號文字不解析為引用", () => {
    expect(parseFieldText("查驗 {受測設備型號}")).toEqual([
      { type: "text", value: "查驗 {受測設備型號}" },
    ]);
    expect(parseFieldText("{abc123}")).toEqual([{ type: "text", value: "{abc123}" }]);
  });

  it("在游標位置插入與移除欄位區段", () => {
    const segments = parseFieldText("查驗步驟");
    const inserted = insertFieldSegment(segments, 0, 2, "abc123");
    expect(inserted).toEqual([
      { type: "text", value: "查驗" },
      { type: "field", fieldId: "abc123" },
      { type: "text", value: "步驟" },
    ]);
    expect(serializeFieldSegments(inserted)).toBe(`查驗${token("abc123")}步驟`);

    const removed = removeFieldSegment(inserted, 1);
    expect(removed).toEqual([{ type: "text", value: "查驗步驟" }]);

    const edited = replaceTextSegment(inserted, 2, "完成");
    expect(serializeFieldSegments(edited)).toBe(`查驗${token("abc123")}完成`);
  });

  it("相鄰欄位區段之間保留可繼續輸入的文字位置", () => {
    const segments: FieldSegment[] = [
      { type: "text", value: "" },
      { type: "field", fieldId: "a" },
      { type: "text", value: "" },
      { type: "field", fieldId: "b" },
      { type: "text", value: "" },
    ];
    expect(serializeFieldSegments(segments)).toBe(`${token("a")}${token("b")}`);
    const edited = replaceTextSegment(segments, 2, "與");
    expect(serializeFieldSegments(edited)).toBe(`${token("a")}與${token("b")}`);
  });
});

describe("圖號引用 token 解析", () => {
  const figureToken = (id: string) => `${FIELD_TOKEN_START}g:${id}${FIELD_TOKEN_END}`;

  it("圖號 token 解析為不可拆分的圖組區段並可往返", () => {
    const text = `查驗 ${figureToken("group-1")} 外觀`;
    expect(parseFieldText(text)).toEqual([
      { type: "text", value: "查驗 " },
      { type: "figure", groupId: "group-1" },
      { type: "text", value: " 外觀" },
    ]);
    expect(serializeFieldSegments(parseFieldText(text))).toBe(text);
  });

  it("欄位與圖號 token 可在同一段文字混合解析", () => {
    const text = `${token("field-1")}${figureToken("group-1")}`;
    expect(parseFieldText(text)).toEqual([
      { type: "text", value: "" },
      { type: "field", fieldId: "field-1" },
      { type: "text", value: "" },
      { type: "figure", groupId: "group-1" },
      { type: "text", value: "" },
    ]);
    expect(fieldIdsIn(text)).toEqual(["field-1"]);
    expect(figureIdsIn(text)).toEqual(["group-1"]);
    expect(fieldIdsIn(figureToken("group-1"))).toEqual([]);
    expect(figureIdsIn(token("field-1"))).toEqual([]);
  });

  it("可在游標位置插入圖號並以單一區段移除", () => {
    const segments = parseFieldText("查驗步驟");
    const inserted = insertFigureSegment(segments, 0, 2, "group-1");
    expect(inserted).toEqual([
      { type: "text", value: "查驗" },
      { type: "figure", groupId: "group-1" },
      { type: "text", value: "步驟" },
    ]);
    expect(serializeFieldSegments(inserted)).toBe(`查驗${figureToken("group-1")}步驟`);

    const removed = removeFieldSegment(inserted, 1);
    expect(removed).toEqual([{ type: "text", value: "查驗步驟" }]);
  });

  it("手動輸入的 g: 文字不解析為圖號引用", () => {
    expect(parseFieldText("參照 g:group-1")).toEqual([
      { type: "text", value: "參照 g:group-1" },
    ]);
  });
});
