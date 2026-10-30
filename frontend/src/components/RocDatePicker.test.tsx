import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import "../i18n";
import { RocDatePicker } from "./RocDatePicker";

describe("民國日期選擇器", () => {
  it("選擇日期按鈕可開啟月曆並保持開啟", async () => {
    const user = userEvent.setup();
    render(<RocDatePicker value="" onChange={() => undefined} />);

    const toggle = screen.getByRole("button", { name: "選擇日期" });
    await user.click(toggle);
    const dialog = await screen.findByRole("dialog");
    const thisRoc = new Date().getFullYear() - 1911;
    expect(within(dialog).getByText(`民國${thisRoc}年`)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("開啟月曆顯示民國年，選日後以 YYYY-MM-DD 回傳", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RocDatePicker value="" onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "選擇日期" }));
    const dialog = await screen.findByRole("dialog");
    const now = new Date();
    const rocYear = new Intl.DateTimeFormat("zh-TW-u-ca-roc", { year: "numeric" }).format(now);
    expect(within(dialog).getByText(rocYear)).toBeInTheDocument();

    const rocMonth = new Intl.DateTimeFormat("zh-TW-u-ca-roc", { month: "long" }).format(now);
    const dayLabel = `${rocYear}${rocMonth}15日`;
    const month = `${now.getMonth() + 1}`.padStart(2, "0");
    fireEvent.click(within(dialog).getByRole("gridcell", { name: dayLabel }));
    expect(onChange).toHaveBeenCalledWith(`${now.getFullYear()}-${month}-15`);
  });

  it("手打有效日期在失焦時送出，無效則還原", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RocDatePicker value="2026-01-15" onChange={onChange} />);
    const input = screen.getByRole("textbox");

    await user.clear(input);
    await user.type(input, "not-a-date");
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue("2026-01-15");

    await user.clear(input);
    await user.type(input, "2026-03-01");
    await user.tab();
    expect(onChange).toHaveBeenCalledWith("2026-03-01");
  });
});
