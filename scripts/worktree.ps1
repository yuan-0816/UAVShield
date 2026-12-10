# 建立或移除 repo 外的開發 worktree。
#
# 安裝步驟完全由鎖定檔決定：pnpm install --frozen-lockfile 與 uv sync 會讀
# package.json、pnpm-lock.yaml、backend/uv.lock。之後新增前端或後端模組時，
# 只要更新鎖定檔，這裡不需要再列一次依賴清單。
#
# 這支腳本可能從主 repo 或任何 worktree 執行；worktree 一律建在主 repo 旁的
# <repo>.worktrees，避免從整合 worktree 執行時把新 worktree 建在它裡面。

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet("create", "remove", "list")]
  [string]$Action,

  [Parameter(Position = 1)]
  [string]$Name,

  [string]$Base = "",

  [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"

# 目前所在的 worktree 用來決定預設 base 分支；主 repo 的 common git dir 才是
# 所有 worktree 共用、也才是 worktree 根目錄的依據。
$currentRoot = (git -C $PSScriptRoot rev-parse --show-toplevel).Trim()
if ([string]::IsNullOrWhiteSpace($currentRoot)) {
  throw "無法判斷目前的 git worktree"
}
$commonDir = (git -C $currentRoot rev-parse --path-format=absolute --git-common-dir).Trim()
if ([string]::IsNullOrWhiteSpace($commonDir)) {
  throw "無法判斷主 repo 的 git 目錄"
}
$mainRepo = Split-Path -Parent $commonDir
$repoParent = Split-Path -Parent $mainRepo
$repoLeaf = Split-Path -Leaf $mainRepo
$worktreeRoot = Join-Path $repoParent "$repoLeaf.worktrees"

function Get-WorktreePath {
  param([string]$WorktreeName)
  return Join-Path $worktreeRoot $WorktreeName
}

function Remove-WorktreeDirectory {
  param([string]$Target)

  # node_modules 會讓 git worktree remove 失敗並留下非空目錄。先用 robocopy
  # 把空目錄鏡射進去（比逐檔刪除快），再移除空殼與 git 中繼資料。
  $empty = Join-Path $env:TEMP ("uavshield-empty-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $empty | Out-Null
  try {
    robocopy $empty $Target /MIR /NFL /NDL /NJH /NJS /NC /NS /NP | Out-Null
  } finally {
    Remove-Item -LiteralPath $empty -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path $Target) {
    Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path $Target) {
    cmd /c rmdir /s /q "$Target" | Out-Null
  }
}

switch ($Action) {
  "list" {
    git -C $mainRepo worktree list
    break
  }

  "create" {
    if ([string]::IsNullOrWhiteSpace($Name)) {
      throw "create 需要 worktree 名稱"
    }
    $target = Get-WorktreePath $Name
    if (Test-Path $target) {
      throw "worktree 已存在：$target"
    }

    $baseBranch = if ([string]::IsNullOrWhiteSpace($Base)) {
      (git -C $currentRoot rev-parse --abbrev-ref HEAD).Trim()
    } else {
      $Base
    }

    New-Item -ItemType Directory -Force -Path $worktreeRoot | Out-Null
    git -C $mainRepo worktree add -b "work/$Name" $target $baseBranch
    if ($LASTEXITCODE -ne 0) {
      throw "git worktree add 失敗"
    }

    if (-not $SkipInstall) {
      # prepare 會改共用的 .git/config；多個 worktree 並行安裝時會撞鎖。
      # worktree 不需要重跑 hooks 設定，因此跳過 lifecycle scripts。
      pnpm install --frozen-lockfile --prefer-offline --ignore-scripts --dir $target
      if ($LASTEXITCODE -ne 0) {
        throw "pnpm install 失敗"
      }
      if (-not (git -C $mainRepo config --get core.hooksPath)) {
        node (Join-Path $mainRepo "scripts/setup-git-hooks.mjs")
        if ($LASTEXITCODE -ne 0) {
          throw "git hooks 設定失敗"
        }
      }
      uv sync --project (Join-Path $target "backend")
      if ($LASTEXITCODE -ne 0) {
        throw "uv sync 失敗"
      }
    }

    Write-Output "created: $target (branch work/$Name, base $baseBranch)"
    break
  }

  "remove" {
    if ([string]::IsNullOrWhiteSpace($Name)) {
      throw "remove 需要 worktree 名稱"
    }
    $target = Get-WorktreePath $Name

    if (Test-Path $target) {
      Remove-WorktreeDirectory $target
    }
    git -C $mainRepo worktree prune
    if (Test-Path $target) {
      throw "worktree 目錄仍存在：$target"
    }

    Write-Output "removed: $target (branch work/$Name 保留，確認不再需要時再刪)"
    break
  }
}
