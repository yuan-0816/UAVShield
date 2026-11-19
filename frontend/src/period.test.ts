import { describe, expect, it } from "vitest";

import { customPeriodIssue, defaultPeriodIssue } from "./period";

/** Mirror of backend projects/validation.py::validate_period. */
describe("期間問題判定與後端驗證一致", () => {
  it("兩端皆空表示沒有期間", () => {
    expect(defaultPeriodIssue(null, null)).toBeNull();
    expect(defaultPeriodIssue("", "  ")).toBeNull();
    expect(customPeriodIssue(null, null)).toBe("incomplete");
  });

  it("只填一端為不完整", () => {
    expect(defaultPeriodIssue("2026-01-01T09:00:00+08:00", null)).toBe("incomplete");
    expect(defaultPeriodIssue("", "2026-01-01T10:00:00+08:00")).toBe("incomplete");
    expect(customPeriodIssue("2026-01-01T09:00:00+08:00", "")).toBe("incomplete");
  });

  it("缺少時鐘時間的日期不是有效期間", () => {
    expect(defaultPeriodIssue("2026-01-01", "2026-01-02")).toBe("invalid");
    expect(customPeriodIssue("2026-01-01", "2026-01-02T10:00:00+08:00")).toBe("invalid");
  });

  it("無法解析的日期時間為無效", () => {
    expect(customPeriodIssue("not-a-time:xx", "2026-01-01T10:00:00+08:00")).toBe("invalid");
    expect(customPeriodIssue("2026-01-01T09:00:00+08:00", "xx:yy")).toBe("invalid");
  });

  it("結束不得早於開始", () => {
    expect(
      customPeriodIssue("2026-01-01T10:00:00+08:00", "2026-01-01T09:00:00+08:00"),
    ).toBe("endBeforeStart");
    expect(
      customPeriodIssue("2026-01-01T09:00:00+08:00", "2026-01-01T10:00:00+08:00"),
    ).toBeNull();
  });
});
