/**
 * E2E 由 `--static-dir dist` 提供前端，所以 `dist` 過舊時測試會看到舊畫面，
 * 給出與目前程式碼無關的結果（例如明明改了 CSS 卻仍然溢位）。這支腳本在
 * Playwright 啟動前比對來源與 `dist/index.html` 的修改時間，過舊就重建一次，
 * 已是最新則直接跳過，平常不會多花時間。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const VITE_BIN = path.join(root, "node_modules", "vite", "bin", "vite.js");
const BUILD_MARKER = path.join(root, "dist", "index.html");
const SOURCE_DIRS = ["src", "public"];
const SOURCE_FILES = ["index.html", "vite.config.ts", "package.json"];
const SKIP_DIRS = new Set(["node_modules", "dist", "test-results", "playwright-report"]);

function mtimeOf(target) {
  try {
    return statSync(target).mtimeMs;
  } catch {
    return 0;
  }
}

/** 目錄樹中最新的檔案修改時間；不存在的路徑視為 0。 */
function newestMtime(target) {
  let newest = 0;
  const stack = [target];
  while (stack.length > 0) {
    const current = stack.pop();
    const info = (() => {
      try {
        return statSync(current);
      } catch {
        return null;
      }
    })();
    if (info === null) continue;
    if (info.isDirectory()) {
      if (SKIP_DIRS.has(path.basename(current))) continue;
      for (const entry of readdirSync(current)) stack.push(path.join(current, entry));
    } else if (info.isFile()) {
      newest = Math.max(newest, info.mtimeMs);
    }
  }
  return newest;
}

const sourceMtime = Math.max(
  ...SOURCE_FILES.map((file) => mtimeOf(path.join(root, file))),
  ...SOURCE_DIRS.filter((dir) => existsSync(path.join(root, dir))).map((dir) =>
    newestMtime(path.join(root, dir)),
  ),
);
const builtMtime = mtimeOf(BUILD_MARKER);

if (builtMtime > 0 && builtMtime >= sourceMtime) {
  console.log("[ensure-dist] dist 已是最新，直接使用既有建置。");
  process.exit(0);
}

console.log("[ensure-dist] dist 比來源舊或不存在，先執行 vite build。");
const build = spawnSync(process.execPath, [VITE_BIN, "build"], { cwd: root, stdio: "inherit" });
if (build.status !== 0) {
  console.error("[ensure-dist] 建置失敗，停止 E2E。");
  process.exit(build.status ?? 1);
}
if (mtimeOf(BUILD_MARKER) < sourceMtime) {
  console.error("[ensure-dist] 建置後 dist 仍比來源舊，請檢查建置設定。");
  process.exit(1);
}
