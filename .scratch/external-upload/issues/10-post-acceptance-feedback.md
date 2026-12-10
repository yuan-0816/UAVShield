# 10: 驗收後回饋修正與雙軸複查

**What to build:** 依使用者實際驗收回饋修正外部上傳與素材列的互動，並讓 spec、票券、程式與測試重新一致；修正完成後重跑 Standards／Spec 雙軸檢查。

**Blocked by:** 09: 收斂舊上傳契約並完成全流程驗收.

**Status:** claimed

- [x] 外部上傳 QR 對話框提供「重新偵測網路」，重新列舉介面並重綁 listener，token 不變。
- [x] 切換 Wi-Fi／IP 變動後，舊位址消失時提示重新選擇，不產生看似可用的連結。
- [x] 素材列不再顯示停用作業清單、收合區塊或任何停用素材入口。
- [x] 外部上傳頁每 3 秒重讀目的地；檢測方式切換時提示「下一批請重新確認目的地」，已入列工作不受影響。
- [x] 上傳完成後，專案上傳中心主動失效素材查詢，素材列不需切換測項即可更新。
- [x] 上傳中心限制列表高度、降低進度列渲染成本，改善大量列滾動。
- [x] 外部上傳佇列改為「進行中／需要處理／已完成」頁簽，一次只顯示一個分類。
- [x] 完成或失敗的工作會離開進行中頁簽；手動點空白頁簽不會被自動跳回。
- [x] 開發模式 ingress 頁殼注入 Vite React refresh preamble，不再因缺少 preamble 空白。
- [x] Windows asyncio `ConnectionResetError` 只過濾日誌，不影響請求。
- [x] spec、票 06、票 09 與實際行為一致；撤回停用素材 UI 與明確複製的舊要求。
- [ ] 重跑 Standards／Spec 雙軸檢查，修正所有確認的問題。
- [ ] 依工程測試規範保存 red-before-green、精準測試與回歸證據。

## Comments

- 2026-12-10：`49cfc29` 修正 QR 重新偵測、停用素材收合、目的地輪詢提示、素材查詢失效、上傳中心滾動與佇列分類。
- 2026-12-10：`54ffa63`、`e0ee48c` 依使用者回饋把停用素材入口從收合改為完全移除。
- 2026-12-10：`06a93a4` 外部佇列改為狀態頁簽；`0113a80` 修正完成工作仍留在進行中頁簽與自動跳頁問題。
- 2026-12-10：`878e142` 補 Vite React refresh preamble；`028678b` 過濾 Windows asyncio 連線重設日誌。
- 測試：`ExternalUploadPage.test.tsx` 14 passed、`ExternalUploadQr.test.tsx` 7 passed、`ProjectInspectionWorkMaterials.test.tsx` 與 `ProjectInspectionWorkTab.test.tsx` 61 passed；後端 `test_upload_ingress.py` 與 `test_asyncio_quiet.py` 32 passed；typecheck、ruff、pyright 通過。
