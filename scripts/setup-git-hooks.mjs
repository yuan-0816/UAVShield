import { spawnSync } from "node:child_process";

// pnpm install 的 prepare 階段會執行這支腳本。CI 與 clone 後的一次安裝都會
// 把 repo 的 hook 目錄接上，不需要記得手動執行 git config。
const insideGit = spawnSync("git", ["rev-parse", "--git-dir"], { stdio: "ignore" });
if (insideGit.status !== 0) {
  process.exit(0);
}

const config = spawnSync("git", ["config", "core.hooksPath", ".githooks"], {
  stdio: "inherit",
});
process.exit(config.status ?? 0);
