import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useAutosave, type AutosaveOptions, type AutosaveRecovery } from "./autosave";

type Body = { note: string };
type Reply = { revision: number };
type Send = (expectedRevision: number, body: Body) => Promise<Reply>;
type Recover = (pendingBody: Body) => Promise<AutosaveRecovery<Body>>;

const conflict = new Error("revision-conflict");

function setup(send: Send, recoverConflict: Recover) {
  const options: AutosaveOptions<Body, Reply> = {
    revision: 3,
    send,
    onSaved: (response) => response.revision,
    isRevisionConflict: (error) => error === conflict,
    recoverConflict,
  };
  return renderHook(() => useAutosave<Body, Reply>(options));
}

describe("revision 衝突復原", () => {
  it("409 後重新取得版本並保留本機變更重送一次", async () => {
    const send = vi
      .fn<Send>()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ revision: 7 });
    const recoverConflict = vi
      .fn<Recover>()
      .mockResolvedValue({ revision: 7, body: { note: "本機" } });
    const { result } = setup(send, recoverConflict);

    act(() => result.current.schedule({ note: "本機" }));

    await waitFor(() => expect(result.current.state.phase).toBe("saved"));
    expect(recoverConflict).toHaveBeenCalledTimes(1);
    expect(recoverConflict).toHaveBeenCalledWith({ note: "本機" });
    expect(send).toHaveBeenNthCalledWith(1, 3, { note: "本機" });
    expect(send).toHaveBeenNthCalledWith(2, 7, { note: "本機" });
    expect(result.current.state.error).toBeNull();
  });

  it("重送仍衝突時進入失敗狀態且復原只做一次", async () => {
    const send = vi.fn<Send>().mockRejectedValue(conflict);
    const recoverConflict = vi
      .fn<Recover>()
      .mockResolvedValue({ revision: 7, body: { note: "本機" } });
    const { result } = setup(send, recoverConflict);

    act(() => result.current.schedule({ note: "本機" }));

    await waitFor(() => expect(result.current.state.phase).toBe("failed"));
    expect(recoverConflict).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(result.current.state.error).toBe(conflict);
  });

  it("手動重試取得新的復原機會並在成功後回到已儲存", async () => {
    const send = vi
      .fn<Send>()
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ revision: 9 });
    const recoverConflict = vi
      .fn<Recover>()
      .mockResolvedValueOnce({ revision: 7, body: { note: "本機" } })
      .mockResolvedValueOnce({ revision: 8, body: { note: "本機" } });
    const { result } = setup(send, recoverConflict);

    act(() => result.current.schedule({ note: "本機" }));
    await waitFor(() => expect(result.current.state.phase).toBe("failed"));

    act(() => result.current.retry());

    await waitFor(() => expect(result.current.state.phase).toBe("saved"));
    expect(recoverConflict).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(4, 8, { note: "本機" });
  });

  it("重新載入失敗時保留待存快照並顯示失敗狀態", async () => {
    const send = vi.fn<Send>().mockRejectedValue(conflict);
    const reloadError = new Error("reload-failed");
    const recoverConflict = vi.fn<Recover>().mockRejectedValue(reloadError);
    const { result } = setup(send, recoverConflict);

    act(() => result.current.schedule({ note: "本機" }));

    await waitFor(() => expect(result.current.state.phase).toBe("failed"));
    expect(result.current.state.error).toBe(reloadError);
    expect(send).toHaveBeenCalledTimes(1);

    // 本機變更沒有被丟掉：手動重試會先以現有版本再送一次，衝突後重新取得
    // 復原預算並再次嘗試重新載入。
    act(() => result.current.retry());

    await waitFor(() => expect(recoverConflict).toHaveBeenCalledTimes(2));
    expect(result.current.state.phase).toBe("failed");
    expect(send).toHaveBeenCalledTimes(2);
  });
});
